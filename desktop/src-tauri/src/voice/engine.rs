//! `clio-voice` helper process supervisor and framed binary/JSON protocol client.
//!
//! Responsibilities:
//! - Locate the packaged `clio-voice` sidecar binary (or `CLIO_VOICE_BIN` in dev).
//! - Spawn on first dictation, buffer incoming PCM while the model loads, and
//!   replay from sample 0 once `ready` arrives.
//! - Recover from one unexpected helper exit mid-dictation by restarting and
//!   replaying buffered audio; on a second exit, keep text emitted so far and
//!   surface `VoiceProblemCode::HelperStopped`.
//! - Keep the helper resident for `keep_loaded_minutes` after dictation ends,
//!   then stop it to release ~1 GB RAM.

use crate::voice::types::{VoiceModelId, VoiceProblem, VoiceProblemCode};
use serde::{Deserialize, Serialize};
use std::io::{self, BufReader, BufWriter, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::mpsc::{self, Receiver, Sender};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// Must match `desktop/voice-engine/src/protocol.rs`.
const MAX_FRAME_LEN: usize = 4 * 1024 * 1024;
const TAG_LOAD: u8 = 0x01;
const TAG_BEGIN: u8 = 0x02;
const TAG_AUDIO: u8 = 0x03;
const TAG_END: u8 = 0x04;
const TAG_DROP: u8 = 0x05;

const TAG_READY: u8 = 0x81;
const TAG_FAILED: u8 = 0x82;
const TAG_TEXT: u8 = 0x83;
const TAG_DONE: u8 = 0x84;

/// Maximum PCM samples sent per framed `TAG_AUDIO` message (1 second at 16 kHz
/// = 32 KiB, well under `MAX_FRAME_LEN`). Full utterances remain in memory only
/// and are never written to disk or logs.
pub(crate) const REPLAY_FRAME_SAMPLES: usize = 16_000;

/// Maximum time to wait with zero helper replies while loading a model.
const HELPER_LOAD_STALL_TIMEOUT: Duration = Duration::from_secs(120);

/// Maximum time to wait with zero helper replies after `End` has been sent.
const HELPER_FINISH_STALL_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Serialize)]
struct LoadFrame<'a> {
    folder: &'a str,
    threads: u32,
}

#[derive(Serialize)]
struct BeginFrame<'a> {
    id: u64,
    language: Option<&'a str>,
    hotwords: &'a [String],
    boost_score: f32,
}

#[derive(Serialize)]
struct IdFrame {
    id: u64,
}

#[derive(Deserialize)]
struct FailedFrame {
    reason: String,
}

#[derive(Deserialize)]
struct TextFrame {
    id: u64,
    text: String,
}

#[derive(Debug, Clone)]
enum HelperReply {
    Ready,
    Failed(String),
    Text { id: u64, text: String },
    Done { id: u64, text: String },
    Exited,
}

fn write_frame<W: Write>(writer: &mut W, tag: u8, payload: &[u8]) -> io::Result<()> {
    if payload.len() > MAX_FRAME_LEN {
        return Err(io::Error::new(
            ErrorKind::InvalidInput,
            "voice frame exceeds maximum payload size",
        ));
    }
    let mut header = [0u8; 5];
    header[..4].copy_from_slice(&(payload.len() as u32).to_le_bytes());
    header[4] = tag;
    writer.write_all(&header)?;
    if !payload.is_empty() {
        writer.write_all(payload)?;
    }
    writer.flush()
}

