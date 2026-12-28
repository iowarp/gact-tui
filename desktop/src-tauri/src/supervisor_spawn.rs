//! Spawn: the "spawn" stage of the sidecar lifecycle.
//!
//! Allocates a free port + bearer token, launches the sidecar via the
//! launcher (teeing output to the boot log), then calls the probe; maps
//! the launcher's exit-2 to `NeedsInstall` for the first-run flow.

use std::{
    io::{BufRead, BufReader},
    path::Path,
    thread,
};

#[cfg(unix)]
use std::io;

use crate::net_util::pick_free_port;
use crate::supervisor_boot_log::boot_log_line;
use crate::supervisor_probe::{probe_capabilities, ProbeError};
use crate::supervisor_spawn_command::{launcher_spawn_command, LAUNCHER_HOST};
use crate::supervisor_state::SupervisorState;

/// Launcher exit code meaning "clio-agent-gact could not be resolved".
/// Must stay in lockstep with `exitNotFound` in
/// `desktop/sidecar-launcher/main.go`.
pub(crate) const LAUNCHER_EXIT_NOT_FOUND: i32 = 2;

/// Reasons `spawn_and_probe` can fail. `NeedsInstall` is carved out from the
/// generic error so the supervisor can route the launcher's exit-2
/// ("clio-agent-gact not found") to the first-run auto-install flow instead
/// of the manual error card.
#[derive(Debug)]
pub(crate) enum SpawnError {
    /// Shutdown or a newer boot cancelled this spawn before readiness.
    Cancelled,
    /// The launcher exited with [`LAUNCHER_EXIT_NOT_FOUND`]: no clio install.
    NeedsInstall,
    /// Any other failure (port allocation, spawn failure, startup stall, ...).
    Other(String),
}

impl From<String> for SpawnError {
    fn from(s: String) -> Self {
        SpawnError::Other(s)
    }
}

pub(crate) fn spawn_and_probe(
    state: &SupervisorState,
    generation: u64,
    launcher: &Path,
    working_dir: Option<&Path>,
    user_dir: Option<&Path>,
    bundled_runtime: Option<&Path>,
) -> Result<(), SpawnError> {
    if state.is_boot_cancelled(generation) {
        return Err(SpawnError::Cancelled);
    }

    let port = pick_free_port().map_err(|e| format!("port allocation failed: {e}"))?;
    let token = generate_token();
    let url = format!("http://{LAUNCHER_HOST}:{port}");

    if state.is_boot_cancelled(generation) {
        return Err(SpawnError::Cancelled);
    }

    boot_log_line(&format!(
        "spawning launcher {launcher:?} on {LAUNCHER_HOST}:{port}"
    ));
    let mut command = launcher_spawn_command(
        launcher,
        port,
        &token,
        working_dir,
        user_dir,
        bundled_runtime,
    );

    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;

        unsafe {
            command.pre_exec(|| {
                if libc::setpgid(0, 0) == 0 {
                    Ok(())
                } else {
                    Err(io::Error::last_os_error())
                }
            });
        }
    }

    let mut child = command
        .spawn()
        .map_err(|e| format!("spawn launcher {launcher:?}: {e}"))?;

    // Tee child stdout/stderr to the boot log on background threads so a
    // full pipe buffer can't deadlock the probe below.
    if let Some(out) = child.stdout.take() {
        thread::spawn(move || tee_to_boot_log(BufReader::new(out)));
    }
    if let Some(err) = child.stderr.take() {
        thread::spawn(move || tee_to_boot_log(BufReader::new(err)));
    }

    if !state.register_starting_child(generation, url.clone(), token.clone(), child) {
        return Err(SpawnError::Cancelled);
    }

    match probe_capabilities(&url, &token, state, generation) {
        Ok(()) => {
            if state.promote_starting_child(generation) {
                boot_log_line("sidecar answered /v1/capabilities — backend ready");
                Ok(())
            } else {
                Err(SpawnError::Cancelled)
            }
        }
        Err(ProbeError::Cancelled) => Err(SpawnError::Cancelled),
        Err(ProbeError::Exited(status)) if status.code() == Some(LAUNCHER_EXIT_NOT_FOUND) => {
            boot_log_line("launcher exited 2 (backend not found) — routing to first-run install");
            Err(SpawnError::NeedsInstall)
        }
        Err(ProbeError::Exited(status)) => {
            let message = format!(
                "launcher exited early (code {:?}) before the backend answered /v1/capabilities",
                status.code()
            );
            boot_log_line(&message);
            Err(SpawnError::Other(message))
        }
        Err(ProbeError::Failed(probe_err)) => {
            boot_log_line(&format!("probe gave up: {probe_err}"));
            boot_log_line(
                "launcher is still running but its startup transcript stalled; terminating",
            );
            state.abort_starting_child(generation);
            Err(SpawnError::Other(probe_err))
        }
    }
}

fn generate_token() -> String {
    let mut buf = [0u8; 32];
    rand::fill(&mut buf);
    hex::encode(buf)
}

/// Read a child stream line-by-line and append each to the persisted boot
/// log. Used for the launcher's stdout/stderr during the spawn path (no
/// frontend events — that stream is the install flow's job).
fn tee_to_boot_log<B: BufRead>(reader: B) {
    for line in reader.lines() {
        let Ok(line) = line else { break };
        boot_log_line(&line);
    }
}
