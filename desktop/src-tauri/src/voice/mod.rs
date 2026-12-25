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
    current_platform, media_control_mode, microphone_permission_status, open_microphone_settings,
};
use crate::voice::types::{
    VoiceCaptureChunk, VoiceCaptureMode, VoiceDevicesResponse, VoiceElevenlabsSaveKeyResponse,
    VoiceElevenlabsStatusResponse, VoiceElevenlabsTokenResponse, VoiceLevelEvent,
    VoiceLocalFinishResponse, VoiceLocalProblemEvent, VoiceLocalTextEvent, VoiceModelId,
    VoiceModelState, VoiceProblem, VoiceProblemCode, VoiceStartResult, EVENT_VOICE_LEVEL,
    EVENT_VOICE_LOCAL_PROBLEM, EVENT_VOICE_LOCAL_TEXT, EVENT_VOICE_MODEL_PROGRESS,
};
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, State};

enum ActiveCaptureKind {
    Local {
        app: AppHandle,
    },
    Raw {
        on_chunk: Channel<VoiceCaptureChunk>,
    },
}

struct ActiveCapture {
    session_id: String,
    capture: CaptureHandle,
    media_guard: Option<MediaGuard>,
    kind: ActiveCaptureKind,
}

struct TauriEngineSink {
    app: AppHandle,
    active: Arc<Mutex<Option<ActiveCapture>>>,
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
        // Stop capture and restore media if this session is still active.
        let mut released: Option<ActiveCapture> = None;
        if let Ok(mut guard) = self.active.lock() {
            if guard
                .as_ref()
                .map(|a| a.session_id == session_id)
                .unwrap_or(false)
            {
                released = guard.take();
            }
        }
        if let Some(mut act) = released {
            act.capture.stop();
            if let Some(mut media) = act.media_guard.take() {
                media.restore();
            }
        }

        let _ = self.app.emit(
            EVENT_VOICE_LOCAL_PROBLEM,
            VoiceLocalProblemEvent {
                session_id: session_id.to_string(),
                problem,
            },
        );
    }
}

/// Application-wide voice service managed via `tauri::Builder::manage`.
pub struct VoiceService {
    models: Mutex<Option<Arc<ModelManager>>>,
    engine: Arc<LocalEngineSupervisor>,
    active_capture: Arc<Mutex<Option<ActiveCapture>>>,
}

impl VoiceService {
    pub fn new() -> Self {
        Self {
            models: Mutex::new(None),
            engine: Arc::new(LocalEngineSupervisor::new()),
            active_capture: Arc::new(Mutex::new(None)),
        }
    }

    /// Initialize model storage under `app_data_dir/voice/models`.
    pub fn init_storage(&self, app_data_dir: PathBuf) {
        let manager = Arc::new(ModelManager::new(&app_data_dir));
        if let Ok(mut guard) = self.models.lock() {
            *guard = Some(manager);
        }
    }

    fn model_manager(&self) -> Result<Arc<ModelManager>, String> {
        self.models
            .lock()
            .map_err(|_| "Voice service state poisoned".to_string())?
            .clone()
            .ok_or_else(|| "Voice model storage has not been initialized.".to_string())
    }

