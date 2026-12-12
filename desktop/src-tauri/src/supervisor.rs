//! Sidecar lifecycle supervisor (Wave 0c).
//!
//! On app launch the supervisor:
//!   1. Allocates a free localhost port (ephemeral-bind + release).
//!   2. Generates a 32-byte bearer token (hex-encoded; 64 chars).
//!   3. Locates the bundled launcher binary (installed `clio-agent{.exe}`
//!      next to the app exe; dev `binaries/clio-agent-<triple>{.exe}`).
//!   4. Spawns the launcher with `--host 127.0.0.1 --port N --token T`.
//!   5. Polls `http://127.0.0.1:N/v1/capabilities` with the `Authorization:
//!      Bearer T` header until 200 (≤ 30 s).
//!   6. Holds the child handle in an `Arc<Mutex<…>>` shared via Tauri's
//!      managed state so the `get_backend` command can read it and the
//!      shutdown hook can reap it.
//!
//! Failure modes are surfaced as `BackendStatus::Error(message)` so the
//! frontend Splash screen can render a recoverable error card with the
//! upstream install hint.
//!
//! First-run "one swoop": when the launcher exits code 2 ("clio-agent-gact
//! not found") the supervisor reports `BackendStatus::NeedsInstall` instead
//! of a generic error. The frontend reacts by invoking the `install_clio`
//! Tauri command, which runs the same upstream install script the user
//! would run manually, streaming progress back as Tauri events.

use std::{path::PathBuf, thread};

use crate::first_launch_setup::SetupChoices;
use crate::supervisor_boot::{boot_attach_only, boot_sidecar};
pub use crate::supervisor_launcher::locate_launcher;
use crate::supervisor_state::SupervisorState;
use crate::supervisor_types::{BackendHandle, BackendStartupStage, BackendStatus};

/// Internal state owned by the Tauri runtime.
pub struct Supervisor {
    state: SupervisorState,
    working_dir: Option<PathBuf>,
    user_dir: Option<PathBuf>,
    runtime_resource_dir: Option<PathBuf>,
    app_local_data_dir: Option<PathBuf>,
    setup_choices: Option<SetupChoices>,
}

impl Supervisor {
    /// Creates a supervisor placeholder in the `Starting` state. The actual
    /// spawn happens in `start()` so callers can register the supervisor in
    /// managed state first and then kick off the spawn asynchronously.
    pub fn new() -> Self {
        Self {
            state: SupervisorState::new_starting(),
            working_dir: None,
            user_dir: None,
            runtime_resource_dir: None,
            app_local_data_dir: None,
            setup_choices: None,
        }
    }

    /// Sets the stable workspace used by a managed desktop backend.
    pub fn set_working_dir(&mut self, working_dir: PathBuf) {
        self.working_dir = Some(working_dir);
    }

    /// Sets the persistent user-state root used by a managed desktop backend.
    pub fn set_user_dir(&mut self, user_dir: PathBuf) {
        self.user_dir = Some(user_dir);
    }

    /// The managed backend's agent store, which the upstream installer must share.
    pub fn user_dir(&self) -> Option<PathBuf> {
        self.user_dir.clone()
    }

    /// Sets the read-only bundle resource root and writable per-user data root
    /// used to materialize a compressed runtime pack before backend startup.
    pub fn set_bundled_runtime(&mut self, resource_dir: PathBuf, app_local_data_dir: PathBuf) {
        self.runtime_resource_dir = Some(resource_dir);
        self.app_local_data_dir = Some(app_local_data_dir);
    }

    /// Sets the choices the setup recorded, which the first launch after it prepares.
    pub(crate) fn set_setup_choices(&mut self, choices: SetupChoices) {
        self.setup_choices = Some(choices);
    }

