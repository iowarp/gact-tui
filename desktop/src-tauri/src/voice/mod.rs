//! Native Desktop voice dictation service and Tauri v2 IPC commands.
//!
//! Coordinates:
//! - One active microphone capture across all windows (starting a new capture
//!   cleanly supersedes any existing one with `capture_superseded`).
//! - Local offline recognition via the `clio-voice` helper sidecar.
//! - Raw 16 kHz mono s16le PCM / level streaming via `tauri::ipc::Channel` for
//!   ElevenLabs Scribe v2 Realtime and the Settings microphone level test.
//! - Resumable, SHA-256-verified local model downloads and storage.
//! - ElevenLabs API key storage in the OS credential store and single-use token
//!   exchange.

pub mod capture;
pub mod elevenlabs;
pub mod engine;
pub mod media;
pub mod models;
pub mod permissions;
pub mod types;

#[cfg(test)]
mod contract_tests;

use crate::voice::capture::{list_input_devices, start_capture, CaptureHandle};
use crate::voice::engine::{
    strength_to_boost_score, EngineSink, LocalDictationRequest, LocalEngineSupervisor,
};
use crate::voice::media::MediaGuard;
use crate::voice::models::ModelManager;
use crate::voice::permissions::{
    current_platform, ensure_microphone_permission, media_control_mode,
    microphone_permission_status, open_microphone_settings,
};
use crate::voice::types::{
    VoiceCaptureChunk, VoiceCaptureMode, VoiceDevicesResponse, VoiceElevenlabsSaveKeyResponse,
    VoiceElevenlabsStatusResponse, VoiceElevenlabsTokenResponse, VoiceLevelEvent,
    VoiceLocalFinishResponse, VoiceLocalProblemEvent, VoiceLocalTextEvent, VoiceMicPermission,
    VoiceModelId, VoiceModelState, VoiceProblem, VoiceProblemCode, VoiceStartResult,
    EVENT_VOICE_LEVEL, EVENT_VOICE_LOCAL_PROBLEM, EVENT_VOICE_LOCAL_TEXT,
    EVENT_VOICE_MODEL_PROGRESS,
};
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, State, WebviewWindow};

const STORAGE_WAIT_TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct CaptureToken(u64);

enum ActiveCaptureKind {
    Local {
        app: AppHandle,
    },
    Raw {
        on_chunk: Channel<VoiceCaptureChunk>,
    },
}

struct ActiveCapture {
    token: CaptureToken,
    session_id: String,
    owner_window: String,
    allow_chunks: Arc<AtomicBool>,
    capture: CaptureHandle,
    media_guard: Option<MediaGuard>,
    kind: ActiveCaptureKind,
}

enum CaptureSlot {
    Starting {
        token: CaptureToken,
        session_id: String,
        owner_window: String,
        allow_chunks: Arc<AtomicBool>,
        kind: ActiveCaptureKind,
    },
    Running(ActiveCapture),
}

impl CaptureSlot {
    fn token(&self) -> CaptureToken {
        match self {
            Self::Starting { token, .. } => *token,
            Self::Running(act) => act.token,
        }
    }

    fn session_id(&self) -> &str {
        match self {
            Self::Starting { session_id, .. } => session_id,
            Self::Running(act) => &act.session_id,
        }
    }

    fn owner_window(&self) -> &str {
        match self {
            Self::Starting { owner_window, .. } => owner_window,
            Self::Running(act) => &act.owner_window,
        }
    }
}

enum StorageInit {
    Pending,
    Ready(Arc<ModelManager>),
    Failed(String),
    ShuttingDown,
}

fn is_token_active(active: &Arc<Mutex<Option<CaptureSlot>>>, token: CaptureToken) -> bool {
    active
        .lock()
        .ok()
        .and_then(|guard| guard.as_ref().map(CaptureSlot::token))
        == Some(token)
}

/// Atomically verify that `token` still owns a `Starting` slot (and that its
/// window is still visible) and enqueue `EngineCmd::Start` under the same
/// `active_capture` lock. Because `start_dictation` only performs a nonblocking
/// `mpsc::Sender::send`, a superseded starter can never enqueue a stale `Start`
/// after a newer owner's `reserve_capture` or after its own release/discard.
/// If enqueue fails (or the owner window hid), the `Starting` reservation for
/// `token` is cleared immediately under the same lock.
fn start_dictation_if_starting(
    active: &Arc<Mutex<Option<CaptureSlot>>>,
    engine: &LocalEngineSupervisor,
    token: CaptureToken,
    is_owner_visible: impl FnOnce() -> bool,
    request: LocalDictationRequest,
    sink: Box<dyn EngineSink>,
) -> Result<(), VoiceProblem> {
    let Ok(mut guard) = active.lock() else {
        return Err(VoiceProblem::new(VoiceProblemCode::CaptureSuperseded));
    };
    let is_starting_owner =
        matches!(guard.as_ref(), Some(CaptureSlot::Starting { token: t, .. }) if *t == token);
    if !is_starting_owner {
        return Err(VoiceProblem::new(VoiceProblemCode::CaptureSuperseded));
    }
    if !is_owner_visible() {
        if let Some(CaptureSlot::Starting { allow_chunks, .. }) = guard.take() {
            allow_chunks.store(false, Ordering::Release);
        }
        return Err(VoiceProblem::new(VoiceProblemCode::CaptureSuperseded));
    }
    match engine.start_dictation(request, sink) {
        Ok(()) => Ok(()),
        Err(problem) => {
            if let Some(CaptureSlot::Starting { allow_chunks, .. }) = guard.take() {
                allow_chunks.store(false, Ordering::Release);
            }
            Err(problem)
        }
    }
}