fn read_reply<R: Read>(reader: &mut R) -> io::Result<Option<HelperReply>> {
    let mut header = [0u8; 5];
    let mut filled = 0;
    while filled < header.len() {
        match reader.read(&mut header[filled..]) {
            Ok(0) => {
                if filled == 0 {
                    return Ok(None);
                }
                return Err(io::Error::new(
                    ErrorKind::UnexpectedEof,
                    "truncated helper frame header",
                ));
            }
            Ok(n) => filled += n,
            Err(err) if err.kind() == ErrorKind::Interrupted => continue,
            Err(err) => return Err(err),
        }
    }
    let len = u32::from_le_bytes([header[0], header[1], header[2], header[3]]) as usize;
    let tag = header[4];
    if len > MAX_FRAME_LEN {
        return Err(io::Error::new(
            ErrorKind::InvalidData,
            "helper frame exceeds size limit",
        ));
    }
    let mut payload = vec![0u8; len];
    if len > 0 {
        reader.read_exact(&mut payload)?;
    }
    let reply = match tag {
        TAG_READY => HelperReply::Ready,
        TAG_FAILED => {
            let parsed: FailedFrame = serde_json::from_slice(&payload)
                .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            HelperReply::Failed(parsed.reason)
        }
        TAG_TEXT => {
            let parsed: TextFrame = serde_json::from_slice(&payload)
                .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            HelperReply::Text {
                id: parsed.id,
                text: parsed.text,
            }
        }
        TAG_DONE => {
            let parsed: TextFrame = serde_json::from_slice(&payload)
                .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
            HelperReply::Done {
                id: parsed.id,
                text: parsed.text,
            }
        }
        other => {
            return Err(io::Error::new(
                ErrorKind::InvalidData,
                format!("unknown helper tag 0x{other:02x}"),
            ));
        }
    };
    Ok(Some(reply))
}

/// Map UI bias strength (`0..=3`) to the plan's `sherpa-onnx` hotwords boost score
/// (`0.0 / 1.0 / 2.0 / 3.0`).
pub fn strength_to_boost_score(strength: u8) -> f32 {
    match strength {
        0 => 0.0,
        1 => 1.0,
        2 => 2.0,
        _ => 3.0,
    }
}

/// Decide whether an incoming `Text` hypothesis during crash-recovery replay
/// should be emitted without regressing text already shown to the user.
pub(crate) fn replay_text_caught_up(candidate: &str, replay_floor: &str) -> bool {
    if replay_floor.is_empty() {
        return true;
    }
    candidate.trim().chars().count() >= replay_floor.trim().chars().count()
}

/// Locate the packaged `clio-voice` helper binary.
///
/// Mirrors `supervisor_launcher.rs` sidecar resolution:
/// 1. `CLIO_VOICE_BIN` environment override (for dev/testing).
/// 2. Bundled triple-stripped `clio-voice` next to the current executable.
/// 3. Triple-suffixed `clio-voice-<triple>` next to the executable or under
///    `desktop/src-tauri/binaries/` in development builds.
pub fn locate_voice_helper() -> Result<PathBuf, String> {
    if let Ok(explicit) = std::env::var("CLIO_VOICE_BIN") {
        let path = PathBuf::from(explicit);
        if path.is_file() {
            return Ok(path);
        }
    }

    let suffix = if cfg!(windows) { ".exe" } else { "" };
    let triple = current_target_triple();
    let stripped_name = format!("clio-voice{suffix}");
    let suffixed_name = format!("clio-voice-{triple}{suffix}");

    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for candidate in [
                dir.join(&stripped_name),
                dir.join(&suffixed_name),
                dir.join("binaries").join(&suffixed_name),
            ] {
                if candidate.is_file() {
                    return Ok(candidate);
                }
            }
        }
    }

    let manifest_bin = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join(&suffixed_name);
    if manifest_bin.is_file() {
        return Ok(manifest_bin);
    }

    Err(format!(
        "Local voice engine binary ({stripped_name}) was not found."
    ))
}

fn current_target_triple() -> &'static str {
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        "x86_64-pc-windows-msvc"
    }
    #[cfg(all(target_os = "windows", target_arch = "aarch64"))]
    {
        "aarch64-pc-windows-msvc"
    }
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    {
        "aarch64-apple-darwin"
    }
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    {
        "x86_64-apple-darwin"
    }
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    {
        "x86_64-unknown-linux-gnu"
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        "aarch64-unknown-linux-gnu"
    }
}

/// Callback sink used by the helper actor to notify the Tauri layer.
pub trait EngineSink: Send + 'static {
    fn on_text(&self, session_id: &str, text: String);
    fn on_problem(&self, session_id: &str, problem: VoiceProblem);
}

#[derive(Debug, Clone)]
pub struct LocalDictationRequest {
    pub session_id: String,
    pub model_id: VoiceModelId,
    pub model_dir: PathBuf,
    pub language: Option<String>,
    pub hotwords: Vec<String>,
    pub boost_score: f32,
    pub threads: u32,
    pub keep_loaded_minutes: u32,
}

