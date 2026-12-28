//! Local voice model catalog, resumable HTTP Range downloads, SHA-256 checks,
//! safe `tar.bz2` extraction, and `bpe.vocab` generation.

use crate::voice::types::{VoiceModelErrorCode, VoiceModelId, VoiceModelPhase, VoiceModelState};
use bzip2::read::BzDecoder;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// The four files retained from every Nemotron streaming model archive.
/// All other archive entries (READMEs, test audio, etc.) are discarded.
pub const REQUIRED_MODEL_FILES: [&str; 4] = [
    "encoder.int8.onnx",
    "decoder.int8.onnx",
    "joiner.int8.onnx",
    "tokens.txt",
];

/// Minimum headroom above archive + unpacked size required before downloading.
const DISK_HEADROOM_BYTES: u64 = 64 * 1024 * 1024;

/// Maximum progress event cadence (10 Hz).
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(100);

#[derive(Debug, Clone)]
pub struct ModelCatalogEntry {
    pub id: VoiceModelId,
    pub url: String,
    pub download_bytes: u64,
    pub unpacked_bytes: u64,
    pub sha256: String,
}

pub fn catalog_entry(id: VoiceModelId) -> ModelCatalogEntry {
    match id {
        VoiceModelId::En => ModelCatalogEntry {
            id,
            url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemotron-speech-streaming-en-0.6b-560ms-int8-2026-04-25.tar.bz2".to_string(),
            download_bytes: 463_945_051,
            unpacked_bytes: 663_748_608,
            sha256: "78e2b79fcf7271553a74402a76b771b09ea40117a39566a79f52235b23db6358".to_string(),
        },
        VoiceModelId::Ml => ModelCatalogEntry {
            id,
            url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11.tar.bz2".to_string(),
            download_bytes: 475_271_763,
            unpacked_bytes: 684_720_128,
            sha256: "c6bf5e0df765f9d5b43bc9e0536d4b4b3e7d40bdf5ecf13e45f134c51c05ae3a".to_string(),
        },
    }
}

/// Resolve the managed voice models root directory (`<storage_root>/voice/models`).
pub fn models_dir_from_storage_root(storage_root: &Path) -> PathBuf {
    storage_root.join("voice").join("models")
}

/// Resolve an installed model's directory (`<models_dir>/<id>`).
pub fn model_dir(models_dir: &Path, id: VoiceModelId) -> PathBuf {
    models_dir.join(id.as_str())
}

/// Resolve the resumable partial archive file (`<models_dir>/<id>.part`).
pub fn model_part_path(models_dir: &Path, id: VoiceModelId) -> PathBuf {
    models_dir.join(format!("{}.part", id.as_str()))
}

/// Resolve the durable cancellation marker (`<models_dir>/<id>.cancelled`) used
/// to prevent startup auto-resume if the app exits after explicit Cancel while
/// an in-flight worker is still unwinding or if `.part` cleanup failed.
pub fn model_cancel_marker_path(models_dir: &Path, id: VoiceModelId) -> PathBuf {
    models_dir.join(format!("{}.cancelled", id.as_str()))
}

fn remove_file_if_exists(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(err) => Err(err),
    }
}

fn write_cancel_marker(models_dir: &Path, marker_path: &Path) -> io::Result<()> {
    fs::create_dir_all(models_dir)?;
    let file = File::create(marker_path)?;
    file.sync_all()
}

/// Check whether a model directory contains all four required ONNX/token files.
pub fn is_model_installed(models_dir: &Path, id: VoiceModelId) -> bool {
    let dir = model_dir(models_dir, id);
    REQUIRED_MODEL_FILES
        .iter()
        .all(|name| dir.join(name).is_file())
}

/// Ensure `bpe.vocab` exists beside `tokens.txt` for an installed model so
/// hotwords work even if an installation was migrated without it.
pub fn ensure_bpe_vocab(dir: &Path) -> io::Result<()> {
    let vocab_path = dir.join("bpe.vocab");
    if vocab_path.is_file() {
        return Ok(());
    }
    let tokens_path = dir.join("tokens.txt");
    let tokens = fs::read_to_string(&tokens_path)?;
    let vocab = generate_bpe_vocab(&tokens);
    let tmp_path = dir.join(format!(
        ".bpe.vocab.tmp-{}-{}",
        std::process::id(),
        rand::random::<u32>()
    ));
    fs::write(&tmp_path, vocab)?;
    if let Err(err) = fs::rename(&tmp_path, &vocab_path) {
        let _ = fs::remove_file(&tmp_path);
        if vocab_path.is_file() {
            return Ok(());
        }
        return Err(err);
    }
    Ok(())
}

/// Generate SentencePiece-style `bpe.vocab` (`<token>\t-<line_number>`) from
/// `tokens.txt` using 1-based line numbers (e.g. line 2 `▁th` -> `▁th\t-2`)
/// while skipping the appended `<blk>` blank token.
pub fn generate_bpe_vocab(tokens_txt: &str) -> String {
    let mut out = String::new();
    for (line_idx, line) in tokens_txt.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let Some(token) = parts.next() else {
            continue;
        };
        if parts.next().is_none() || token == "<blk>" {
            continue;
        }
        let line_number = line_idx + 1;
        out.push_str(token);
        out.push('\t');
        out.push('-');
        out.push_str(&line_number.to_string());
        out.push('\n');
    }
    out
}

/// Compute disk state for a model when no active download is running.
pub fn disk_model_state(models_dir: &Path, entry: &ModelCatalogEntry) -> VoiceModelState {
    if is_model_installed(models_dir, entry.id) {
        VoiceModelState {
            id: entry.id,
            phase: VoiceModelPhase::Ready,
            bytes_downloaded: entry.download_bytes,
            total_bytes: entry.download_bytes,
            bytes_per_second: None,
            error_code: None,
            required_bytes: None,
            error_message: None,
        }
    } else {
        let partial = fs::metadata(model_part_path(models_dir, entry.id))
            .map(|m| m.len().min(entry.download_bytes))
            .unwrap_or(0);
        VoiceModelState {
            id: entry.id,
            phase: VoiceModelPhase::NotInstalled,
            bytes_downloaded: partial,
            total_bytes: entry.download_bytes,
            bytes_per_second: None,
            error_code: None,
            required_bytes: None,
            error_message: None,
        }
    }
}

/// Check available free disk space on the volume hosting `path`.
pub fn available_disk_space(path: &Path) -> Option<u64> {
    let target = existing_ancestor(path)?;

    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

        let wide: Vec<u16> = target
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let mut free_bytes_available: u64 = 0;
        let mut total_bytes: u64 = 0;
        let mut total_free_bytes: u64 = 0;
        let ok = unsafe {
            GetDiskFreeSpaceExW(
                wide.as_ptr(),
                &mut free_bytes_available,
                &mut total_bytes,
                &mut total_free_bytes,
            )
        };
        if ok != 0 {
            Some(free_bytes_available)
        } else {
            None
        }
    }

    #[cfg(unix)]
    {
        use std::ffi::CString;
        use std::os::unix::ffi::OsStrExt;

        let c_path = CString::new(target.as_os_str().as_bytes()).ok()?;
        let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
        let rc = unsafe { libc::statvfs(c_path.as_ptr(), &mut stat) };
        if rc == 0 {
            Some((stat.f_bavail as u64).saturating_mul(stat.f_frsize as u64))
        } else {
            None
        }
    }
}