fn teardown_slot(
    slot: CaptureSlot,
    engine: &LocalEngineSupervisor,
    flush: bool,
    notify_superseded: bool,
) {
    match slot {
        CaptureSlot::Starting {
            session_id,
            allow_chunks,
            kind,
            ..
        } => {
            allow_chunks.store(false, Ordering::Release);
            match kind {
                ActiveCaptureKind::Local { app } => {
                    if !flush {
                        engine.discard_dictation(session_id.clone());
                    }
                    if notify_superseded {
                        let _ = app.emit(
                            EVENT_VOICE_LOCAL_PROBLEM,
                            VoiceLocalProblemEvent {
                                session_id,
                                problem: VoiceProblem::new(VoiceProblemCode::CaptureSuperseded),
                            },
                        );
                    }
                }
                ActiveCaptureKind::Raw { on_chunk } => {
                    if notify_superseded {
                        let _ = on_chunk.send(VoiceCaptureChunk::Problem {
                            problem: VoiceProblem::new(VoiceProblemCode::CaptureSuperseded),
                        });
                    }
                }
            }
        }
        CaptureSlot::Running(mut act) => {
            if flush {
                // Keep `allow_chunks` true while `stop_and_flush()` drains final
                // buffered tail samples synchronously before joining.
                act.capture.stop_and_flush();
                act.allow_chunks.store(false, Ordering::Release);
            } else {
                act.allow_chunks.store(false, Ordering::Release);
                act.capture.stop_discard();
            }
            if let Some(mut media) = act.media_guard.take() {
                media.restore();
            }
            match act.kind {
                ActiveCaptureKind::Local { app } => {
                    if !flush {
                        engine.discard_dictation(act.session_id.clone());
                    }
                    if notify_superseded {
                        let _ = app.emit(
                            EVENT_VOICE_LOCAL_PROBLEM,
                            VoiceLocalProblemEvent {
                                session_id: act.session_id,
                                problem: VoiceProblem::new(VoiceProblemCode::CaptureSuperseded),
                            },
                        );
                    }
                }
                ActiveCaptureKind::Raw { on_chunk } => {
                    if notify_superseded {
                        let _ = on_chunk.send(VoiceCaptureChunk::Problem {
                            problem: VoiceProblem::new(VoiceProblemCode::CaptureSuperseded),
                        });
                    }
                }
            }
        }
    }
}

fn release_capture_for_session_inner(
    active: &Arc<Mutex<Option<CaptureSlot>>>,
    engine: &LocalEngineSupervisor,
    session_id: &str,
    flush: bool,
) {
    let released = active.lock().ok().and_then(|mut guard| {
        if guard
            .as_ref()
            .map(|slot| slot.session_id() == session_id)
            .unwrap_or(false)
        {
            guard.take()
        } else {
            None
        }
    });
    if let Some(slot) = released {
        teardown_slot(slot, engine, flush, false);
    }
}

#[cfg(windows)]
fn is_hwnd_visible(raw_hwnd: isize) -> bool {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::IsWindowVisible;
    // SAFETY: `IsWindowVisible` only reads the Win32 window's WS_VISIBLE flag
    // without sending window messages or requiring the UI thread.
    unsafe { IsWindowVisible(HWND(raw_hwnd as *mut std::ffi::c_void)).as_bool() }
}