enum EngineCmd {
    Start {
        request: LocalDictationRequest,
        sink: Box<dyn EngineSink>,
    },
    Audio {
        session_id: String,
        samples: Vec<i16>,
    },
    Finish {
        session_id: String,
        reply: Sender<String>,
    },
    Discard {
        session_id: String,
    },
    Shutdown,
}

struct RunningChild {
    child: Child,
    stdin: BufWriter<ChildStdin>,
    loaded_model_id: VoiceModelId,
    loaded_dir: PathBuf,
    loaded_threads: u32,
    ready: bool,
    last_activity: Instant,
    reader_join: Option<JoinHandle<()>>,
}

impl RunningChild {
    fn send_load(&mut self, folder: &Path, threads: u32) -> io::Result<()> {
        let folder_str = folder.to_string_lossy();
        let bytes = serde_json::to_vec(&LoadFrame {
            folder: &folder_str,
            threads,
        })
        .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
        write_frame(&mut self.stdin, TAG_LOAD, &bytes)
    }

    fn send_begin(
        &mut self,
        id: u64,
        language: Option<&str>,
        hotwords: &[String],
        boost_score: f32,
    ) -> io::Result<()> {
        let bytes = serde_json::to_vec(&BeginFrame {
            id,
            language,
            hotwords,
            boost_score,
        })
        .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
        write_frame(&mut self.stdin, TAG_BEGIN, &bytes)
    }

    fn send_audio(&mut self, samples: &[i16]) -> io::Result<()> {
        let mut bytes = Vec::with_capacity(samples.len() * 2);
        for &s in samples {
            bytes.extend_from_slice(&s.to_le_bytes());
        }
        write_frame(&mut self.stdin, TAG_AUDIO, &bytes)
    }

    fn send_end(&mut self, id: u64) -> io::Result<()> {
        let bytes = serde_json::to_vec(&IdFrame { id })
            .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
        write_frame(&mut self.stdin, TAG_END, &bytes)
    }

    fn send_drop(&mut self, id: u64) -> io::Result<()> {
        let bytes = serde_json::to_vec(&IdFrame { id })
            .map_err(|e| io::Error::new(ErrorKind::InvalidData, e))?;
        write_frame(&mut self.stdin, TAG_DROP, &bytes)
    }

    fn stop(mut self) {
        drop(self.stdin);
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Some(join) = self.reader_join.take() {
            let _ = join.join();
        }
    }
}

struct ActiveDictation {
    request: LocalDictationRequest,
    stream_id: u64,
    sink: Box<dyn EngineSink>,
    /// Full utterance PCM kept strictly in RAM for load-buffering and crash replay.
    replay_pcm: Vec<i16>,
    /// Number of samples from `replay_pcm` already delivered to the current helper stream.
    flushed_samples: usize,
    stream_begun: bool,
    end_sent: bool,
    last_text: String,
    /// Non-empty while replaying after a mid-utterance crash so shorter partial
    /// replays never regress text already shown to the user.
    replay_floor_text: String,
    restarts: u8,
    finishing_reply: Option<Sender<String>>,
}

/// Handle to the single background `clio-voice` supervisor actor.
pub struct LocalEngineSupervisor {
    cmd_tx: Sender<EngineCmd>,
    join: std::sync::Mutex<Option<JoinHandle<()>>>,
}

impl LocalEngineSupervisor {
    pub fn new() -> Self {
        let (cmd_tx, cmd_rx) = mpsc::channel();
        let join = std::thread::Builder::new()
            .name("clio-voice-supervisor".to_string())
            .spawn(move || run_supervisor(cmd_rx))
            .ok();
        Self {
            cmd_tx,
            join: std::sync::Mutex::new(join),
        }
    }

    pub fn start_dictation(&self, request: LocalDictationRequest, sink: Box<dyn EngineSink>) {
        let _ = self.cmd_tx.send(EngineCmd::Start { request, sink });
    }

    pub fn push_audio(&self, session_id: String, samples: Vec<i16>) {
        let _ = self.cmd_tx.send(EngineCmd::Audio {
            session_id,
            samples,
        });
    }

    pub fn finish_dictation(&self, session_id: String) -> String {
        let (tx, rx) = mpsc::channel();
        if self
            .cmd_tx
            .send(EngineCmd::Finish {
                session_id,
                reply: tx,
            })
            .is_err()
        {
            return String::new();
        }
        // Wait for actual helper completion or a real failure/stall cleanup in
        // the supervisor (which always resolves `tx` with final or preserved text).
        rx.recv().unwrap_or_default()
    }