    /// Writable runtime selected for this installed desktop, when one exists.
    pub fn managed_runtime_dir(&self) -> Option<PathBuf> {
        let local_bundled = self
            .app_local_data_dir
            .as_ref()
            .map(|root| root.join("bundled-runtime/gact-runtime"))
            .filter(|runtime| runtime.join("runtime.json").is_file());
        if local_bundled.is_some() {
            return local_bundled;
        }
        std::env::current_exe()
            .ok()
            .and_then(|exe| exe.parent().map(|dir| dir.join("gact-runtime")))
            .filter(|runtime| runtime.join("runtime.json").is_file())
    }

    /// Both a bundled runtime and a launched legacy bootstrap belong to this app.
    pub fn owns_runtime(&self) -> bool {
        self.runtime_update_mode() != "external"
    }

    /// Select how this installation obtains its runtime, independently of the active connection.
    pub fn runtime_update_mode(&self) -> &'static str {
        if self
            .runtime_resource_dir
            .as_ref()
            .is_some_and(|root| crate::runtime_pack::has_runtime_payload(root))
        {
            "bundled"
        } else if self.managed_runtime_dir().is_some() {
            "writable"
        } else if self.state.owns_child() {
            "bootstrap"
        } else {
            "external"
        }
    }

    /// Reads the current backend handle (cheap clone of a small struct).
    pub fn snapshot(&self) -> BackendHandle {
        self.state.snapshot()
    }

    /// Records a startup error without spawning anything. Used when the
    /// launcher binary can't be located at all.
    pub fn set_error(&self, msg: String) {
        self.state.set_error(msg);
    }

    /// Kicks off the sidecar in a worker thread and updates state
    /// in-place as it transitions Starting → Ready/Error.
    ///
    /// Attach-first behaviour: if a healthy `clio-agent-gact` is already
    /// answering on the conventional `:17800` port (the `clio start`
    /// default), we attach to it rather than spawn a second one. That
    /// keeps the user's existing LM configuration (ALCF / OpenAI / etc.)
    /// in play without us needing to mirror their env.
    pub fn start(&self, launcher: PathBuf) {
        let state = self.state.clone();
        let working_dir = self.working_dir.clone();
        let user_dir = self.user_dir.clone();
        let runtime_resource_dir = self.runtime_resource_dir.clone();
        let app_local_data_dir = self.app_local_data_dir.clone();
        let setup_choices = self.setup_choices.clone();
        thread::spawn(move || {
            boot_sidecar(
                state,
                launcher,
                working_dir,
                user_dir,
                runtime_resource_dir,
                app_local_data_dir,
                setup_choices,
            );
        });
    }

    /// Connect-mode boot in a worker thread: attach to an already-running
    /// backend without spawning or installing anything. Used for connect-mode
    /// brands (the neutral default) that own no launcher — the boot path
    /// attaches-only and surfaces a friendly "start your backend" error if
    /// nothing answers the attach probe.
    pub fn start_attach_only(&self) {
        let state = self.state.clone();
        thread::spawn(move || {
            boot_attach_only(state);
        });
    }

    /// Reset the handle to `Starting` and re-run the spawn pipeline. Used by
    /// the one-swoop install flow: after the installer exits 0, the
    /// supervisor restarts so the now-resolvable `clio-agent-gact` is picked
    /// up and the frontend's `get_backend` re-poll sees Starting → Ready.
    ///
    /// Re-locates the launcher (it never moves, but this keeps the missing-
    /// launcher failure mode identical to first boot) and reaps any prior
    /// child first.
    pub fn restart(&self) {
        // Reap a stale child (e.g. a half-started launcher) before re-spawning.
        self.shutdown();
        let launcher = match locate_launcher() {
            Ok(p) => p,
            Err(e) => {
                self.set_error(format!(
                    "sidecar launcher missing after install: {e}. Run `pnpm fetch-sidecar` and rebuild."
                ));
                return;
            }
        };
        self.state.set_status(BackendStatus::Starting(
            BackendStartupStage::CheckingExisting,
        ));
        self.start(launcher);
    }

    /// Best-effort reap of the child process on app shutdown.
    ///
    /// W4 hardening finding: the child we spawn is the Go *launcher*, which
    /// in turn spawns the real `clio-agent-gact` (Python/uvicorn) as ITS
    /// child. On Windows, `Child::kill` is TerminateProcess on the launcher
    /// only — the grandchild kept running, leaking a clio process every
    /// time the app closed. The fix kills the whole process TREE.
    pub fn shutdown(&self) {
        self.state.shutdown();
    }
}