/// Release `token`'s capture slot if it is still active, without synchronously
/// joining the capture thread from an audio, error, or supervisor callback.
/// Returns `true` if `token` was still active and released by this call.
fn release_capture_for_token_off_thread(
    active: &Arc<Mutex<Option<CaptureSlot>>>,
    engine: &Arc<LocalEngineSupervisor>,
    token: CaptureToken,
    notify_superseded: bool,
) -> bool {
    let released = active.lock().ok().and_then(|mut guard| {
        if guard.as_ref().map(CaptureSlot::token) == Some(token) {
            guard.take()
        } else {
            None
        }
    });
    let Some(slot) = released else {
        return false;
    };

    let engine = Arc::clone(engine);
    match slot {
        CaptureSlot::Starting {
            session_id,
            allow_chunks,
            kind,
            ..
        } => {
            allow_chunks.store(false, Ordering::Release);
            if notify_superseded {
                match kind {
                    ActiveCaptureKind::Local { app } => {
                        engine.discard_dictation(session_id.clone());
                        let _ = app.emit(
                            EVENT_VOICE_LOCAL_PROBLEM,
                            VoiceLocalProblemEvent {
                                session_id,
                                problem: VoiceProblem::new(VoiceProblemCode::CaptureSuperseded),
                            },
                        );
                    }
                    ActiveCaptureKind::Raw { on_chunk } => {
                        let _ = on_chunk.send(VoiceCaptureChunk::Problem {
                            problem: VoiceProblem::new(VoiceProblemCode::CaptureSuperseded),
                        });
                    }
                }
            }
        }
        CaptureSlot::Running(act) => {
            let ActiveCapture {
                session_id,
                allow_chunks,
                capture,
                mut media_guard,
                kind,
                ..
            } = act;
            allow_chunks.store(false, Ordering::Release);
            // Never synchronously join the capture thread or block audio
            // callbacks; hand off stream teardown, media restoration, and
            // optional supersession notification to the existing capture
            // worker thread (running inline if it already closed `stop_rx`).
            capture.detach_stop_then(move || {
                if let Some(mut media) = media_guard.take() {
                    media.restore();
                }
                if notify_superseded {
                    match kind {
                        ActiveCaptureKind::Local { app } => {
                            engine.discard_dictation(session_id.clone());
                            let _ = app.emit(
                                EVENT_VOICE_LOCAL_PROBLEM,
                                VoiceLocalProblemEvent {
                                    session_id,
                                    problem: VoiceProblem::new(
                                        VoiceProblemCode::CaptureSuperseded,
                                    ),
                                },
                            );
                        }
                        ActiveCaptureKind::Raw { on_chunk } => {
                            let _ = on_chunk.send(VoiceCaptureChunk::Problem {
                                problem: VoiceProblem::new(VoiceProblemCode::CaptureSuperseded),
                            });
                        }
                    }
                }
            });
        }
    }
    true
}

struct TauriEngineSink {
    app: AppHandle,
    active: Arc<Mutex<Option<CaptureSlot>>>,
    engine: Arc<LocalEngineSupervisor>,
    token: CaptureToken,
}

impl EngineSink for TauriEngineSink {
    fn on_text(&self, session_id: &str, text: String) {
        let _ = self.app.emit(
            EVENT_VOICE_LOCAL_TEXT,
            VoiceLocalTextEvent {
                session_id: session_id.to_string(),
                text,
            },
        );
    }

    fn on_problem(&self, session_id: &str, problem: VoiceProblem) {
        let _ = release_capture_for_token_off_thread(&self.active, &self.engine, self.token, false);
        let _ = self.app.emit(
            EVENT_VOICE_LOCAL_PROBLEM,
            VoiceLocalProblemEvent {
                session_id: session_id.to_string(),
                problem,
            },
        );
    }
}

fn wait_for_model_manager(
    storage: &Arc<(Mutex<StorageInit>, Condvar)>,
) -> Result<Arc<ModelManager>, String> {
    let (lock, cvar) = &**storage;
    let mut guard = lock
        .lock()
        .map_err(|_| "Voice service state poisoned".to_string())?;
    let deadline = std::time::Instant::now() + STORAGE_WAIT_TIMEOUT;
    loop {
        match &*guard {
            StorageInit::Ready(manager) => return Ok(Arc::clone(manager)),
            StorageInit::Failed(err) => return Err(err.clone()),
            StorageInit::ShuttingDown => {
                return Err("Voice service is shutting down.".to_string());
            }
            StorageInit::Pending => {
                let remaining = deadline.saturating_duration_since(std::time::Instant::now());
                if remaining.is_zero() {
                    return Err("Voice model storage is still initializing.".to_string());
                }
                let (next_guard, result) = cvar
                    .wait_timeout(guard, remaining)
                    .map_err(|_| "Voice service state poisoned".to_string())?;
                guard = next_guard;
                if result.timed_out() && matches!(&*guard, StorageInit::Pending) {
                    return Err("Voice model storage is still initializing.".to_string());
                }
            }
        }
    }
}

/// Application-wide voice service managed via `tauri::Builder::manage`.
pub struct VoiceService {
    storage: Arc<(Mutex<StorageInit>, Condvar)>,
    engine: Arc<LocalEngineSupervisor>,
    active_capture: Arc<Mutex<Option<CaptureSlot>>>,
    next_capture_token: AtomicU64,
}

impl VoiceService {
    pub fn new() -> Self {
        Self {
            storage: Arc::new((Mutex::new(StorageInit::Pending), Condvar::new())),
            engine: Arc::new(LocalEngineSupervisor::new()),
            active_capture: Arc::new(Mutex::new(None)),
            next_capture_token: AtomicU64::new(1),
        }
    }