    /// Stop any active capture across all windows. When `notify_superseded` is
    /// true, notifies the displaced session with `capture_superseded` so its UI
    /// exits listening cleanly without showing an error banner.
    fn release_active_capture(&self, notify_superseded: bool) {
        let previous = self
            .active_capture
            .lock()
            .ok()
            .and_then(|mut guard| guard.take());
        let Some(mut prev) = previous else {
            return;
        };

        prev.capture.stop();
        if let Some(mut media) = prev.media_guard.take() {
            media.restore();
        }

        match prev.kind {
            ActiveCaptureKind::Local { app } => {
                self.engine.discard_dictation(prev.session_id.clone());
                if notify_superseded {
                    let _ = app.emit(
                        EVENT_VOICE_LOCAL_PROBLEM,
                        VoiceLocalProblemEvent {
                            session_id: prev.session_id,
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

    /// Release any active capture matching `session_id`, stopping the microphone
    /// and restoring OS media state.
    fn release_capture_for_session(&self, session_id: &str) {
        let released = self.active_capture.lock().ok().and_then(|mut guard| {
            if guard
                .as_ref()
                .map(|a| a.session_id == session_id)
                .unwrap_or(false)
            {
                guard.take()
            } else {
                None
            }
        });
        if let Some(mut act) = released {
            act.capture.stop();
            if let Some(mut media) = act.media_guard.take() {
                media.restore();
            }
        }
    }

    /// Cleanly stop any active capture, restore OS media, cancel in-flight model
    /// downloads, and terminate the `clio-voice` helper before app exit.
    pub fn shutdown(&self) {
        self.release_active_capture(false);
        if let Ok(manager) = self.model_manager() {
            manager.cancel_all();
        }
        self.engine.shutdown();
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
pub fn voice_models_status(state: State<'_, VoiceService>) -> Result<Vec<VoiceModelState>, String> {
    Ok(state.model_manager()?.status_all())
}

#[tauri::command]
pub fn voice_model_download(
    app: AppHandle,
    state: State<'_, VoiceService>,
    model_id: VoiceModelId,
) -> Result<(), String> {
    let manager = state.model_manager()?;
    manager.start_download(model_id, move |progress| {
        let _ = app.emit(EVENT_VOICE_MODEL_PROGRESS, progress);
    });
    Ok(())
}

#[tauri::command]
pub fn voice_model_cancel(
    state: State<'_, VoiceService>,
    model_id: VoiceModelId,
) -> Result<(), String> {
    state.model_manager()?.cancel_download(model_id);
    Ok(())
}

#[tauri::command]
pub fn voice_model_remove(
    app: AppHandle,
    state: State<'_, VoiceService>,
    model_id: VoiceModelId,
) -> Result<(), String> {
    let manager = state.model_manager()?;
    manager.remove_model(model_id, |progress| {
        let _ = app.emit(EVENT_VOICE_MODEL_PROGRESS, progress);
    })?;
    Ok(())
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
    let manager = state.model_manager()?;
    let Some(model_dir) = manager.installed_model_dir(model_id) else {
        return Ok(VoiceStartResult::err(VoiceProblem::with_message(
            VoiceProblemCode::HelperStopped,
            "Selected voice model is not installed.",
        )));
    };

    // One capture across all windows: cleanly supersede any active session.
    state.release_active_capture(true);

    let engine = Arc::clone(&state.engine);
    let active_arc = Arc::clone(&state.active_capture);

    let session_for_chunk = session_id.clone();
    let app_for_level = app.clone();
    let engine_for_chunk = Arc::clone(&engine);

    let session_for_err = session_id.clone();
    let app_for_err = app.clone();
    let active_for_err = Arc::clone(&active_arc);
    let engine_for_err = Arc::clone(&engine);

    let device_owned = device_id.clone();
    let capture_res = tauri::async_runtime::spawn_blocking(move || {
        let media_guard = if pause_media {
            Some(MediaGuard::pause_or_mute())
        } else {
            None
        };
        match start_capture(
            device_owned.as_deref(),
            move |samples, level| {
                let _ = app_for_level.emit(
                    EVENT_VOICE_LEVEL,
                    VoiceLevelEvent {
                        session_id: session_for_chunk.clone(),
                        level,
                    },
                );
                engine_for_chunk.push_audio(session_for_chunk.clone(), samples);
            },
            move |problem| {
                let released = active_for_err.lock().ok().and_then(|mut guard| {
                    if guard
                        .as_ref()
                        .map(|a| a.session_id == session_for_err)
                        .unwrap_or(false)
                    {
                        guard.take()
                    } else {
                        None
                    }
                });
                if let Some(mut act) = released {
                    if let Some(mut media) = act.media_guard.take() {
                        media.restore();
                    }
                }
                engine_for_err.discard_dictation(session_for_err.clone());
                let _ = app_for_err.emit(
                    EVENT_VOICE_LOCAL_PROBLEM,
                    VoiceLocalProblemEvent {
                        session_id: session_for_err.clone(),
                        problem,
                    },
                );
            },
        ) {
            Ok(started) => Ok((started, media_guard)),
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

    if let Ok(mut guard) = state.active_capture.lock() {
        *guard = Some(ActiveCapture {
            session_id: session_id.clone(),
            capture: started.handle,
            media_guard,
            kind: ActiveCaptureKind::Local { app: app.clone() },
        });
    }

    let request = LocalDictationRequest {
        session_id,
        model_id,
        model_dir,
        language,
        hotwords,
        boost_score: strength_to_boost_score(strength),
        threads: threads.clamp(1, 32),
        keep_loaded_minutes,
    };

    let sink = Box::new(TauriEngineSink {
        app,
        active: active_arc,
    });
    engine.start_dictation(request, sink);

    Ok(VoiceStartResult::ok(started.using_default_fallback))
}

#[tauri::command]
pub async fn voice_local_finish(
    state: State<'_, VoiceService>,
    session_id: String,
) -> Result<VoiceLocalFinishResponse, String> {
    state.release_capture_for_session(&session_id);
    let engine = Arc::clone(&state.engine);
    let text = tauri::async_runtime::spawn_blocking(move || engine.finish_dictation(session_id))
        .await
        .map_err(|err| format!("Failed to finish local dictation: {err}"))?;
    Ok(VoiceLocalFinishResponse { text })
}

#[tauri::command]
pub fn voice_local_discard(
    state: State<'_, VoiceService>,
    session_id: String,
) -> Result<(), String> {
    state.release_capture_for_session(&session_id);
    state.engine.discard_dictation(session_id);
    Ok(())
}

// ---------------------------------------------------------------------------
// Raw capture (`tauri::ipc::Channel`) for ElevenLabs & Mic Test
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn voice_capture_start(
    state: State<'_, VoiceService>,
    session_id: String,
    device_id: Option<String>,
    pause_media: bool,
    mode: VoiceCaptureMode,
    on_chunk: Channel<VoiceCaptureChunk>,
) -> Result<VoiceStartResult, String> {
    // One capture across all windows: cleanly supersede any active session.
    state.release_active_capture(true);

    let channel_for_data = on_chunk.clone();
    let channel_for_err = on_chunk.clone();
    let active_for_err = Arc::clone(&state.active_capture);
    let session_for_err = session_id.clone();

    let capture_res = tauri::async_runtime::spawn_blocking(move || {
        let media_guard = if pause_media {
            Some(MediaGuard::pause_or_mute())
        } else {
            None
        };
        match start_capture(
            device_id.as_deref(),
            move |samples, level| match mode {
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
            },
            move |problem| {
                let released = active_for_err.lock().ok().and_then(|mut guard| {
                    if guard
                        .as_ref()
                        .map(|a| a.session_id == session_for_err)
                        .unwrap_or(false)
                    {
                        guard.take()
                    } else {
                        None
                    }
                });
                if let Some(mut act) = released {
                    if let Some(mut media) = act.media_guard.take() {
                        media.restore();
                    }
                }
                let _ = channel_for_err.send(VoiceCaptureChunk::Problem { problem });
            },
        ) {
            Ok(started) => Ok((started, media_guard)),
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

    if let Ok(mut guard) = state.active_capture.lock() {
        *guard = Some(ActiveCapture {
            session_id,
            capture: started.handle,
            media_guard,
            kind: ActiveCaptureKind::Raw { on_chunk },
        });
    }

    Ok(VoiceStartResult::ok(started.using_default_fallback))
}

#[tauri::command]
pub fn voice_capture_stop(
    state: State<'_, VoiceService>,
    session_id: String,
) -> Result<(), String> {
    state.release_capture_for_session(&session_id);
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