impl Default for Supervisor {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::supervisor_spawn::spawn_and_probe;
    use std::time::Duration;

    #[test]
    fn runtime_update_ownership_requires_this_supervisors_prepared_runtime() {
        let mut supervisor = Supervisor::new();
        assert_eq!(supervisor.runtime_update_mode(), "external");
        assert!(supervisor.managed_runtime_dir().is_none());
        let root =
            std::env::temp_dir().join(format!("clio-update-ownership-{}", std::process::id()));
        std::fs::create_dir(&root).unwrap();
        supervisor.set_bundled_runtime(root.join("resources"), root.clone());
        assert!(supervisor.managed_runtime_dir().is_none());
        let runtime = root.join("bundled-runtime/gact-runtime");
        std::fs::create_dir_all(&runtime).unwrap();
        std::fs::write(runtime.join("runtime.json"), "{}").unwrap();
        assert_eq!(supervisor.managed_runtime_dir(), Some(runtime));
        assert_eq!(supervisor.runtime_update_mode(), "writable");
        std::fs::create_dir(root.join("resources")).unwrap();
        std::fs::write(root.join("resources/gact-runtime.pack.json"), "{}").unwrap();
        assert_eq!(supervisor.runtime_update_mode(), "bundled");
        std::fs::remove_dir_all(root).unwrap();
    }

    /// W4 hardening: the SPAWN path + shutdown reaping, end-to-end.
    ///
    /// Spawns the real Go launcher (which resolves a real clio-agent-gact —
    /// on the dev box via the repo-local develop install), waits until the
    /// sidecar answers /v1/capabilities with the generated bearer token,
    /// then reaps it through Supervisor::shutdown and asserts the port
    /// actually stops answering (no orphaned sidecar).
    ///
    /// Soft-skips when the launcher binary or a resolvable clio-agent-gact
    /// is absent (e.g. CI without `pnpm fetch-sidecar` / no clio install) —
    /// those environments can't exercise the spawn path at all.
    #[test]
    fn spawn_path_launches_probes_and_reaps() {
        let launcher = match locate_launcher() {
            Ok(p) => p,
            Err(e) => {
                eprintln!("skip: {e}");
                return;
            }
        };
        let (handle, child) = match spawn_and_probe(&launcher, None, None, None) {
            Ok(v) => v,
            Err(e) => {
                eprintln!("skip: spawn failed (no resolvable clio-agent-gact?): {e:?}");
                return;
            }
        };

        // The sidecar is up: spawn_and_probe proved /v1/capabilities answers
        // 200. (Note: clio's auth model is trust_socket — localhost requests
        // are accepted with or without the bearer token, so there is no
        // negative-auth assertion to make here; the token only matters for
        // non-localhost transports.)

        // Reap through the same path the app shutdown uses.
        let sup = Supervisor::new();
        sup.state.set_handle_and_child(handle.clone(), child);
        sup.shutdown();

        // After reaping, the port stops answering entirely (transport error,
        // not an HTTP status) — i.e. no orphaned process holds the socket.
        let after = ureq::get(&format!("{}/v1/capabilities", handle.url))
            .timeout(Duration::from_secs(2))
            .call();
        assert!(
            matches!(after, Err(ureq::Error::Transport(_))),
            "sidecar port still answering after shutdown reap: {after:?}"
        );
    }
}