    /// Initialize model storage under the resolved managed storage root
    /// (`<storage_root>/voice/models`) and automatically resume any interrupted
    /// `.part` downloads left from a prior crash, network drop, or app exit.
    ///
    /// Startup discovery and registration complete on the unpublished manager
    /// before publishing `StorageInit::Ready` to IPC and shutdown, and worker
    /// threads are launched only after publishing succeeds while not shutting
    /// down.
    pub fn init_storage(&self, app: AppHandle, storage_root: PathBuf) {
        {
            let (lock, _) = &*self.storage;
            if let Ok(guard) = lock.lock() {
                if !matches!(&*guard, StorageInit::Pending) {
                    return;
                }
            }
        }

        let manager = Arc::new(ModelManager::new(&storage_root));
        let prepared = manager.prepare_interrupted_downloads();

        let published = {
            let (lock, cvar) = &*self.storage;
            let ok = if let Ok(mut guard) = lock.lock() {
                if matches!(&*guard, StorageInit::Pending) {
                    *guard = StorageInit::Ready(Arc::clone(&manager));
                    true
                } else {
                    false
                }
            } else {
                false
            };
            if ok {
                cvar.notify_all();
            }
            ok
        };

        if !published {
            manager.pause_all_for_shutdown();
            return;
        }

        manager.launch_prepared_downloads(prepared, move |progress| {
            let _ = app.emit(EVENT_VOICE_MODEL_PROGRESS, progress);
        });
    }

    /// Record a managed-storage initialization failure instead of silently
    /// moving models to an unexpected fallback directory.
    pub fn fail_storage(&self, reason: String) {
        let (lock, cvar) = &*self.storage;
        if let Ok(mut guard) = lock.lock() {
            if matches!(&*guard, StorageInit::Pending) {
                *guard = StorageInit::Failed(reason);
            }
        }
        cvar.notify_all();
    }

    /// Atomically reserve capture ownership BEFORE starting any async/blocking
    /// permission check, media pause, or device open, superseding any existing
    /// starting or running capture across all windows.
    fn reserve_capture(
        &self,
        session_id: String,
        owner_window: String,
        kind: ActiveCaptureKind,
    ) -> (CaptureToken, Arc<AtomicBool>) {
        let token = CaptureToken(self.next_capture_token.fetch_add(1, Ordering::Relaxed));
        let allow_chunks = Arc::new(AtomicBool::new(true));
        let previous = self.active_capture.lock().ok().and_then(|mut guard| {
            guard.replace(CaptureSlot::Starting {
                token,
                session_id,
                owner_window,
                allow_chunks: Arc::clone(&allow_chunks),
                kind,
            })
        });
        if let Some(prev) = previous {
            teardown_slot(prev, &self.engine, false, true);
        }
        (token, allow_chunks)
    }

    /// Transition a `Starting` reservation into `Running` only if `token` still
    /// owns the slot. If cancelled, superseded, or window-closed mid-startup,
    /// immediately tears down the opened stream & media guard and returns false.
    fn commit_capture(
        &self,
        token: CaptureToken,
        capture: CaptureHandle,
        media_guard: Option<MediaGuard>,
    ) -> bool {
        let mut rejected_capture = Some(capture);
        let mut rejected_media = media_guard;

        if let Ok(mut guard) = self.active_capture.lock() {
            if matches!(guard.as_ref(), Some(CaptureSlot::Starting { token: t, .. }) if *t == token)
            {
                if let Some(CaptureSlot::Starting {
                    token,
                    session_id,
                    owner_window,
                    allow_chunks,
                    kind,
                }) = guard.take()
                {
                    *guard = Some(CaptureSlot::Running(ActiveCapture {
                        token,
                        session_id,
                        owner_window,
                        allow_chunks,
                        capture: rejected_capture.take().expect("capture present"),
                        media_guard: rejected_media.take(),
                        kind,
                    }));
                    return true;
                }
            }
        }

        if let Some(cap) = rejected_capture {
            cap.stop_discard();
        }
        if let Some(mut media) = rejected_media {
            media.restore();
        }
        false
    }

    fn abort_reservation(&self, token: CaptureToken) {
        if let Ok(mut guard) = self.active_capture.lock() {
            if guard.as_ref().map(CaptureSlot::token) == Some(token) {
                if let Some(slot) = guard.take() {
                    match slot {
                        CaptureSlot::Starting { allow_chunks, .. } => {
                            allow_chunks.store(false, Ordering::Release);
                        }
                        CaptureSlot::Running(mut act) => {
                            act.allow_chunks.store(false, Ordering::Release);
                            act.capture.stop_discard();
                            if let Some(mut media) = act.media_guard.take() {
                                media.restore();
                            }
                        }
                    }
                }
            }
        }
    }

    /// Stop any active or starting capture across all windows.
    fn release_active_capture(&self, notify_superseded: bool) {
        let previous = self
            .active_capture
            .lock()
            .ok()
            .and_then(|mut guard| guard.take());
        if let Some(prev) = previous {
            teardown_slot(prev, &self.engine, false, notify_superseded);
        }
    }

    /// Stop or cancel any starting/running capture owned by `window_label` when
    /// that window closes or hides, notifying the hidden WebView with
    /// `capture_superseded` so its listening indicator clears cleanly before
    /// the window is reopened.
    pub fn release_capture_for_window(&self, window_label: &str) {
        let released = self.active_capture.lock().ok().and_then(|mut guard| {
            if guard
                .as_ref()
                .map(|slot| slot.owner_window() == window_label)
                .unwrap_or(false)
            {
                guard.take()
            } else {
                None
            }
        });
        if let Some(slot) = released {
            teardown_slot(slot, &self.engine, false, true);
        }
    }