fn existing_ancestor(path: &Path) -> Option<PathBuf> {
    let mut current = Some(path);
    while let Some(candidate) = current {
        if candidate.exists() {
            return Some(candidate.to_path_buf());
        }
        current = candidate.parent();
    }
    None
}

#[derive(Debug, Clone)]
pub struct DownloadOutcome {
    pub final_state: VoiceModelState,
    pub cancelled: bool,
}

/// Download, resume, SHA-256 verify, safely unpack, and install one model.
///
/// Designed for both production use and direct contract testing against a
/// local HTTP server that interrupts, slows, or corrupts transfers.
pub fn download_and_install_entry<F>(
    models_dir: &Path,
    entry: &ModelCatalogEntry,
    cancel: &AtomicBool,
    available_space_override: Option<u64>,
    on_progress: F,
) -> DownloadOutcome
where
    F: FnMut(VoiceModelState),
{
    let keep_part = AtomicBool::new(false);
    download_and_install_entry_with_cancel_policy(
        models_dir,
        entry,
        cancel,
        &keep_part,
        available_space_override,
        on_progress,
    )
}

enum RunAbort {
    Stale,
    Cancelled(u64),
    Failed {
        bytes: u64,
        code: VoiceModelErrorCode,
        required_bytes: Option<u64>,
        detail: String,
    },
}

struct StagingDirGuard {
    path: PathBuf,
    armed: bool,
}

impl StagingDirGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    fn path(&self) -> &Path {
        &self.path
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for StagingDirGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}

/// Remove `<id>.part` and `<id>.cancelled` on explicit user cancellation, or
/// leave `.part` intact on shutdown pause (`delete_part == false`). Returns
/// `Ok(next_state)` on clean cancel/pause, or `Err(failed_state)` if deleting
/// `.part` or `.cancelled` failed (writing `<id>.cancelled` best-effort and
/// reporting real remaining bytes so callers never falsely claim deletion).
fn cleanup_part_for_cancel(
    models_dir: &Path,
    entry: &ModelCatalogEntry,
    bytes_downloaded: u64,
    delete_part: bool,
) -> Result<VoiceModelState, VoiceModelState> {
    if !delete_part {
        return Ok(phase_state(
            entry.id,
            VoiceModelPhase::NotInstalled,
            bytes_downloaded,
            entry.download_bytes,
            None,
        ));
    }
    let part_path = model_part_path(models_dir, entry.id);
    let marker_path = model_cancel_marker_path(models_dir, entry.id);
    if let Err(err) = remove_file_if_exists(&part_path) {
        let _ = write_cancel_marker(models_dir, &marker_path);
        let remaining_bytes = fs::metadata(&part_path)
            .map(|m| m.len().min(entry.download_bytes))
            .unwrap_or(bytes_downloaded);
        return Err(failed_state(
            entry,
            remaining_bytes,
            VoiceModelErrorCode::Unknown,
            None,
            format!("Could not remove cancelled partial model file: {err}"),
        ));
    }
    if let Err(err) = remove_file_if_exists(&marker_path) {
        return Err(failed_state(
            entry,
            0,
            VoiceModelErrorCode::Unknown,
            None,
            format!("Could not clear model cancel marker: {err}"),
        ));
    }
    Ok(disk_model_state(models_dir, entry))
}

struct ManagedOwner<'a> {
    manager: &'a ModelManager,
    id: VoiceModelId,
    run_id: u64,
}

struct RunContext<'a> {
    models_dir: &'a Path,
    part_path: PathBuf,
    marker_path: PathBuf,
    entry: &'a ModelCatalogEntry,
    cancel: &'a AtomicBool,
    owner: Option<ManagedOwner<'a>>,
}

impl<'a> RunContext<'a> {
    fn new(
        models_dir: &'a Path,
        entry: &'a ModelCatalogEntry,
        cancel: &'a AtomicBool,
        owner: Option<ManagedOwner<'a>>,
    ) -> Self {
        Self {
            models_dir,
            part_path: model_part_path(models_dir, entry.id),
            marker_path: model_cancel_marker_path(models_dir, entry.id),
            entry,
            cancel,
            owner,
        }
    }

    fn with_owner_lock<T>(
        &self,
        f: impl FnOnce(Option<&mut ManagerState>) -> Result<T, RunAbort>,
    ) -> Result<T, RunAbort> {
        match &self.owner {
            None => f(None),
            Some(owner) => {
                let mut mgr_state = owner.manager.state.lock().map_err(|_| RunAbort::Stale)?;
                let owns = mgr_state
                    .active
                    .get(&owner.id)
                    .map(|active| active.run_id == owner.run_id)
                    .unwrap_or(false);
                if !owns {
                    return Err(RunAbort::Stale);
                }
                f(Some(&mut mgr_state))
            }
        }
    }

    fn check_active(&self, bytes: u64) -> Result<(), RunAbort> {
        self.with_owner_lock(|_| Ok(()))?;
        if self.cancel.load(Ordering::Acquire) {
            return Err(RunAbort::Cancelled(bytes));
        }
        Ok(())
    }

    fn fail_or_abort(
        &self,
        bytes: u64,
        code: VoiceModelErrorCode,
        required_bytes: Option<u64>,
        detail: String,
    ) -> RunAbort {
        if let Err(abort) = self.check_active(bytes) {
            return abort;
        }
        RunAbort::Failed {
            bytes,
            code,
            required_bytes,
            detail,
        }
    }

    fn delete_part_if_owner(&self) -> Result<io::Result<()>, RunAbort> {
        self.with_owner_lock(|_| Ok(remove_file_if_exists(&self.part_path)))
    }

    fn open_part_if_owner(&self, append_mode: bool, bytes: u64) -> Result<File, RunAbort> {
        self.with_owner_lock(|_| {
            if self.cancel.load(Ordering::Acquire) {
                return Err(RunAbort::Cancelled(bytes));
            }
            let opened = if append_mode {
                OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(&self.part_path)
            } else {
                OpenOptions::new()
                    .create(true)
                    .write(true)
                    .truncate(true)
                    .open(&self.part_path)
            };
            opened.map_err(|err| {
                if self.cancel.load(Ordering::Acquire) {
                    RunAbort::Cancelled(bytes)
                } else {
                    RunAbort::Failed {
                        bytes: if append_mode { bytes } else { 0 },
                        code: VoiceModelErrorCode::Unknown,
                        required_bytes: None,
                        detail: if append_mode {
                            format!("Could not open partial model file: {err}")
                        } else {
                            format!("Could not create partial model file: {err}")
                        },
                    }
                }
            })
        })
    }

