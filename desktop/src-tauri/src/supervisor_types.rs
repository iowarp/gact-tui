use serde::{Deserialize, Serialize};

/// Snapshot of the sidecar handle returned to the frontend.
///
/// This is the shape consumed by `<SplashScreen />` and (after transition)
/// by `<ChatScreen />` so they can mount a `Client` from `@clio/core`.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BackendHandle {
    pub url: String,
    pub bearer_token: String,
    pub status: BackendStatus,
    /// The runtime preparation's latest progress line while the status is
    /// `starting: installing_runtime` (source, then files and MB read).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub progress: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BackendStartupStage {
    CheckingExisting,
    InstallingRuntime,
    StartingService,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case", tag = "kind", content = "detail")]
pub enum BackendStatus {
    Starting(BackendStartupStage),
    Ready,
    /// The bundled launcher resolved no `clio-agent-gact` (it exited with
    /// [`crate::supervisor_spawn::LAUNCHER_EXIT_NOT_FOUND`]). The frontend reacts by auto-running
    /// `install_clio` — a one-swoop first-run install — rather than showing
    /// the manual copy-paste error card. Serializes as `{"kind":"needs_install"}`.
    NeedsInstall,
    Error(String),
    /// A server already running on the attach port answered, but this desktop
    /// can't obtain the bearer token it enforces (clio-agent#1478). The detail
    /// is the plain-language reason. Serializes as
    /// `{"kind":"auth_unavailable","detail":"..."}`.
    AuthUnavailable(String),
}
