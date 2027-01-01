//! Builds the launcher command used by the spawn stage.
//!
//! Constructs the `--host/--port` invocation, its access key in the environment, with piped
//! stdout/stderr so the spawn path can tee boot output into the log.

use std::{
    ffi::OsString,
    path::Path,
    process::{Command, Stdio},
};

use crate::sidecar_setup::BUNDLED_RUNTIME_ENV;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

pub(crate) const LAUNCHER_HOST: &str = "127.0.0.1";
const ARC_FILE_CAPACITY_ENV: &str = "CLIO_ARC_CTE_FILE_CAPACITY";
const DESKTOP_MANAGED_ENV: &str = "CLIO_DESKTOP_MANAGED";
const DESKTOP_PARENT_PID_ENV: &str = "CLIO_DESKTOP_PARENT_PID";
/// Must match `envDesktopVersion` in `desktop/sidecar-launcher/agent_version.go`.
pub(crate) const DESKTOP_VERSION_ENV: &str = "GACT_DESKTOP_VERSION";
// clio-core currently materializes the Windows file-tier backing file at the
// 1 GiB desktop arena size. Advertising a larger capacity makes the next boot's
// safety preflight reject that retained file as undersized, so a successful
// first run silently degrades to LocalFS after restart. Keep the managed
// desktop's declared capacity aligned with the file clio-core actually creates.
const DESKTOP_ARC_FILE_CAPACITY: &str = "1GB";

fn desktop_arc_file_capacity(configured: Option<OsString>) -> OsString {
    configured.unwrap_or_else(|| OsString::from(DESKTOP_ARC_FILE_CAPACITY))
}

pub(crate) fn launcher_spawn_command(
    launcher: &Path,
    port: u16,
    token: &str,
    working_dir: Option<&Path>,
    user_dir: Option<&Path>,
    bundled_runtime: Option<&Path>,
) -> Command {
    let mut command = Command::new(launcher);
    crate::host_env::for_host(&mut command)
        .arg("--host")
        .arg(LAUNCHER_HOST)
        .arg("--port")
        .arg(port.to_string())
        // In the environment, not in the arguments: other programs of this account, the
        // agent's own commands among them, may list a process's arguments.
        .env("CLIO_AUTH_TOKEN", token)
        .stdin(Stdio::null())
        // Capture the launcher's (and its clio child's) output so a boot
        // failure leaves a re-openable transcript. Reader threads in the
        // spawn path tee each line into the persisted boot log.
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(dir) = working_dir {
        command.current_dir(dir);
    }
    if let Some(dir) = user_dir {
        if let Some(key) = crate::sidecar_setup::agent_home_env(dir) {
            command.env(key, dir);
        }
    }
    // Desktop discovery and the child must share one host registry, even when
    // this managed instance has its own config/data home.
    if let Some(state) = crate::clio_core_registry::runtime_state_dir() {
        command.env("CLIO_RUNTIME_STATE_DIR", state);
    }
    if let Some(dir) = working_dir {
        let legacy = dir.join(".clio/agent/sessions.json");
        if legacy.is_file() && std::env::var_os("CLIO_SESSIONS_PATH").is_none() {
            command.env("CLIO_SESSIONS_PATH", legacy);
        }
    }
    if let Some(dir) = bundled_runtime {
        command.env(BUNDLED_RUNTIME_ENV, dir);
    }
    // The server/operator default is intentionally large (50GB), but applying it
    // unchanged to a consumer desktop makes first provider setup fail whenever
    // that much free space is unavailable. Keep an explicit operator override;
    // otherwise reserve a bounded desktop-sized tier that still leaves room for
    // the installer and normal user data.
    command.env(
        ARC_FILE_CAPACITY_ENV,
        desktop_arc_file_capacity(std::env::var_os(ARC_FILE_CAPACITY_ENV)),
    );
    // Enables the bearer-authenticated graceful-shutdown route. Generic and
    // independently started GACT servers never expose that lifecycle control.
    command.env(DESKTOP_MANAGED_ENV, "1");
    // The Windows launcher holds an identity-pinned handle to this exact
    // desktop process. If the desktop is terminated before Tauri can run its
    // graceful shutdown callback, the launcher exits and its KILL_ON_JOB_CLOSE
    // Job Object reaps the backend tree instead of orphaning it.
    command.env(DESKTOP_PARENT_PID_ENV, std::process::id().to_string());
    // The launcher skips a clio-agent-gact on PATH that is older than this
    // desktop, so a stale `uv tool`/pip install never wins over the managed one.
    if let Some(version) = crate::package_version::app_version() {
        command.env(DESKTOP_VERSION_ENV, version);
    }
    // The server gets its port from --port. Its config env var must not reach it:
    // clio-core reads the same generic `CLIO_PORT` name as its own RPC port (#739 B7).
    if let Some(port_env) = &crate::brand_backend::brand_backend().port_config.env {
        command.env_remove(port_env);
    }
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    command
}