    fn promote_if_owner(
        &self,
        staging_dir: &Path,
        final_dir: &Path,
        bytes: u64,
    ) -> Result<Option<u64>, RunAbort> {
        self.with_owner_lock(|mgr_state| {
            if self.cancel.load(Ordering::Acquire) {
                return Err(RunAbort::Cancelled(bytes));
            }
            if final_dir.exists() {
                let _ = fs::remove_dir_all(final_dir);
            }
            if let Err(err) = fs::rename(staging_dir, final_dir) {
                return Err(if self.cancel.load(Ordering::Acquire) {
                    RunAbort::Cancelled(bytes)
                } else {
                    RunAbort::Failed {
                        bytes,
                        code: VoiceModelErrorCode::UnpackFailed,
                        required_bytes: None,
                        detail: format!("Could not move unpacked model into place: {err}"),
                    }
                });
            }
            let _ = remove_file_if_exists(&self.part_path);
            let _ = remove_file_if_exists(&self.marker_path);
            let promoted_seq = match (mgr_state, &self.owner) {
                (Some(mgr_state), Some(owner)) => {
                    mgr_state.active.remove(&owner.id);
                    Some(mgr_state.next_seq(owner.id))
                }
                _ => None,
            };
            Ok(promoted_seq)
        })
    }
}

fn phase_state(
    id: VoiceModelId,
    phase: VoiceModelPhase,
    bytes_downloaded: u64,
    total_bytes: u64,
    bytes_per_second: Option<u64>,
) -> VoiceModelState {
    VoiceModelState {
        id,
        phase,
        bytes_downloaded,
        total_bytes,
        bytes_per_second,
        error_code: None,
        required_bytes: None,
        error_message: None,
    }
}

/// Like [`download_and_install_entry`], with explicit control over whether a
/// cancellation deletes `<id>.part` (user-initiated cancel) or preserves it
/// (app shutdown / pause for next-startup auto-resume).
pub fn download_and_install_entry_with_cancel_policy<F>(
    models_dir: &Path,
    entry: &ModelCatalogEntry,
    cancel: &AtomicBool,
    delete_part_on_cancel: &AtomicBool,
    available_space_override: Option<u64>,
    mut on_progress: F,
) -> DownloadOutcome
where
    F: FnMut(VoiceModelState),
{
    let ctx = RunContext::new(models_dir, entry, cancel, None);
    let outcome = match run_download_pipeline(&ctx, available_space_override, &mut on_progress) {
        Ok((ready, _)) => DownloadOutcome {
            final_state: ready,
            cancelled: false,
        },
        Err(RunAbort::Stale) => DownloadOutcome {
            final_state: phase_state(
                entry.id,
                VoiceModelPhase::NotInstalled,
                0,
                entry.download_bytes,
                None,
            ),
            cancelled: true,
        },
        Err(RunAbort::Cancelled(bytes)) => match cleanup_part_for_cancel(
            models_dir,
            entry,
            bytes,
            delete_part_on_cancel.load(Ordering::Acquire),
        ) {
            Ok(state) => DownloadOutcome {
                final_state: state,
                cancelled: true,
            },
            Err(failed) => DownloadOutcome {
                final_state: failed,
                cancelled: false,
            },
        },
        Err(RunAbort::Failed {
            bytes,
            code,
            required_bytes,
            detail,
        }) => DownloadOutcome {
            final_state: failed_state(entry, bytes, code, required_bytes, detail),
            cancelled: false,
        },
    };
    on_progress(outcome.final_state.clone());
    outcome
}

/// Core download -> SHA-256 -> safe unpack -> atomic promote pipeline.
/// Emits only intermediate phases (`Downloading`, `Checking`, `Unpacking`);
/// callers reconcile and emit the single terminal state (`Ready`, `NotInstalled`,
/// or `Failed`) through their own terminal handler.
fn run_download_pipeline<F>(
    ctx: &RunContext<'_>,
    available_space_override: Option<u64>,
    on_progress: &mut F,
) -> Result<(VoiceModelState, Option<u64>), RunAbort>
where
    F: FnMut(VoiceModelState),
{
    let entry = ctx.entry;
    let initial_existing = fs::metadata(&ctx.part_path)
        .map(|m| m.len().min(entry.download_bytes))
        .unwrap_or(0);
    ctx.check_active(initial_existing)?;

    fs::create_dir_all(ctx.models_dir).map_err(|err| {
        ctx.fail_or_abort(
            0,
            VoiceModelErrorCode::Unknown,
            None,
            format!("Could not prepare model directory: {err}"),
        )
    })?;

    let mut existing_bytes = fs::metadata(&ctx.part_path).map(|m| m.len()).unwrap_or(0);
    if existing_bytes > entry.download_bytes && entry.download_bytes > 0 {
        let _ = ctx.delete_part_if_owner()?;
        existing_bytes = 0;
    }

    let remaining_archive = entry.download_bytes.saturating_sub(existing_bytes);
    let required_bytes = remaining_archive
        .saturating_add(entry.unpacked_bytes)
        .saturating_add(DISK_HEADROOM_BYTES);

    let free_space = available_space_override.or_else(|| available_disk_space(ctx.models_dir));
    if let Some(available) = free_space {
        if available < required_bytes {
            return Err(ctx.fail_or_abort(
                existing_bytes,
                VoiceModelErrorCode::InsufficientSpace,
                Some(required_bytes),
                format!(
                    "Need {} bytes free, only {} bytes available.",
                    required_bytes, available
                ),
            ));
        }
    }

    // 1. Download (or resume) into `<id>.part` unless already full length.
    if entry.download_bytes == 0 || existing_bytes < entry.download_bytes {
        existing_bytes = download_part_with_resume(ctx, existing_bytes, on_progress)?;
    }

    ctx.check_active(existing_bytes)?;

    // 2. Verify SHA-256 digest; delete `.part` on mismatch.
    on_progress(phase_state(
        entry.id,
        VoiceModelPhase::Checking,
        existing_bytes,
        entry.download_bytes.max(existing_bytes),
        None,
    ));

    match compute_file_sha256(&ctx.part_path, ctx.cancel) {
        Ok(Some(actual_hex)) => {
            ctx.check_active(existing_bytes)?;
            if !actual_hex.eq_ignore_ascii_case(&entry.sha256) {
                let (reported_bytes, detail) = match ctx.delete_part_if_owner()? {
                    Ok(()) => (
                        0,
                        "Downloaded model archive failed SHA-256 verification and was removed."
                            .to_string(),
                    ),
                    Err(err) => {
                        let remaining = fs::metadata(&ctx.part_path)
                            .map(|m| m.len().min(entry.download_bytes))
                            .unwrap_or(existing_bytes);
                        (
                            remaining,
                            format!(
                                "Downloaded model archive failed SHA-256 verification, and could not be removed: {err}"
                            ),
                        )
                    }
                };
                return Err(ctx.fail_or_abort(
                    reported_bytes,
                    VoiceModelErrorCode::ChecksumMismatch,
                    None,
                    detail,
                ));
            }
        }
        Ok(None) => {
            ctx.check_active(existing_bytes)?;
            return Err(RunAbort::Cancelled(existing_bytes));
        }
        Err(err) => {
            return Err(ctx.fail_or_abort(
                existing_bytes,
                VoiceModelErrorCode::Unknown,
                None,
                format!("Could not verify model archive: {err}"),
            ));
        }
    }

    ctx.check_active(existing_bytes)?;

    // 3. Unpack into a unique staging directory, keeping only the 4 required files.
    on_progress(phase_state(
        entry.id,
        VoiceModelPhase::Unpacking,
        existing_bytes,
        entry.download_bytes.max(existing_bytes),
        None,
    ));

    let mut staging = StagingDirGuard::new(ctx.models_dir.join(format!(
        ".{}.staging-{}-{}",
        entry.id.as_str(),
        std::process::id(),
        rand::random::<u32>()
    )));

    match unpack_model_archive(&ctx.part_path, staging.path(), ctx.cancel) {
        Ok(true) => {
            ctx.check_active(existing_bytes)?;
            let final_dir = model_dir(ctx.models_dir, entry.id);
            let promoted_seq = ctx.promote_if_owner(staging.path(), &final_dir, existing_bytes)?;
            staging.disarm();
            let final_bytes = entry.download_bytes.max(existing_bytes);
            Ok((
                phase_state(
                    entry.id,
                    VoiceModelPhase::Ready,
                    final_bytes,
                    final_bytes,
                    None,
                ),
                promoted_seq,
            ))
        }
        Ok(false) => {
            ctx.check_active(existing_bytes)?;
            Err(RunAbort::Cancelled(existing_bytes))
        }
        Err(detail) => Err(ctx.fail_or_abort(
            existing_bytes,
            VoiceModelErrorCode::UnpackFailed,
            None,
            detail,
        )),
    }
}