    /// Cleanly stop any active capture, restore OS media, pause in-flight model
    /// downloads (preserving `.part` for next-startup auto-resume), block any
    /// later storage initialization or download registration, and stop the
    /// `clio-voice` helper before app exit.
    pub fn shutdown(&self) {
        self.release_active_capture(false);
        let manager = {
            let (lock, cvar) = &*self.storage;
            let taken = if let Ok(mut guard) = lock.lock() {
                match std::mem::replace(&mut *guard, StorageInit::ShuttingDown) {
                    StorageInit::Ready(manager) => Some(manager),
                    _ => None,
                }
            } else {
                None
            };
            cvar.notify_all();
            taken
        };
        if let Some(manager) = manager {
            manager.pause_all_for_shutdown();
        }
        self.engine.shutdown();
    }
}

struct ReservationGuard<'a> {
    state: &'a VoiceService,
    token: CaptureToken,
    armed: bool,
}

impl<'a> ReservationGuard<'a> {
    fn new(state: &'a VoiceService, token: CaptureToken) -> Self {
        Self {
            state,
            token,
            armed: true,
        }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for ReservationGuard<'_> {
    fn drop(&mut self) {
        if self.armed {
            self.state.abort_reservation(self.token);
        }
    }
}

impl Default for VoiceService {
    fn default() -> Self {
        Self::new()
    }
}

// ---------------------------------------------------------------------------
// Model management commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn voice_models_status(
    state: State<'_, VoiceService>,
) -> Result<Vec<VoiceModelState>, String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || Ok(wait_for_model_manager(&storage)?.status_all()))
        .await
        .map_err(|err| format!("Failed to read voice model status: {err}"))?
}

#[tauri::command]
pub async fn voice_model_download(
    app: AppHandle,
    state: State<'_, VoiceService>,
    model_id: VoiceModelId,
) -> Result<(), String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || {
        let manager = wait_for_model_manager(&storage)?;
        manager.start_download(model_id, move |progress| {
            let _ = app.emit(EVENT_VOICE_MODEL_PROGRESS, progress);
        })?;
        Ok(())
    })
    .await
    .map_err(|err| format!("Failed to start voice model download: {err}"))?
}

#[tauri::command]
pub async fn voice_model_cancel(
    app: AppHandle,
    state: State<'_, VoiceService>,
    model_id: VoiceModelId,
) -> Result<(), String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || {
        let manager = wait_for_model_manager(&storage)?;
        manager.cancel_download(model_id, move |progress| {
            let _ = app.emit(EVENT_VOICE_MODEL_PROGRESS, progress);
        })
    })
    .await
    .map_err(|err| format!("Failed to cancel voice model download: {err}"))?
}

#[tauri::command]
pub async fn voice_model_remove(
    app: AppHandle,
    state: State<'_, VoiceService>,
    model_id: VoiceModelId,
) -> Result<(), String> {
    let storage = Arc::clone(&state.storage);
    tauri::async_runtime::spawn_blocking(move || {
        let manager = wait_for_model_manager(&storage)?;
        manager.remove_model(model_id, |progress| {
            let _ = app.emit(EVENT_VOICE_MODEL_PROGRESS, progress);
        })
    })
    .await
    .map_err(|err| format!("Failed to remove voice model: {err}"))?
}

// ---------------------------------------------------------------------------
// Devices & OS settings commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn voice_list_devices() -> Result<VoiceDevicesResponse, String> {
    tauri::async_runtime::spawn_blocking(|| VoiceDevicesResponse {
        devices: list_input_devices(),
        permission: microphone_permission_status(),
        platform: current_platform(),
        media_control_mode: media_control_mode(),
    })
    .await
    .map_err(|err| format!("Failed to list audio input devices: {err}"))
}

#[tauri::command]
pub fn voice_open_mic_settings() -> Result<(), String> {
    open_microphone_settings()
}