    pub fn discard_dictation(&self, session_id: String) {
        let _ = self.cmd_tx.send(EngineCmd::Discard { session_id });
    }

    pub fn shutdown(&self) {
        let _ = self.cmd_tx.send(EngineCmd::Shutdown);
        if let Ok(mut guard) = self.join.lock() {
            if let Some(join) = guard.take() {
                let _ = join.join();
            }
        }
    }
}

impl Drop for LocalEngineSupervisor {
    fn drop(&mut self) {
        self.shutdown();
    }
}

enum ActorEvent {
    Cmd(EngineCmd),
    Reply(u64, HelperReply),
}

fn spawn_helper_child(
    helper_bin: &Path,
    model_id: VoiceModelId,
    model_dir: &Path,
    threads: u32,
    generation: u64,
    event_tx: Sender<ActorEvent>,
) -> Result<RunningChild, String> {
    let mut cmd = Command::new(helper_bin);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|err| format!("Could not start local voice engine: {err}"))?;

    let stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Voice engine stdin unavailable".to_string())?;
    let stdout: ChildStdout = child
        .stdout
        .take()
        .ok_or_else(|| "Voice engine stdout unavailable".to_string())?;

    let reader_join = std::thread::Builder::new()
        .name("clio-voice-stdout".to_string())
        .spawn(move || {
            let mut reader = BufReader::new(stdout);
            loop {
                match read_reply(&mut reader) {
                    Ok(Some(reply)) => {
                        if event_tx.send(ActorEvent::Reply(generation, reply)).is_err() {
                            break;
                        }
                    }
                    Ok(None) | Err(_) => {
                        let _ = event_tx.send(ActorEvent::Reply(generation, HelperReply::Exited));
                        break;
                    }
                }
            }
        })
        .ok();

    let mut running = RunningChild {
        child,
        stdin: BufWriter::new(stdin),
        loaded_model_id: model_id,
        loaded_dir: model_dir.to_path_buf(),
        loaded_threads: threads,
        ready: false,
        last_activity: Instant::now(),
        reader_join,
    };

    if let Err(err) = running.send_load(model_dir, threads) {
        running.stop();
        return Err(format!(
            "Could not send load command to voice engine: {err}"
        ));
    }

    Ok(running)
}