fn download_part_with_resume<F>(
    ctx: &RunContext<'_>,
    mut existing_bytes: u64,
    on_progress: &mut F,
) -> Result<u64, RunAbort>
where
    F: FnMut(VoiceModelState),
{
    let entry = ctx.entry;
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(30))
        .build();

    let mut retried_range = false;
    let (response, append_mode) = loop {
        ctx.check_active(existing_bytes)?;

        let mut req = agent.get(&entry.url);
        if existing_bytes > 0 {
            req = req.set("Range", &format!("bytes={existing_bytes}-"));
        }

        let call_result = req.call();

        // Check supersession and cancellation before inspecting the response or
        // error so a user cancel arriving while `req.call()` blocked always wins
        // over a late transport/HTTP failure.
        ctx.check_active(existing_bytes)?;

        match call_result {
            Ok(resp) => {
                let status = resp.status();
                if existing_bytes > 0 && status == 206 {
                    break (resp, true);
                } else if status == 200 {
                    // Server ignored Range or this is a fresh download: restart from byte 0.
                    existing_bytes = 0;
                    break (resp, false);
                } else {
                    return Err(ctx.fail_or_abort(
                        existing_bytes,
                        VoiceModelErrorCode::NetworkInterrupted,
                        None,
                        format!("Unexpected HTTP status {status} downloading model."),
                    ));
                }
            }
            Err(ureq::Error::Status(416, _)) if existing_bytes > 0 && !retried_range => {
                retried_range = true;
                ctx.delete_part_if_owner()?.map_err(|err| {
                    ctx.fail_or_abort(
                        existing_bytes,
                        VoiceModelErrorCode::Unknown,
                        None,
                        format!("Could not reset partial model file: {err}"),
                    )
                })?;
                existing_bytes = 0;
                continue;
            }
            Err(ureq::Error::Status(code, _)) => {
                return Err(ctx.fail_or_abort(
                    existing_bytes,
                    VoiceModelErrorCode::NetworkInterrupted,
                    None,
                    format!("Model server returned HTTP {code}."),
                ));
            }
            Err(ureq::Error::Transport(transport)) => {
                return Err(ctx.fail_or_abort(
                    existing_bytes,
                    VoiceModelErrorCode::NetworkInterrupted,
                    None,
                    format!("Download interrupted: {transport}"),
                ));
            }
        }
    };

    let mut file = ctx.open_part_if_owner(append_mode, existing_bytes)?;

    let mut downloaded = existing_bytes;
    let total_bytes = entry.download_bytes;
    let started_at = Instant::now();
    let mut bytes_this_run: u64 = 0;

    on_progress(phase_state(
        entry.id,
        VoiceModelPhase::Downloading,
        downloaded,
        total_bytes,
        None,
    ));
    let mut last_emit = Instant::now();

    let mut reader = response.into_reader();
    let mut buf = [0u8; 64 * 1024];

    loop {
        if let Err(abort) = ctx.check_active(downloaded) {
            let _ = file.flush();
            return Err(abort);
        }

        let read_n = match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
            Err(err) => {
                let _ = file.flush();
                return Err(ctx.fail_or_abort(
                    downloaded,
                    VoiceModelErrorCode::NetworkInterrupted,
                    None,
                    format!("Connection lost during download: {err}"),
                ));
            }
        };

        if let Err(abort) = ctx.check_active(downloaded) {
            let _ = file.flush();
            return Err(abort);
        }

        if let Err(err) = file.write_all(&buf[..read_n]) {
            return Err(ctx.fail_or_abort(
                downloaded,
                VoiceModelErrorCode::Unknown,
                None,
                format!("Could not write model archive: {err}"),
            ));
        }

        downloaded = downloaded.saturating_add(read_n as u64);
        bytes_this_run = bytes_this_run.saturating_add(read_n as u64);

        let now = Instant::now();
        if now.duration_since(last_emit) >= PROGRESS_EMIT_INTERVAL {
            if let Err(abort) = ctx.check_active(downloaded) {
                let _ = file.flush();
                return Err(abort);
            }
            let elapsed = now.duration_since(started_at).as_secs_f64();
            let bps = if elapsed > 0.05 {
                Some((bytes_this_run as f64 / elapsed) as u64)
            } else {
                None
            };
            on_progress(VoiceModelState {
                id: entry.id,
                phase: VoiceModelPhase::Downloading,
                bytes_downloaded: downloaded,
                total_bytes: total_bytes.max(downloaded),
                bytes_per_second: bps,
                error_code: None,
                required_bytes: None,
                error_message: None,
            });
            last_emit = now;
        }
    }

    let flush_result = file.flush();
    ctx.check_active(downloaded)?;
    if let Err(err) = flush_result {
        return Err(ctx.fail_or_abort(
            downloaded,
            VoiceModelErrorCode::Unknown,
            None,
            format!("Could not flush model archive: {err}"),
        ));
    }

    if entry.download_bytes > 0 && downloaded < entry.download_bytes {
        return Err(ctx.fail_or_abort(
            downloaded,
            VoiceModelErrorCode::NetworkInterrupted,
            None,
            format!(
                "Download ended early ({downloaded} of {} bytes received).",
                entry.download_bytes
            ),
        ));
    }

    Ok(downloaded)
}

