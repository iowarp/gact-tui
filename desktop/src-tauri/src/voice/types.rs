//! Shared Tauri IPC types and event names for Desktop voice dictation.
//!
//! Aligned 1:1 with `web/src/tauri/voice.ts`:
//! - Top-level command arguments use Tauri v2's default camelCase mapping.
//! - Returned structs, event payloads, and enum tags use `snake_case`.

use serde::{Deserialize, Serialize};

pub const EVENT_VOICE_MODEL_PROGRESS: &str = "clio:voice-model-progress";
pub const EVENT_VOICE_LOCAL_TEXT: &str = "clio:voice-local-text";
pub const EVENT_VOICE_LEVEL: &str = "clio:voice-level";
pub const EVENT_VOICE_LOCAL_PROBLEM: &str = "clio:voice-local-problem";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VoiceModelId {
    En,
    Ml,
}

impl VoiceModelId {
    pub const ALL: [Self; 2] = [Self::En, Self::Ml];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::En => "en",
            Self::Ml => "ml",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VoiceModelPhase {
    NotInstalled,
    Downloading,
    Checking,
    Unpacking,
    Ready,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VoiceModelErrorCode {
    NetworkInterrupted,
    ChecksumMismatch,
    InsufficientSpace,
    UnpackFailed,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VoiceModelState {
    pub id: VoiceModelId,
    pub phase: VoiceModelPhase,
    pub bytes_downloaded: u64,
    pub total_bytes: u64,
    pub bytes_per_second: Option<u64>,
    pub error_code: Option<VoiceModelErrorCode>,
    pub required_bytes: Option<u64>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VoiceDeviceInfo {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VoiceMicPermission {
    Granted,
    Denied,
    Undetermined,
    Unsupported,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VoicePlatform {
    Windows,
    Macos,
    Linux,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VoiceMediaControlMode {
    Pause,
    Mute,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceDevicesResponse {
    pub devices: Vec<VoiceDeviceInfo>,
    pub permission: VoiceMicPermission,
    pub platform: VoicePlatform,
    pub media_control_mode: VoiceMediaControlMode,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VoiceProblemCode {
    MicPermissionDenied,
    NoMicrophone,
    DownloadInterrupted,
    InsufficientSpace,
    HelperStopped,
    ElevenlabsKeyRejected,
    ElevenlabsQuotaExceeded,
    ElevenlabsUnreachable,
    NothingHeard,
    CaptureFailed,
    CaptureSuperseded,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct VoiceProblem {
    pub code: VoiceProblemCode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub required_bytes: Option<u64>,
}

impl VoiceProblem {
    pub fn new(code: VoiceProblemCode) -> Self {
        Self {
            code,
            message: None,
            required_bytes: None,
        }
    }

    pub fn with_message(code: VoiceProblemCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: Some(message.into()),
            required_bytes: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum VoiceStartResult {
    Ok {
        ok: bool,
        using_default_fallback: bool,
    },
    Err {
        ok: bool,
        problem: VoiceProblem,
    },
}

impl VoiceStartResult {
    pub fn ok(using_default_fallback: bool) -> Self {
        Self::Ok {
            ok: true,
            using_default_fallback,
        }
    }

    pub fn err(problem: VoiceProblem) -> Self {
        Self::Err { ok: false, problem }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceLocalFinishResponse {
    pub text: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum VoiceCaptureMode {
    Pcm,
    LevelOnly,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum VoiceCaptureChunk {
    Audio { pcm16_base64: String, level: f32 },
    Level { level: f32 },
    Problem { problem: VoiceProblem },
}

impl std::fmt::Debug for VoiceCaptureChunk {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Audio {
                pcm16_base64,
                level,
            } => f
                .debug_struct("Audio")
                .field("pcm16_base64_len", &pcm16_base64.len())
                .field("level", level)
                .finish(),
            Self::Level { level } => f.debug_struct("Level").field("level", level).finish(),
            Self::Problem { problem } => {
                f.debug_struct("Problem").field("problem", problem).finish()
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceLocalTextEvent {
    pub session_id: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceLevelEvent {
    pub session_id: String,
    pub level: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceLocalProblemEvent {
    pub session_id: String,
    pub problem: VoiceProblem,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VoiceElevenlabsStatusResponse {
    pub has_key: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ElevenlabsSaveKeyErrorCode {
    KeyRejected,
    QuotaExceeded,
    Unreachable,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum VoiceElevenlabsSaveKeyResponse {
    Ok {
        ok: bool,
    },
    Err {
        ok: bool,
        code: ElevenlabsSaveKeyErrorCode,
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<String>,
    },
}

impl VoiceElevenlabsSaveKeyResponse {
    pub fn ok() -> Self {
        Self::Ok { ok: true }
    }

    pub fn err(code: ElevenlabsSaveKeyErrorCode, message: Option<String>) -> Self {
        Self::Err {
            ok: false,
            code,
            message,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ElevenlabsTokenErrorCode {
    NoKey,
    KeyRejected,
    QuotaExceeded,
    Unreachable,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum VoiceElevenlabsTokenResponse {
    Ok {
        ok: bool,
        token: String,
    },
    Err {
        ok: bool,
        code: ElevenlabsTokenErrorCode,
        #[serde(skip_serializing_if = "Option::is_none")]
        message: Option<String>,
    },
}

impl std::fmt::Debug for VoiceElevenlabsTokenResponse {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Ok { ok, .. } => f
                .debug_struct("Ok")
                .field("ok", ok)
                .field("token", &"[redacted]")
                .finish(),
            Self::Err { ok, code, message } => f
                .debug_struct("Err")
                .field("ok", ok)
                .field("code", code)
                .field("message", message)
                .finish(),
        }
    }
}

impl VoiceElevenlabsTokenResponse {
    pub fn ok(token: String) -> Self {
        Self::Ok { ok: true, token }
    }

    pub fn err(code: ElevenlabsTokenErrorCode, message: Option<String>) -> Self {
        Self::Err {
            ok: false,
            code,
            message,
        }
    }
}