// ---------------------------------------------------------------------------
// Local engine (`clio-voice`) dictation commands
// ---------------------------------------------------------------------------

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn voice_local_start(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, VoiceService>,
    session_id: String,
    model_id: VoiceModelId,
    language: Option<String>,
    hotwords: Vec<String>,
    strength: u8,
    device_id: Option<String>,
    pause_media: bool,
    threads: u32,
    keep_loaded_minutes: u32,
) -> Result<VoiceStartResult, String> {
    #[cfg(windows)]
    let owner_hwnd: Option<isize> = window.hwnd().ok().map(|h| h.0 as isize);
    #[cfg(windows)]
    let started_visible = owner_hwnd.map(is_hwnd_visible).unwrap_or(false);

    // Reserve capture ownership BEFORE the very first `.await` (including
    // `wait_for_model_manager` and `installed_model_dir`) so concurrent
    // Finish/Discard/window-close can cancel this startup immediately and a
    // delayed older start can never displace a newer owner.
    let (token, allow_chunks) = state.reserve_capture(
        session_id.clone(),
        window.label().to_string(),
        ActiveCaptureKind::Local { app: app.clone() },
    );
    let mut reservation = ReservationGuard::new(&state, token);

    let storage = Arc::clone(&state.storage);
    let engine = Arc::clone(&state.engine);
    let active_arc = Arc::clone(&state.active_capture);

    let app_for_sink = app.clone();
    let active_for_sink = Arc::clone(&active_arc);
    let engine_for_sink = Arc::clone(&engine);

    let session_for_chunk = session_id.clone();
    let app_for_level = app.clone();
    let active_for_chunk = Arc::clone(&active_arc);
    let engine_for_chunk = Arc::clone(&engine);
    let allow_for_chunk = Arc::clone(&allow_chunks);

    let session_for_err = session_id.clone();
    let app_for_err = app.clone();
    let active_for_err = Arc::clone(&active_arc);
    let engine_for_err = Arc::clone(&engine);

    let active_for_startup = Arc::clone(&active_arc);
    let engine_for_startup = Arc::clone(&engine);
    let session_for_startup = session_id.clone();
    let device_owned = device_id.clone();

    let capture_res = tauri::async_runtime::spawn_blocking(move || -> Result<Result<_, VoiceProblem>, String> {
        let owner_is_visible = || -> bool {
            #[cfg(windows)]
            if started_visible && owner_hwnd.map(|h| !is_hwnd_visible(h)).unwrap_or(false) {
                return false;
            }
            true
        };
        let still_owned = || -> bool {
            is_token_active(&active_for_startup, token) && owner_is_visible()
        };

        if !still_owned() {
            return Ok(Err(VoiceProblem::new(VoiceProblemCode::CaptureSuperseded)));
        }

        let manager = match wait_for_model_manager(&storage) {
            Ok(manager) => manager,
            Err(err) => {
                if !still_owned() {
                    return Ok(Err(VoiceProblem::new(VoiceProblemCode::CaptureSuperseded)));
                }
                return Err(err);
            }
        };

        if !still_owned() {
            return Ok(Err(VoiceProblem::new(VoiceProblemCode::CaptureSuperseded)));
        }

        let model_dir_result = manager.installed_model_dir(model_id);
        if !still_owned() {
            return Ok(Err(VoiceProblem::new(VoiceProblemCode::CaptureSuperseded)));
        }

        let model_dir = match model_dir_result {
            Ok(Some(dir)) => dir,
            Ok(None) => {
                return Ok(Err(VoiceProblem::with_message(
                    VoiceProblemCode::HelperStopped,
                    "Selected voice model is not installed.",
                )));
            }
            Err(reason) => {
                return Ok(Err(VoiceProblem::with_message(
                    VoiceProblemCode::HelperStopped,
                    reason,
                )));
            }
        };

        if matches!(ensure_microphone_permission(), VoiceMicPermission::Denied) {
            return Ok(Err(VoiceProblem::new(
                VoiceProblemCode::MicPermissionDenied,
            )));
        }

        if !still_owned() {
            return Ok(Err(VoiceProblem::new(VoiceProblemCode::CaptureSuperseded)));
        }

        let request = LocalDictationRequest {
            session_id: session_for_startup.clone(),
            model_id,
            model_dir,
            language,
            hotwords,
            boost_score: strength_to_boost_score(strength),
            threads: threads.clamp(1, 32),
            keep_loaded_minutes,
        };

        // Atomically check `Starting(token)` and enqueue `Start` BEFORE pausing
        // media or opening the microphone stream so a superseded starter can
        // never enqueue a stale `Start` over a newer owner, supervisor startup
        // or channel failures never open capture or disturb OS media, and early
        // audio frames are never dropped.
        let sink = Box::new(TauriEngineSink {
            app: app_for_sink,
            active: active_for_sink,
            engine: engine_for_sink,
            token,
        });
        if let Err(problem) = start_dictation_if_starting(
            &active_for_startup,
            &engine_for_startup,
            token,
            &owner_is_visible,
            request,
            sink,
        ) {
            return Ok(Err(problem));
        }

        let media_guard = if pause_media {
            Some(MediaGuard::pause_or_mute())
        } else {
            None
        };

        if !still_owned() {
            engine_for_startup.discard_dictation(session_for_startup);
            if let Some(mut media) = media_guard {
                media.restore();
            }
            return Ok(Err(VoiceProblem::new(VoiceProblemCode::CaptureSuperseded)));
        }

        match start_capture(
            device_owned.as_deref(),
            move |samples, level| {
                if !allow_for_chunk.load(Ordering::Acquire) {
                    return;
                }
                #[cfg(windows)]
                if started_visible && owner_hwnd.map(|h| !is_hwnd_visible(h)).unwrap_or(false) {
                    release_capture_for_token_off_thread(
                        &active_for_chunk,
                        &engine_for_chunk,
                        token,
                        true,
                    );
                    return;
                }
                if let Err(problem) =
                    engine_for_chunk.push_audio(session_for_chunk.clone(), samples)
                {
                    if allow_for_chunk.swap(false, Ordering::AcqRel) {
                        release_capture_for_token_off_thread(
                            &active_for_chunk,
                            &engine_for_chunk,
                            token,
                            false,
                        );
                        let _ = app_for_level.emit(
                            EVENT_VOICE_LOCAL_PROBLEM,
                            VoiceLocalProblemEvent {
                                session_id: session_for_chunk.clone(),
                                problem,
                            },
                        );
                    }
                    return;
                }
                let _ = app_for_level.emit(
                    EVENT_VOICE_LEVEL,
                    VoiceLevelEvent {
                        session_id: session_for_chunk.clone(),
                        level,
                    },
                );
            },
            move |problem| {
                if release_capture_for_token_off_thread(
                    &active_for_err,
                    &engine_for_err,
                    token,
                    false,
                ) {
                    engine_for_err.discard_dictation(session_for_err.clone());
                    let _ = app_for_err.emit(
                        EVENT_VOICE_LOCAL_PROBLEM,
                        VoiceLocalProblemEvent {
                            session_id: session_for_err.clone(),
                            problem,
                        },
                    );
                }
            },
        ) {
            Ok(started) => {
                if !still_owned() {
                    started.handle.stop_discard();
                    engine_for_startup.discard_dictation(session_for_startup);
                    if let Some(mut media) = media_guard {
                        media.restore();
                    }
                    return Ok(Err(VoiceProblem::new(VoiceProblemCode::CaptureSuperseded)));
                }
                Ok(Ok((started, media_guard)))
            }
            Err(problem) => {
                engine_for_startup.discard_dictation(session_for_startup);
                if let Some(mut media) = media_guard {
                    media.restore();
                }
                Ok(Err(problem))
            }
        }
    })
    .await
    .map_err(|err| format!("Failed to start microphone capture: {err}"))??;

    let (started, media_guard) = match capture_res {
        Ok(pair) => pair,
        Err(problem) => return Ok(VoiceStartResult::err(problem)),
    };

    if !state.commit_capture(token, started.handle, media_guard) {
        state.engine.discard_dictation(session_id);
        return Ok(VoiceStartResult::err(VoiceProblem::new(
            VoiceProblemCode::CaptureSuperseded,
        )));
    }
    reservation.disarm();

    Ok(VoiceStartResult::ok(started.using_default_fallback))
}