fn compute_file_sha256(path: &Path, cancel: &AtomicBool) -> io::Result<Option<String>> {
    let mut reader = BufReader::new(File::open(path)?);
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        if cancel.load(Ordering::Acquire) {
            return Ok(None);
        }
        let n = match reader.read(&mut buf) {
            Ok(n) => n,
            Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
            Err(err) => {
                if cancel.load(Ordering::Acquire) {
                    return Ok(None);
                }
                return Err(err);
            }
        };
        if cancel.load(Ordering::Acquire) {
            return Ok(None);
        }
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    if cancel.load(Ordering::Acquire) {
        return Ok(None);
    }
    Ok(Some(hex::encode(hasher.finalize())))
}

/// Unpack only the four required model files from a `.tar.bz2` archive into
/// `staging_dir`, stripping parent directories and rejecting traversal/links,
/// then generate `bpe.vocab` beside `tokens.txt`.
fn unpack_model_archive(
    archive_path: &Path,
    staging_dir: &Path,
    cancel: &AtomicBool,
) -> Result<bool, String> {
    if cancel.load(Ordering::Acquire) {
        return Ok(false);
    }

    fs::create_dir_all(staging_dir)
        .map_err(|err| format!("Could not create staging directory: {err}"))?;

    let file = File::open(archive_path)
        .map_err(|err| format!("Could not open downloaded model archive: {err}"))?;
    let decoder = BzDecoder::new(BufReader::new(file));
    let mut archive = tar::Archive::new(decoder);

    let entries = archive
        .entries()
        .map_err(|err| format!("Could not read model archive entries: {err}"))?;

    let mut extracted = HashSet::new();

    for entry_res in entries {
        if cancel.load(Ordering::Acquire) {
            return Ok(false);
        }
        let mut entry = match entry_res {
            Ok(entry) => entry,
            Err(err) => {
                if cancel.load(Ordering::Acquire) {
                    return Ok(false);
                }
                return Err(format!("Corrupt entry in model archive: {err}"));
            }
        };
        if !entry.header().entry_type().is_file() {
            continue;
        }

        let file_name = {
            let entry_path = entry
                .path()
                .map_err(|err| format!("Invalid path in model archive: {err}"))?;

            // Reject any archive entry containing path traversal components.
            if entry_path.components().any(|c| {
                matches!(
                    c,
                    Component::ParentDir | Component::RootDir | Component::Prefix(_)
                )
            }) {
                continue;
            }

            let Some(name) = entry_path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };

            let Some(&required_name) = REQUIRED_MODEL_FILES.iter().find(|&&req| req == name) else {
                continue;
            };

            required_name
        };

        let dest = staging_dir.join(file_name);
        let mut out_file =
            File::create(&dest).map_err(|err| format!("Could not extract {file_name}: {err}"))?;
        if let Err(err) = io::copy(&mut entry, &mut out_file) {
            if cancel.load(Ordering::Acquire) {
                return Ok(false);
            }
            return Err(format!("Could not copy {file_name}: {err}"));
        }
        if let Err(err) = out_file.flush() {
            if cancel.load(Ordering::Acquire) {
                return Ok(false);
            }
            return Err(format!("Could not flush {file_name}: {err}"));
        }
        if cancel.load(Ordering::Acquire) {
            return Ok(false);
        }
        extracted.insert(file_name.to_string());
    }

    if cancel.load(Ordering::Acquire) {
        return Ok(false);
    }

    for required in REQUIRED_MODEL_FILES {
        if !extracted.contains(required) {
            return Err(format!(
                "Model archive is missing required file: {required}"
            ));
        }
    }

    if cancel.load(Ordering::Acquire) {
        return Ok(false);
    }

    if let Err(err) = ensure_bpe_vocab(staging_dir) {
        if cancel.load(Ordering::Acquire) {
            return Ok(false);
        }
        return Err(format!("Could not generate bpe.vocab: {err}"));
    }

    if cancel.load(Ordering::Acquire) {
        return Ok(false);
    }

    Ok(true)
}

fn failed_state(
    entry: &ModelCatalogEntry,
    bytes_downloaded: u64,
    code: VoiceModelErrorCode,
    required_bytes: Option<u64>,
    message: String,
) -> VoiceModelState {
    VoiceModelState {
        id: entry.id,
        phase: VoiceModelPhase::Failed,
        bytes_downloaded,
        total_bytes: entry.download_bytes,
        bytes_per_second: None,
        error_code: Some(code),
        required_bytes,
        error_message: Some(message),
    }
}

fn is_inflight_phase(phase: VoiceModelPhase) -> bool {
    matches!(
        phase,
        VoiceModelPhase::Downloading | VoiceModelPhase::Checking | VoiceModelPhase::Unpacking
    )
}

struct ActiveDownload {
    run_id: u64,
    cancel: Arc<AtomicBool>,
    delete_part_on_cancel: Arc<AtomicBool>,
    state: VoiceModelState,
}

struct ManagerState {
    active: HashMap<VoiceModelId, ActiveDownload>,
    shutting_down: bool,
    /// Monotonic per-model sequence counter incremented on every authoritative
    /// state transition so delayed notifications cannot overwrite newer state
    /// after `self.state` is unlocked.
    seq: HashMap<VoiceModelId, u64>,
}

impl ManagerState {
    fn next_seq(&mut self, id: VoiceModelId) -> u64 {
        let entry = self.seq.entry(id).or_insert(0);
        *entry += 1;
        *entry
    }

    fn current_seq(&self, id: VoiceModelId) -> u64 {
        self.seq.get(&id).copied().unwrap_or(0)
    }
}

struct PendingEmit {
    id: VoiceModelId,
    seq: u64,
    state: VoiceModelState,
}

/// Download already validated and registered in `ModelManager` under its state
/// lock, ready to have its worker thread spawned outside the lock.
pub(crate) struct PreparedDownload {
    id: VoiceModelId,
    run_id: u64,
    seq: u64,
    entry: ModelCatalogEntry,
    cancel: Arc<AtomicBool>,
    delete_part_on_cancel: Arc<AtomicBool>,
    initial: VoiceModelState,
}

/// Coordinates active model downloads and disk status across all desktop windows.
pub struct ModelManager {
    models_dir: PathBuf,
    catalog: HashMap<VoiceModelId, ModelCatalogEntry>,
    state: Mutex<ManagerState>,
    /// Per-model emission gate serializing event delivery for one model
    /// without blocking concurrent models or holding `self.state` across
    /// callbacks. Stores the highest sequence number delivered for that model.
    emit_gates: HashMap<VoiceModelId, Mutex<u64>>,
    next_run_id: AtomicU64,
}

impl ModelManager {
    pub fn new(storage_root: &Path) -> Self {
        let entries = VoiceModelId::ALL.into_iter().map(catalog_entry).collect();
        Self::new_with_catalog(storage_root, entries)
    }