fn run_supervisor(cmd_rx: Receiver<EngineCmd>) {
    let (event_tx, event_rx) = mpsc::channel::<ActorEvent>();

    // Forward commands into the unified actor event stream.
    let forward_tx = event_tx.clone();
    std::thread::Builder::new()
        .name("clio-voice-cmd-fwd".to_string())
        .spawn(move || {
            while let Ok(cmd) = cmd_rx.recv() {
                let is_shutdown = matches!(cmd, EngineCmd::Shutdown);
                if forward_tx.send(ActorEvent::Cmd(cmd)).is_err() || is_shutdown {
                    break;
                }
            }
        })
        .ok();

    let mut child: Option<RunningChild> = None;
    let mut generation: u64 = 0;
    let mut next_stream_id: u64 = 1;
    let mut active: Option<ActiveDictation> = None;
    let mut idle_deadline: Option<Instant> = None;
    let mut last_keep_loaded_minutes: u32 = 10;

    loop {
        enum WaitKind {
            None,
            IdleUnload(Instant),
            LoadStall(Instant),
            FinishStall(Instant),
        }

        let wait_kind = match (&active, &child, idle_deadline) {
            (Some(_), Some(c), _) if !c.ready => {
                WaitKind::LoadStall(c.last_activity + HELPER_LOAD_STALL_TIMEOUT)
            }
            (Some(act), Some(c), _) if act.end_sent => {
                WaitKind::FinishStall(c.last_activity + HELPER_FINISH_STALL_TIMEOUT)
            }
            (None, Some(_), Some(deadline)) => WaitKind::IdleUnload(deadline),
            _ => WaitKind::None,
        };

        let recv_result = match wait_kind {
            WaitKind::None => event_rx.recv().map_err(|_| ()),
            WaitKind::IdleUnload(deadline) => {
                let now = Instant::now();
                if now >= deadline {
                    if let Some(c) = child.take() {
                        c.stop();
                    }
                    idle_deadline = None;
                    continue;
                }
                match event_rx.recv_timeout(deadline.saturating_duration_since(now)) {
                    Ok(ev) => Ok(ev),
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        if active.is_none() {
                            if let Some(c) = child.take() {
                                c.stop();
                            }
                            idle_deadline = None;
                        }
                        continue;
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => break,
                }
            }
            WaitKind::LoadStall(deadline) | WaitKind::FinishStall(deadline) => {
                let reason = if matches!(wait_kind, WaitKind::LoadStall(_)) {
                    "Local voice engine timed out while loading the model."
                } else {
                    "Local voice engine stopped responding while finishing transcription."
                };
                let now = Instant::now();
                let ev_opt = if now >= deadline {
                    None
                } else {
                    match event_rx.recv_timeout(deadline.saturating_duration_since(now)) {
                        Ok(ev) => Some(ev),
                        Err(mpsc::RecvTimeoutError::Timeout) => None,
                        Err(mpsc::RecvTimeoutError::Disconnected) => break,
                    }
                };
                match ev_opt {
                    Some(ev) => Ok(ev),
                    None => {
                        let taken = active.take();
                        handle_helper_crash(
                            &mut child,
                            &mut active,
                            taken,
                            &mut generation,
                            &event_tx,
                            Some(reason.to_string()),
                        );
                        continue;
                    }
                }
            }
        };

        let Ok(event) = recv_result else {
            break;
        };

        match event {
            ActorEvent::Cmd(EngineCmd::Shutdown) => {
                if let Some(mut act) = active.take() {
                    if let Some(reply) = act.finishing_reply.take() {
                        let _ = reply.send(act.last_text);
                    }
                }
                if let Some(c) = child.take() {
                    c.stop();
                }
                break;
            }
            ActorEvent::Cmd(EngineCmd::Start { request, sink }) => {
                // Cancel any prior active dictation on the helper.
                if let Some(mut prev) = active.take() {
                    let drop_failed = match child.as_mut() {
                        Some(c) if prev.stream_begun => c.send_drop(prev.stream_id).is_err(),
                        _ => false,
                    };
                    if drop_failed {
                        if let Some(old) = child.take() {
                            old.stop();
                        }
                    }
                    if let Some(reply) = prev.finishing_reply.take() {
                        let _ = reply.send(prev.last_text);
                    }
                }

                last_keep_loaded_minutes = request.keep_loaded_minutes;
                idle_deadline = None;

                let stream_id = next_stream_id;
                next_stream_id = next_stream_id.wrapping_add(1).max(1);

                let mut dictation = ActiveDictation {
                    request: request.clone(),
                    stream_id,
                    sink,
                    replay_pcm: Vec::new(),
                    flushed_samples: 0,
                    stream_begun: false,
                    end_sent: false,
                    last_text: String::new(),
                    replay_floor_text: String::new(),
                    restarts: 0,
                    finishing_reply: None,
                };

                // Reuse existing child if same model & threads; otherwise spawn/reload.
                let needs_new_child = match &child {
                    Some(c) => {
                        c.loaded_model_id != request.model_id
                            || c.loaded_dir != request.model_dir
                            || c.loaded_threads != request.threads
                    }
                    None => true,
                };

                if needs_new_child {
                    if let Some(old) = child.take() {
                        old.stop();
                    }
                    generation = generation.wrapping_add(1);
                    match locate_voice_helper().and_then(|bin| {
                        spawn_helper_child(
                            &bin,
                            request.model_id,
                            &request.model_dir,
                            request.threads,
                            generation,
                            event_tx.clone(),
                        )
                    }) {
                        Ok(new_child) => {
                            child = Some(new_child);
                            active = Some(dictation);
                        }
                        Err(reason) => {
                            dictation.sink.on_problem(
                                &dictation.request.session_id,
                                VoiceProblem::with_message(VoiceProblemCode::HelperStopped, reason),
                            );
                        }
                    }
                } else {
                    if let Some(ref mut c) = child {
                        if c.ready {
                            if let Err(err) = begin_and_flush(c, &mut dictation) {
                                handle_helper_crash(
                                    &mut child,
                                    &mut active,
                                    Some(dictation),
                                    &mut generation,
                                    &event_tx,
                                    Some(err.to_string()),
                                );
                                continue;
                            }
                        }
                    }
                    active = Some(dictation);
                }
            }
            ActorEvent::Cmd(EngineCmd::Audio {
                session_id,
                samples,
            }) => {
                let Some(ref mut act) = active else {
                    continue;
                };
                if act.request.session_id != session_id || act.finishing_reply.is_some() {
                    continue;
                }
                // Retain the full utterance strictly in RAM for load buffering
                // and mid-utterance helper restart replay. Never written to disk.
                act.replay_pcm.extend_from_slice(&samples);
                if let Some(ref mut c) = child {
                    if c.ready && act.stream_begun {
                        if let Err(err) = flush_pending_audio(c, act) {
                            let taken = active.take();
                            handle_helper_crash(
                                &mut child,
                                &mut active,
                                taken,
                                &mut generation,
                                &event_tx,
                                Some(err.to_string()),
                            );
                        }
                    }
                }
            }
            ActorEvent::Cmd(EngineCmd::Finish { session_id, reply }) => {
                let Some(ref mut act) = active else {
                    let _ = reply.send(String::new());
                    continue;
                };
                if act.request.session_id != session_id {
                    let _ = reply.send(String::new());
                    continue;
                }
                act.finishing_reply = Some(reply);
                if let Some(ref mut c) = child {
                    if c.ready && act.stream_begun {
                        if let Err(err) = flush_remaining_and_end(c, act) {
                            let taken = active.take();
                            handle_helper_crash(
                                &mut child,
                                &mut active,
                                taken,
                                &mut generation,
                                &event_tx,
                                Some(err.to_string()),
                            );
                        }
                    }
                } else if let Some(mut finished) = active.take() {
                    if let Some(r) = finished.finishing_reply.take() {
                        let _ = r.send(finished.last_text);
                    }
                }
            }
            ActorEvent::Cmd(EngineCmd::Discard { session_id }) => {
                let should_drop = active
                    .as_ref()
                    .map(|a| a.request.session_id == session_id)
                    .unwrap_or(false);
                if should_drop {
                    if let Some(mut act) = active.take() {
                        let drop_failed = match child.as_mut() {
                            Some(c) if act.stream_begun => c.send_drop(act.stream_id).is_err(),
                            _ => false,
                        };
                        if drop_failed {
                            if let Some(old) = child.take() {
                                old.stop();
                            }
                        }
                        if let Some(r) = act.finishing_reply.take() {
                            let _ = r.send(String::new());
                        }
                    }
                    schedule_idle_unload(&mut child, &mut idle_deadline, last_keep_loaded_minutes);
                }
            }
            ActorEvent::Reply(reply_gen, reply) => {
                if reply_gen != generation {
                    continue;
                }
                if let Some(ref mut c) = child {
                    c.last_activity = Instant::now();
                }
                match reply {
                    HelperReply::Ready => {
                        if let Some(ref mut c) = child {
                            c.ready = true;
                            if let Some(ref mut act) = active {
                                let res = begin_and_flush(c, act).and_then(|()| {
                                    if act.finishing_reply.is_some() {
                                        flush_remaining_and_end(c, act)
                                    } else {
                                        Ok(())
                                    }
                                });
                                if let Err(err) = res {
                                    let taken = active.take();
                                    handle_helper_crash(
                                        &mut child,
                                        &mut active,
                                        taken,
                                        &mut generation,
                                        &event_tx,
                                        Some(err.to_string()),
                                    );
                                }
                            }
                        }
                    }
                    HelperReply::Text { id, text } => {
                        if let Some(ref mut act) = active {
                            if act.stream_id == id
                                && replay_text_caught_up(&text, &act.replay_floor_text)
                            {
                                act.replay_floor_text.clear();
                                act.last_text = text.clone();
                                act.sink.on_text(&act.request.session_id, text);
                            }
                        }
                    }
                    HelperReply::Done { id, text } => {
                        let matches_active =
                            active.as_ref().map(|a| a.stream_id == id).unwrap_or(false);
                        if matches_active {
                            if let Some(mut act) = active.take() {
                                let final_text = if text.trim().is_empty()
                                    || !replay_text_caught_up(&text, &act.replay_floor_text)
                                {
                                    act.last_text
                                } else {
                                    text
                                };
                                if let Some(reply_tx) = act.finishing_reply.take() {
                                    let _ = reply_tx.send(final_text);
                                }
                            }
                            schedule_idle_unload(
                                &mut child,
                                &mut idle_deadline,
                                last_keep_loaded_minutes,
                            );
                        }
                    }
                    HelperReply::Failed(reason) => {
                        let taken = active.take();
                        handle_helper_crash(
                            &mut child,
                            &mut active,
                            taken,
                            &mut generation,
                            &event_tx,
                            Some(reason),
                        );
                    }
                    HelperReply::Exited => {
                        let taken = active.take();
                        if taken.is_some() {
                            handle_helper_crash(
                                &mut child,
                                &mut active,
                                taken,
                                &mut generation,
                                &event_tx,
                                None,
                            );
                        } else if let Some(c) = child.take() {
                            c.stop();
                            idle_deadline = None;
                        }
                    }
                }
            }
        }
    }
}