#[tauri::command]
pub async fn voice_local_finish(
    state: State<'_, VoiceService>,
    session_id: String,
) -> Result<VoiceLocalFinishResponse, String> {
    let active = Arc::clone(&state.active_capture);
    let engine = Arc::clone(&state.engine);
    let text = tauri::async_runtime::spawn_blocking(move || {
        // Stop capture and synchronously flush any remaining <100 ms tail
        // samples into `engine.push_audio` before sending `Finish`.
        release_capture_for_session_inner(&active, &engine, &session_id, true);
        engine.finish_dictation(session_id)
    })
    .await
    .map_err(|err| format!("Failed to finish local dictation: {err}"))??;
    Ok(VoiceLocalFinishResponse { text })
}

#[tauri::command]
pub async fn voice_local_discard(
    state: State<'_, VoiceService>,
    session_id: String,
) -> Result<(), String> {
    let active = Arc::clone(&state.active_capture);
    let engine = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        release_capture_for_session_inner(&active, &engine, &session_id, false);
        engine.discard_dictation(session_id);
    })
    .await
    .map_err(|err| format!("Failed to discard local dictation: {err}"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// Raw capture (`tauri::ipc::Channel`) for ElevenLabs & Mic Test
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn voice_capture_start(
    window: WebviewWindow,
    state: State<'_, VoiceService>,
    session_id: String,
    device_id: Option<String>,
    pause_media: bool,
    mode: VoiceCaptureMode,
    on_chunk: Channel<VoiceCaptureChunk>,
) -> Result<VoiceStartResult, String> {
    #[cfg(windows)]
    let owner_hwnd: Option<isize> = window.hwnd().ok().map(|h| h.0 as isize);
    #[cfg(windows)]
    let started_visible = owner_hwnd.map(is_hwnd_visible).unwrap_or(false);

    // Reserve capture ownership BEFORE awaiting permission, media pause, or
    // device open so concurrent starts/stops/window closes stay consistent.
    let (token, allow_chunks) = state.reserve_capture(
        session_id.clone(),
        window.label().to_string(),
        ActiveCaptureKind::Raw {
            on_chunk: on_chunk.clone(),
        },
    );
    let mut reservation = ReservationGuard::new(&state, token);

    let channel_for_data = on_chunk.clone();
    let channel_for_err = on_chunk;
    let active_for_startup = Arc::clone(&state.active_capture);
    let allow_for_data = Arc::clone(&allow_chunks);
    let active_for_err = Arc::clone(&state.active_capture);
    let engine_for_err = Arc::clone(&state.engine);
    #[cfg(windows)]
    let active_for_vis = Arc::clone(&state.active_capture);
    #[cfg(windows)]
    let engine_for_vis = Arc::clone(&state.engine);

    let capture_res = tauri::async_runtime::spawn_blocking(move || {
        let still_owned = || -> bool {
            if !is_token_active(&active_for_startup, token) {
                return false;
            }
            #[cfg(windows)]
            if started_visible && owner_hwnd.map(|h| !is_hwnd_visible(h)).unwrap_or(false) {
                return false;
            }
            true
        };

        if !still_owned() {
            return Err(VoiceProblem::new(VoiceProblemCode::CaptureSuperseded));
        }

        if matches!(ensure_microphone_permission(), VoiceMicPermission::Denied) {
            return Err(VoiceProblem::new(VoiceProblemCode::MicPermissionDenied));
        }

        if !still_owned() {
            return Err(VoiceProblem::new(VoiceProblemCode::CaptureSuperseded));
        }

        let media_guard = if pause_media {
            Some(MediaGuard::pause_or_mute())
        } else {
            None
        };

        if !still_owned() {
            if let Some(mut media) = media_guard {
                media.restore();
            }
            return Err(VoiceProblem::new(VoiceProblemCode::CaptureSuperseded));
        }

        match start_capture(
            device_id.as_deref(),
            move |samples, level| {
                if !allow_for_data.load(Ordering::Acquire) {
                    return;
                }
                #[cfg(windows)]
                if started_visible && owner_hwnd.map(|h| !is_hwnd_visible(h)).unwrap_or(false) {
                    release_capture_for_token_off_thread(
                        &active_for_vis,
                        &engine_for_vis,
                        token,
                        true,
                    );
                    return;
                }
                match mode {
                    VoiceCaptureMode::LevelOnly => {
                        let _ = channel_for_data.send(VoiceCaptureChunk::Level { level });
                    }
                    VoiceCaptureMode::Pcm => {
                        let mut bytes = Vec::with_capacity(samples.len() * 2);
                        for s in samples {
                            bytes.extend_from_slice(&s.to_le_bytes());
                        }
                        let pcm16_base64 = BASE64_STANDARD.encode(&bytes);
                        let _ = channel_for_data.send(VoiceCaptureChunk::Audio {
                            pcm16_base64,
                            level,
                        });
                    }
                }
            },
            move |problem| {
                if release_capture_for_token_off_thread(
                    &active_for_err,
                    &engine_for_err,
                    token,
                    false,
                ) {
                    let _ = channel_for_err.send(VoiceCaptureChunk::Problem { problem });
                }
            },
        ) {
            Ok(started) => {
                if !still_owned() {
                    started.handle.stop_discard();
                    if let Some(mut media) = media_guard {
                        media.restore();
                    }
                    return Err(VoiceProblem::new(VoiceProblemCode::CaptureSuperseded));
                }
                Ok((started, media_guard))
            }
            Err(problem) => {
                if let Some(mut media) = media_guard {
                    media.restore();
                }
                Err(problem)
            }
        }
    })
    .await
    .map_err(|err| format!("Failed to start microphone capture: {err}"))?;

    let (started, media_guard) = match capture_res {
        Ok(pair) => pair,
        Err(problem) => return Ok(VoiceStartResult::err(problem)),
    };

    if !state.commit_capture(token, started.handle, media_guard) {
        return Ok(VoiceStartResult::err(VoiceProblem::new(
            VoiceProblemCode::CaptureSuperseded,
        )));
    }
    reservation.disarm();

    Ok(VoiceStartResult::ok(started.using_default_fallback))
}

#[tauri::command]
pub async fn voice_capture_stop(
    state: State<'_, VoiceService>,
    session_id: String,
) -> Result<(), String> {
    let active = Arc::clone(&state.active_capture);
    let engine = Arc::clone(&state.engine);
    tauri::async_runtime::spawn_blocking(move || {
        release_capture_for_session_inner(&active, &engine, &session_id, true);
    })
    .await
    .map_err(|err| format!("Failed to stop microphone capture: {err}"))?;
    Ok(())
}

// ---------------------------------------------------------------------------
// ElevenLabs API key & single-use token commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn voice_elevenlabs_status() -> Result<VoiceElevenlabsStatusResponse, String> {
    tauri::async_runtime::spawn_blocking(|| {
        Ok(VoiceElevenlabsStatusResponse {
            has_key: elevenlabs::has_api_key()?,
        })
    })
    .await
    .map_err(|err| format!("Failed to read ElevenLabs key status: {err}"))?
}

#[tauri::command]
pub async fn voice_elevenlabs_save_key(
    api_key: String,
) -> Result<VoiceElevenlabsSaveKeyResponse, String> {
    tauri::async_runtime::spawn_blocking(move || elevenlabs::save_api_key(&api_key))
        .await
        .map_err(|err| format!("Failed to save ElevenLabs key: {err}"))?
}

#[tauri::command]
pub async fn voice_elevenlabs_remove_key() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(elevenlabs::remove_api_key)
        .await
        .map_err(|err| format!("Failed to remove ElevenLabs key: {err}"))?
}

#[tauri::command]
pub async fn voice_elevenlabs_token() -> Result<VoiceElevenlabsTokenResponse, String> {
    tauri::async_runtime::spawn_blocking(elevenlabs::request_single_use_token)
        .await
        .map_err(|err| format!("Failed to request ElevenLabs token: {err}"))?
}