    pub fn new_with_catalog(storage_root: &Path, entries: Vec<ModelCatalogEntry>) -> Self {
        let mut catalog = HashMap::new();
        let mut emit_gates = HashMap::new();
        for id in VoiceModelId::ALL {
            catalog.insert(id, catalog_entry(id));
            emit_gates.insert(id, Mutex::new(0));
        }
        for entry in entries {
            catalog.insert(entry.id, entry);
        }
        Self {
            models_dir: models_dir_from_storage_root(storage_root),
            catalog,
            state: Mutex::new(ManagerState {
                active: HashMap::new(),
                shutting_down: false,
                seq: HashMap::new(),
            }),
            emit_gates,
            next_run_id: AtomicU64::new(1),
        }
    }

    /// Deliver a state notification strictly in per-model sequence order
    /// without holding `self.state` across `emit`. Drops any delayed event
    /// superseded by a newer committed transition (e.g. Remove, Cancel, or a
    /// replacement download).
    fn emit_ordered<F>(&self, pending: PendingEmit, emit: F)
    where
        F: FnOnce(VoiceModelState),
    {
        let Some(gate) = self.emit_gates.get(&pending.id) else {
            return;
        };
        let Ok(mut last_emitted) = gate.lock() else {
            return;
        };
        let current_seq = match self.state.lock() {
            Ok(mgr_state) => mgr_state.current_seq(pending.id),
            Err(_) => return,
        };
        if pending.seq < current_seq || pending.seq <= *last_emitted {
            return;
        }
        *last_emitted = pending.seq;
        emit(pending.state);
    }

    fn catalog_for(&self, id: VoiceModelId) -> ModelCatalogEntry {
        self.catalog
            .get(&id)
            .cloned()
            .unwrap_or_else(|| catalog_entry(id))
    }

    pub fn models_dir(&self) -> &Path {
        &self.models_dir
    }

    pub fn status_all(&self) -> Vec<VoiceModelState> {
        let guard = self.state.lock().ok();
        VoiceModelId::ALL
            .into_iter()
            .map(|id| {
                if let Some(active) = guard.as_ref().and_then(|s| s.active.get(&id)) {
                    active.state.clone()
                } else {
                    disk_model_state(&self.models_dir, &self.catalog_for(id))
                }
            })
            .collect()
    }

    /// Return the installed model directory, ensuring `bpe.vocab` exists and
    /// propagating any `bpe.vocab` creation/read failure instead of swallowing it.
    pub fn installed_model_dir(&self, id: VoiceModelId) -> Result<Option<PathBuf>, String> {
        if is_model_installed(&self.models_dir, id) {
            let dir = model_dir(&self.models_dir, id);
            ensure_bpe_vocab(&dir).map_err(|err| {
                format!(
                    "Could not prepare bpe.vocab for model {}: {err}",
                    id.as_str()
                )
            })?;
            Ok(Some(dir))
        } else {
            Ok(None)
        }
    }

    /// Atomically discover interrupted `.part` downloads, clean up stale
    /// prior-session cancel markers / zero-length partials, and register every
    /// resumable download in `state.active` under `self.state.lock()`.
    ///
    /// Performs only local metadata/unlink checks (no network I/O or thread
    /// spawns) so callers can publish the manager to IPC and shutdown only
    /// after startup discovery and registration are complete.
    pub(crate) fn prepare_interrupted_downloads(&self) -> Vec<PreparedDownload> {
        let Ok(mut mgr_state) = self.state.lock() else {
            return Vec::new();
        };
        if mgr_state.shutting_down {
            return Vec::new();
        }
        let mut prepared = Vec::new();
        for id in VoiceModelId::ALL {
            if mgr_state.active.contains_key(&id) {
                continue;
            }
            let part_path = model_part_path(&self.models_dir, id);
            let marker_path = model_cancel_marker_path(&self.models_dir, id);
            if is_model_installed(&self.models_dir, id) {
                let _ = remove_file_if_exists(&marker_path);
                continue;
            }
            if marker_path.exists() {
                // Durable explicit Cancel from a prior session: delete any
                // leftover `.part` and never auto-resume it. Keep the marker
                // on disk if `.part` could not be deleted so future starts also
                // refuse to auto-resume.
                if remove_file_if_exists(&part_path).is_ok() {
                    let _ = remove_file_if_exists(&marker_path);
                }
                continue;
            }
            let Ok(meta) = fs::metadata(&part_path) else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            if meta.len() == 0 {
                let _ = remove_file_if_exists(&part_path);
                continue;
            }
            let entry = self.catalog_for(id);
            let cancel = Arc::new(AtomicBool::new(false));
            let delete_part_on_cancel = Arc::new(AtomicBool::new(false));
            let run_id = self.next_run_id.fetch_add(1, Ordering::Relaxed);
            let initial = phase_state(
                id,
                VoiceModelPhase::Downloading,
                meta.len().min(entry.download_bytes),
                entry.download_bytes,
                None,
            );
            mgr_state.active.insert(
                id,
                ActiveDownload {
                    run_id,
                    cancel: Arc::clone(&cancel),
                    delete_part_on_cancel: Arc::clone(&delete_part_on_cancel),
                    state: initial.clone(),
                },
            );
            let seq = mgr_state.next_seq(id);
            prepared.push(PreparedDownload {
                id,
                run_id,
                seq,
                entry,
                cancel,
                delete_part_on_cancel,
                initial,
            });
        }
        prepared
    }

    /// Launch worker threads for downloads previously registered via
    /// [`Self::prepare_interrupted_downloads`]. If a registered download was
    /// cancelled, removed, or paused for shutdown before launch, finalizes it
    /// cleanly without spawning a worker.
    pub(crate) fn launch_prepared_downloads<F>(
        self: &Arc<Self>,
        prepared: Vec<PreparedDownload>,
        emit: F,
    ) where
        F: Fn(VoiceModelState) + Send + Sync + 'static,
    {
        let emit = Arc::new(emit);
        for item in prepared {
            let _ = self.launch_prepared_download(item, Arc::clone(&emit), |thread_name, work| {
                std::thread::Builder::new()
                    .name(thread_name)
                    .spawn(work)
                    .map(|_| ())
            });
        }
    }

    /// Automatically resume any interrupted `.part` downloads found on disk at
    /// startup (from a network drop, app exit, or crash). User-initiated
    /// cancellations either remove `.part` or leave `<id>.cancelled`, which is
    /// cleaned up here without resuming.
    pub fn resume_interrupted_downloads<F>(self: &Arc<Self>, emit: F)
    where
        F: Fn(VoiceModelState) + Send + Sync + 'static,
    {
        let prepared = self.prepare_interrupted_downloads();
        self.launch_prepared_downloads(prepared, emit);
    }

    /// Start an asynchronous download for `id`. Idempotent if already running.
    pub fn start_download<F>(self: &Arc<Self>, id: VoiceModelId, emit: F) -> Result<(), String>
    where
        F: Fn(VoiceModelState) + Send + Sync + 'static,
    {
        self.start_download_with_spawner(id, emit, |thread_name, work| {
            std::thread::Builder::new()
                .name(thread_name)
                .spawn(work)
                .map(|_| ())
        })
    }