fn flush_pending_audio(child: &mut RunningChild, act: &mut ActiveDictation) -> io::Result<()> {
    while act.flushed_samples < act.replay_pcm.len() {
        let end = (act.flushed_samples + REPLAY_FRAME_SAMPLES).min(act.replay_pcm.len());
        child.send_audio(&act.replay_pcm[act.flushed_samples..end])?;
        act.flushed_samples = end;
        child.last_activity = Instant::now();
    }
    Ok(())
}

fn begin_and_flush(child: &mut RunningChild, act: &mut ActiveDictation) -> io::Result<()> {
    child.send_begin(
        act.stream_id,
        act.request.language.as_deref(),
        &act.request.hotwords,
        act.request.boost_score,
    )?;
    act.stream_begun = true;
    act.end_sent = false;
    act.flushed_samples = 0;
    child.last_activity = Instant::now();
    flush_pending_audio(child, act)
}

fn flush_remaining_and_end(child: &mut RunningChild, act: &mut ActiveDictation) -> io::Result<()> {
    flush_pending_audio(child, act)?;
    child.send_end(act.stream_id)?;
    act.end_sent = true;
    child.last_activity = Instant::now();
    Ok(())
}

fn handle_helper_crash(
    child: &mut Option<RunningChild>,
    active_slot: &mut Option<ActiveDictation>,
    dictation: Option<ActiveDictation>,
    generation: &mut u64,
    event_tx: &Sender<ActorEvent>,
    reason: Option<String>,
) {
    if let Some(old) = child.take() {
        old.stop();
    }
    let Some(mut act) = dictation else {
        return;
    };

    // Spec: restart helper once and replay the full utterance; on a second exit
    // or stall, end dictation with text displayed so far and report HelperStopped.
    if act.restarts == 0 {
        act.restarts = 1;
        act.stream_begun = false;
        act.end_sent = false;
        act.flushed_samples = 0;
        if act.replay_floor_text.is_empty() && !act.last_text.is_empty() {
            act.replay_floor_text = act.last_text.clone();
        }
        *generation = generation.wrapping_add(1);

        let respawn = locate_voice_helper().and_then(|bin| {
            spawn_helper_child(
                &bin,
                act.request.model_id,
                &act.request.model_dir,
                act.request.threads,
                *generation,
                event_tx.clone(),
            )
        });
        if let Ok(new_child) = respawn {
            *child = Some(new_child);
            *active_slot = Some(act);
            return;
        }
    }

    let problem = match reason {
        Some(message) => VoiceProblem::with_message(VoiceProblemCode::HelperStopped, message),
        None => VoiceProblem::new(VoiceProblemCode::HelperStopped),
    };
    act.sink.on_problem(&act.request.session_id, problem);
    if let Some(reply_tx) = act.finishing_reply.take() {
        let _ = reply_tx.send(act.last_text);
    }
}

fn schedule_idle_unload(
    child: &mut Option<RunningChild>,
    idle_deadline: &mut Option<Instant>,
    keep_loaded_minutes: u32,
) {
    if keep_loaded_minutes == 0 {
        if let Some(c) = child.take() {
            c.stop();
        }
        *idle_deadline = None;
    } else if child.is_some() {
        *idle_deadline =
            Some(Instant::now() + Duration::from_secs(u64::from(keep_loaded_minutes) * 60));
    }
}