    /// Internal seam allowing contract tests to simulate thread-spawn failure
    /// and concurrent cancellation/replacement deterministically.
    pub(crate) fn start_download_with_spawner<F, S>(
        self: &Arc<Self>,
        id: VoiceModelId,
        emit: F,
        spawn_worker: S,
    ) -> Result<(), String>
    where
        F: Fn(VoiceModelState) + Send + Sync + 'static,
        S: FnOnce(String, Box<dyn FnOnce() + Send + 'static>) -> io::Result<()>,
    {
        let entry = self.catalog_for(id);
        let cancel = Arc::new(AtomicBool::new(false));
        let delete_part_on_cancel = Arc::new(AtomicBool::new(false));
        let run_id = self.next_run_id.fetch_add(1, Ordering::Relaxed);
        let emit = Arc::new(emit);

        let prepared = {
            let mut mgr_state = self
                .state
                .lock()
                .map_err(|_| "Voice model manager state poisoned".to_string())?;
            if mgr_state.shutting_down {
                return Err("Voice service is shutting down.".to_string());
            }
            if let Some(existing) = mgr_state.active.get(&id) {
                if is_inflight_phase(existing.state.phase) {
                    return Ok(());
                }
            }
            let part_path = model_part_path(&self.models_dir, id);
            let marker_path = model_cancel_marker_path(&self.models_dir, id);
            if marker_path.exists() {
                remove_file_if_exists(&part_path).map_err(|err| {
                    format!("Could not remove previously cancelled partial download: {err}")
                })?;
                remove_file_if_exists(&marker_path)
                    .map_err(|err| format!("Could not clear previous cancel marker: {err}"))?;
            }
            let initial = phase_state(
                id,
                VoiceModelPhase::Downloading,
                fs::metadata(&part_path)
                    .map(|m| m.len().min(entry.download_bytes))
                    .unwrap_or(0),
                entry.download_bytes,
                None,
            );
            mgr_state.active.insert(
                id,
                ActiveDownload {
                    run_id,
                    cancel: Arc::clone(&cancel),
                    delete_part_on_cancel: Arc::clone(&delete_part_on_cancel),
                    state: initial.clone(),
                },
            );
            let seq = mgr_state.next_seq(id);
            PreparedDownload {
                id,
                run_id,
                seq,
                entry,
                cancel,
                delete_part_on_cancel,
                initial,
            }
        };

        self.launch_prepared_download(prepared, emit, spawn_worker)
    }

    fn launch_prepared_download<F, S>(
        self: &Arc<Self>,
        prepared: PreparedDownload,
        emit: Arc<F>,
        spawn_worker: S,
    ) -> Result<(), String>
    where
        F: Fn(VoiceModelState) + Send + Sync + 'static,
        S: FnOnce(String, Box<dyn FnOnce() + Send + 'static>) -> io::Result<()>,
    {
        let PreparedDownload {
            id,
            run_id,
            seq,
            entry,
            cancel,
            delete_part_on_cancel,
            initial,
        } = prepared;
        let initial_bytes = initial.bytes_downloaded;

        if cancel.load(Ordering::Acquire) {
            return self.finalize_cancelled_before_spawn(
                id,
                run_id,
                &entry,
                &cancel,
                &delete_part_on_cancel,
                initial_bytes,
                &*emit,
            );
        }

        self.emit_ordered(
            PendingEmit {
                id,
                seq,
                state: initial,
            },
            &*emit,
        );

        if cancel.load(Ordering::Acquire) {
            return self.finalize_cancelled_before_spawn(
                id,
                run_id,
                &entry,
                &cancel,
                &delete_part_on_cancel,
                initial_bytes,
                &*emit,
            );
        }

        let manager = Arc::clone(self);
        let worker_entry = entry.clone();
        let worker_emit = Arc::clone(&emit);
        let worker_cancel = Arc::clone(&cancel);
        let worker_delete_on_cancel = Arc::clone(&delete_part_on_cancel);
        let thread_name = format!("clio-voice-download-{}", id.as_str());
        let spawn_result = spawn_worker(
            thread_name,
            Box::new(move || {
                let ctx = RunContext::new(
                    &manager.models_dir,
                    &worker_entry,
                    &worker_cancel,
                    Some(ManagedOwner {
                        manager: &manager,
                        id,
                        run_id,
                    }),
                );
                let result = run_download_pipeline(&ctx, None, &mut |state| {
                    let pending = if let Ok(mut mgr_state) = manager.state.lock() {
                        if let Some(active) = mgr_state.active.get_mut(&id) {
                            if active.run_id == run_id && !worker_cancel.load(Ordering::Acquire) {
                                active.state = state.clone();
                                let seq = mgr_state.next_seq(id);
                                Some(PendingEmit { id, seq, state })
                            } else {
                                None
                            }
                        } else {
                            None
                        }
                    } else {
                        None
                    };
                    if let Some(pending) = pending {
                        manager.emit_ordered(pending, &*worker_emit);
                    }
                });

                if let Some(terminal) = manager.finalize_run(
                    id,
                    run_id,
                    &worker_entry,
                    &worker_cancel,
                    &worker_delete_on_cancel,
                    result,
                ) {
                    manager.emit_ordered(terminal, &*worker_emit);
                }
            }),
        );

        match spawn_result {
            Ok(()) => Ok(()),
            Err(err) => {
                let err_msg = format!("Could not start model download worker: {err}");
                let existing_part_bytes = fs::metadata(model_part_path(&self.models_dir, id))
                    .map(|m| m.len().min(entry.download_bytes))
                    .unwrap_or(0);
                let terminal = self.finalize_run(
                    id,
                    run_id,
                    &entry,
                    &cancel,
                    &delete_part_on_cancel,
                    Err(RunAbort::Failed {
                        bytes: existing_part_bytes,
                        code: VoiceModelErrorCode::Unknown,
                        required_bytes: None,
                        detail: err_msg.clone(),
                    }),
                );
                if let Some(pending) = terminal {
                    let was_clean_cancel = pending.state.phase != VoiceModelPhase::Failed;
                    let error_detail = pending.state.error_message.clone();
                    self.emit_ordered(pending, &*emit);
                    if was_clean_cancel {
                        return Ok(());
                    }
                    return Err(error_detail.unwrap_or(err_msg));
                }
                Err(err_msg)
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn finalize_cancelled_before_spawn<F>(
        &self,
        id: VoiceModelId,
        run_id: u64,
        entry: &ModelCatalogEntry,
        cancel: &AtomicBool,
        delete_part_on_cancel: &AtomicBool,
        bytes: u64,
        emit: &F,
    ) -> Result<(), String>
    where
        F: Fn(VoiceModelState),
    {
        if let Some(pending) = self.finalize_run(
            id,
            run_id,
            entry,
            cancel,
            delete_part_on_cancel,
            Err(RunAbort::Cancelled(bytes)),
        ) {
            let was_failed = pending.state.phase == VoiceModelPhase::Failed;
            let error_detail = pending.state.error_message.clone();
            self.emit_ordered(pending, emit);
            if was_failed {
                return Err(error_detail.unwrap_or_else(|| {
                    "Could not finalize cancelled model download.".to_string()
                }));
            }
        }
        Ok(())
    }

    fn finalize_run(
        &self,
        id: VoiceModelId,
        run_id: u64,
        entry: &ModelCatalogEntry,
        cancel: &AtomicBool,
        delete_part_on_cancel: &AtomicBool,
        result: Result<(VoiceModelState, Option<u64>), RunAbort>,
    ) -> Option<PendingEmit> {
        let mut mgr_state = self.state.lock().ok()?;

        if let Ok((ready, promoted_seq)) = result {
            // `RunContext::promote_if_owner` removed `id` and stamped
            // `promoted_seq` atomically under `self.state.lock()`. Emit `Ready`
            // ONLY if no newer transition (Remove, Cancel, or replacement
            // download) has committed since promotion.
            let seq = promoted_seq?;
            if mgr_state.current_seq(id) == seq && !mgr_state.active.contains_key(&id) {
                return Some(PendingEmit {
                    id,
                    seq,
                    state: ready,
                });
            }
            return None;
        }

        let is_owner = mgr_state
            .active
            .get(&id)
            .map(|active| active.run_id == run_id)
            .unwrap_or(false);
        if !is_owner {
            return None;
        }

        let cancelled_bytes = match &result {
            Err(RunAbort::Cancelled(bytes)) => Some(*bytes),
            Err(RunAbort::Failed { bytes, .. }) if cancel.load(Ordering::Acquire) => Some(*bytes),
            _ => None,
        };
        if let Some(bytes) = cancelled_bytes {
            let delete_part = delete_part_on_cancel.load(Ordering::Acquire);
            return match cleanup_part_for_cancel(&self.models_dir, entry, bytes, delete_part) {
                Ok(state) => {
                    mgr_state.active.remove(&id);
                    let seq = mgr_state.next_seq(id);
                    Some(PendingEmit { id, seq, state })
                }
                Err(failed) => {
                    if let Some(active) = mgr_state.active.get_mut(&id) {
                        active.state = failed.clone();
                    }
                    let seq = mgr_state.next_seq(id);
                    Some(PendingEmit {
                        id,
                        seq,
                        state: failed,
                    })
                }
            };
        }

        match result {
            Ok(_) | Err(RunAbort::Stale) | Err(RunAbort::Cancelled(_)) => None,
            Err(RunAbort::Failed {
                bytes,
                code,
                required_bytes,
                detail,
            }) => {
                let failed = failed_state(entry, bytes, code, required_bytes, detail);
                if let Some(active) = mgr_state.active.get_mut(&id) {
                    active.state = failed.clone();
                }
                let seq = mgr_state.next_seq(id);
                Some(PendingEmit {
                    id,
                    seq,
                    state: failed,
                })
            }
        }
    }

    /// User-initiated cancel: durably record cancellation before acknowledging
    /// so an immediate app quit cannot auto-resume `<id>.part` on next startup,
    /// and remove `<id>.part` (surfacing any cleanup failure visibly instead of
    /// claiming data was deleted).
    pub fn cancel_download<F>(&self, id: VoiceModelId, emit: F) -> Result<(), String>
    where
        F: Fn(VoiceModelState),
    {
        let entry = self.catalog_for(id);
        let (pending_emit, result) = {
            let mut mgr_state = self
                .state
                .lock()
                .map_err(|_| "Voice model manager state poisoned".to_string())?;
            let marker_path = model_cancel_marker_path(&self.models_dir, id);

            if let Some(active) = mgr_state.active.get(&id) {
                if is_inflight_phase(active.state.phase) {
                    active.delete_part_on_cancel.store(true, Ordering::Release);
                    active.cancel.store(true, Ordering::Release);
                    mgr_state.next_seq(id);
                    return write_cancel_marker(&self.models_dir, &marker_path)
                        .map_err(|err| format!("Could not record download cancellation: {err}"));
                }
                mgr_state.active.remove(&id);
            }

            let existing_bytes = fs::metadata(model_part_path(&self.models_dir, id))
                .map(|m| m.len().min(entry.download_bytes))
                .unwrap_or(0);
            match cleanup_part_for_cancel(&self.models_dir, &entry, existing_bytes, true) {
                Ok(state) => {
                    let seq = mgr_state.next_seq(id);
                    (Some(PendingEmit { id, seq, state }), Ok(()))
                }
                Err(failed) => {
                    let error = failed
                        .error_message
                        .clone()
                        .unwrap_or_else(|| "Could not remove cancelled partial model file.".into());
                    let run_id = self.next_run_id.fetch_add(1, Ordering::Relaxed);
                    mgr_state.active.insert(
                        id,
                        ActiveDownload {
                            run_id,
                            cancel: Arc::new(AtomicBool::new(false)),
                            delete_part_on_cancel: Arc::new(AtomicBool::new(false)),
                            state: failed.clone(),
                        },
                    );
                    let seq = mgr_state.next_seq(id);
                    (
                        Some(PendingEmit {
                            id,
                            seq,
                            state: failed,
                        }),
                        Err(error),
                    )
                }
            }
        };

        if let Some(pending) = pending_emit {
            self.emit_ordered(pending, emit);
        }
        result
    }

    /// App-shutdown pause: mark manager as shutting down so no later download
    /// or startup resume can register new workers, and signal all active
    /// downloads to stop while preserving `<id>.part` on disk (and writing no
    /// cancel marker) so the next startup automatically resumes them.
    pub fn pause_all_for_shutdown(&self) {
        if let Ok(mut mgr_state) = self.state.lock() {
            mgr_state.shutting_down = true;
            let mut paused_ids = Vec::new();
            for (&id, active) in &mgr_state.active {
                if is_inflight_phase(active.state.phase) {
                    active.cancel.store(true, Ordering::Release);
                    paused_ids.push(id);
                }
            }
            for id in paused_ids {
                mgr_state.next_seq(id);
            }
        }
    }

    pub fn remove_model<F>(&self, id: VoiceModelId, emit: F) -> Result<(), String>
    where
        F: Fn(VoiceModelState),
    {
        let entry = self.catalog_for(id);
        let pending = {
            let mut mgr_state = self
                .state
                .lock()
                .map_err(|_| "Voice model manager state poisoned".to_string())?;
            if let Some(active) = mgr_state.active.remove(&id) {
                active.delete_part_on_cancel.store(true, Ordering::Release);
                active.cancel.store(true, Ordering::Release);
                mgr_state.next_seq(id);
            }
            let dir = model_dir(&self.models_dir, id);
            if dir.exists() {
                fs::remove_dir_all(&dir)
                    .map_err(|err| format!("Could not remove model folder: {err}"))?;
            }
            let part = model_part_path(&self.models_dir, id);
            let marker = model_cancel_marker_path(&self.models_dir, id);
            if let Err(err) = remove_file_if_exists(&part) {
                let _ = write_cancel_marker(&self.models_dir, &marker);
                return Err(format!("Could not remove partial model file: {err}"));
            }
            let _ = remove_file_if_exists(&marker);
            let state = disk_model_state(&self.models_dir, &entry);
            let seq = mgr_state.next_seq(id);
            PendingEmit { id, seq, state }
        };
        self.emit_ordered(pending, emit);
        Ok(())
    }
}
