//! Boot orchestrator: the top of the sidecar lifecycle.
//!
//! Managed brands drive attach→spawn→probe in order — try to attach to an
//! existing local server, else spawn+probe our own — and route a launcher
//! exit-2 to the first-run install flow. Connect-mode brands (the neutral
//! default) attach-only: they own no launcher, so a missing backend is a
//! "start your backend" message, not a failure. The outcome is recorded in
//! state either way.

use std::path::PathBuf;

use crate::brand_backend::connect_mode_error;
use crate::clio_core_registry;
use crate::execution_install::PackageLaunch;
use crate::first_launch_setup::{self, SetupChoices};
use crate::runtime_pack::{has_bundled_runtime, prepare_bundled_runtime, runtime_pack_provenance};
use crate::supervisor_attach::try_attach_existing;
use crate::supervisor_boot_log::{boot_log_line, reset_boot_log};
use crate::supervisor_spawn::{spawn_and_probe, SpawnError};
use crate::supervisor_state::SupervisorState;
use crate::supervisor_types::{BackendStartupStage, BackendStatus};

#[allow(clippy::too_many_arguments)]
pub(crate) fn boot_sidecar(
    state: SupervisorState,
    generation: u64,
    launcher: PathBuf,
    working_dir: Option<PathBuf>,
    user_dir: Option<PathBuf>,
    runtime_resource_dir: Option<PathBuf>,
    app_local_data_dir: Option<PathBuf>,
    setup_choices: Option<SetupChoices>,
) {
    if state.is_boot_cancelled(generation) {
        return;
    }

    // Fresh transcript for this boot attempt so a later failure's
    // "Open logs" shows only the relevant run.
    reset_boot_log("boot");
    let started = std::time::Instant::now();

    // 1. Attach to an existing local server if reachable.
    if !state.set_status_for_boot(
        generation,
        BackendStatus::Starting(BackendStartupStage::CheckingExisting),
    ) {
        return;
    }
    let owns_bundle = runtime_resource_dir
        .as_ref()
        .zip(app_local_data_dir.as_ref())
        .is_some_and(|(resources, data)| has_bundled_runtime(resources, data));
    if let Some(handle) = (!owns_bundle).then(try_attach_existing).flatten() {
        boot_log_line("attached to an existing backend on the conventional port");
        if let BackendStatus::AuthUnavailable(reason) = &handle.status {
            boot_log_line(&format!(
                "cannot authenticate to the attached backend: {reason}"
            ));
        }
        let _ = state.set_attached_handle_for_boot(generation, handle);
        return;
    }

    if state.is_boot_cancelled(generation) {
        boot_log_line("boot cancelled after existing backend check");
        return;
    }

    boot_log_line(&format!(
        "Startup checkpoint: existing backend check {:.3}s",
        started.elapsed().as_secs_f64()
    ));

    // 2. We're about to spawn our OWN backend: clean up a crashed-desktop
    // orphan first, so its connect-or-spawn attaches to a FRESH clio-core
    // daemon (current config) instead of a stale one nothing is using. A
    // daemon with live clients (another CLI, a dev server) is left alone.
    stop_orphaned_daemon_before_own_boot();

    if state.is_boot_cancelled(generation) {
        boot_log_line("boot cancelled before bundled runtime preparation");
        return;
    }

    // 3. Otherwise prepare the bundled runtime. Windows bundles carry one
    // compressed archive instead of tens of thousands of NSIS file entries.
    let bundled_runtime = match (
        runtime_resource_dir.as_deref(),
        app_local_data_dir.as_deref(),
    ) {
        (Some(resource_dir), Some(app_data_dir)) => {
            if !state.set_status_for_boot(
                generation,
                BackendStatus::Starting(BackendStartupStage::InstallingRuntime),
            ) {
                return;
            }
            if let Some(line) = runtime_pack_provenance(resource_dir) {
                boot_log_line(&line);
            }
            let report = |line: &str| {
                boot_log_line(line);
                state.set_progress_for_boot(generation, line);
            };
            match prepare_bundled_runtime(resource_dir, app_data_dir, &report) {
                Ok(runtime) => runtime,
                Err(error) => {
                    let message = format!("prepare bundled runtime: {error}");
                    boot_log_line(&message);
                    let _ = state.set_status_for_boot(generation, BackendStatus::Error(message));
                    return;
                }
            }
        }
        _ => None,
    };

    if state.is_boot_cancelled(generation) {
        boot_log_line("boot cancelled after bundled runtime preparation");
        return;
    }

    boot_log_line(&format!(
        "Startup checkpoint: bundled runtime ready {:.3}s",
        started.elapsed().as_secs_f64()
    ));

    // 4. Spawn our own.
    // Installer packages are downloaded into managed storage. DMG/AppImage/deb installs
    // have no per-user install step, so the first launch installs them here, alongside
    // the agent (which reports them as preparing); later launches verify them (B4).
    let mut check_after_start = None;
    if let (Some(runtime), Some(workspace), Some(user)) = (
        bundled_runtime.as_deref(),
        working_dir.as_deref(),
        user_dir.as_deref(),
    ) {
        // The setup opened this window at once; the runtime preparation it used to
        // wait for runs here, once per setup, while the person can already type.
        let choices = setup_choices.unwrap_or_default();
        let pending = app_local_data_dir
            .as_deref()
            .filter(|_| crate::execution_install::setup_step_wanted(&choices.provider_ids))
            .and_then(|storage| {
                first_launch_setup::pending_reason(storage, runtime, &choices)
                    .map(|reason| (storage, reason))
            });
        if let Some((storage, reason)) = pending {
            boot_log_line(&format!(
                "Preparing the runtime for this setup reason={reason}"
            ));
            state.set_progress_for_boot(
                generation,
                "Preparing the managed packages for this setup...",
            );
            if let Err(error) = crate::execution_install::prepare_packages_after_setup(
                runtime,
                workspace,
                user,
                &choices.provider_ids,
            ) {
                let message = format!("prepare CLIO after setup: {error}");
                boot_log_line(&message);
                let _ = state.set_status_for_boot(generation, BackendStatus::Error(message));
                return;
            }
            if let Err(error) = first_launch_setup::record(storage, runtime, &choices) {
                boot_log_line(&format!("reason=setup_marker_not_recorded: {error}"));
            }
            boot_log_line(&format!(
                "Startup checkpoint: setup preparation done {:.3}s",
                started.elapsed().as_secs_f64()
            ));
        } else {
            match crate::execution_install::prepare_packages(runtime, workspace, user) {
                Ok(PackageLaunch::CheckAfterStart) => {
                    check_after_start = Some((
                        runtime.to_path_buf(),
                        workspace.to_path_buf(),
                        user.to_path_buf(),
                    ));
                }
                Ok(PackageLaunch::Checked | PackageLaunch::CheckingAlongside) => {}
                Err(error) => {
                    boot_log_line(&error);
                    let _ = state.set_status_for_boot(generation, BackendStatus::Error(error));
                    return;
                }
            }
        }
    }

    if state.is_boot_cancelled(generation) {
        boot_log_line("boot cancelled before spawning sidecar");
        return;
    }

    boot_log_line(&format!(
        "Startup checkpoint: managed package step done {:.3}s",
        started.elapsed().as_secs_f64()
    ));
    if !state.set_status_for_boot(
        generation,
        BackendStatus::Starting(BackendStartupStage::StartingService),
    ) {
        return;
    }
    if let Some(dir) = working_dir.as_deref() {
        boot_log_line(&format!("managed backend workspace={dir:?}"));
    }
    if let Some(dir) = user_dir.as_deref() {
        boot_log_line(&format!("managed backend user_dir={dir:?}"));
    }
    let outcome = spawn_and_probe(
        &state,
        generation,
        &launcher,
        working_dir.as_deref(),
        user_dir.as_deref(),
        bundled_runtime.as_deref(),
    );
    match outcome {
        Ok(()) => {
            boot_log_line(&format!(
                "Startup checkpoint: backend ready {:.3}s",
                started.elapsed().as_secs_f64()
            ));
            if let Some((runtime, workspace, user)) = check_after_start {
                if !state.is_boot_cancelled(generation) {
                    crate::execution_install::check_packages_in_background(
                        runtime, workspace, user,
                    );
                }
            }
        }
        Err(SpawnError::Cancelled) => {
            boot_log_line("boot cancelled during startup (shutdown or restart requested)");
        }
        // The launcher exited 2 (sidecar not found): this is a fresh install,
        // not a broken one. Surface NeedsInstall so the frontend auto-runs the
        // install (one swoop) instead of the manual error card.
        Err(SpawnError::NeedsInstall) => {
            boot_log_line("launcher reported the sidecar is not installed (exit 2)");
            let _ = state.set_status_for_boot(generation, BackendStatus::NeedsInstall);
        }
        Err(SpawnError::Other(e)) => {
            boot_log_line(&format!("boot failed: {e}"));
            let _ = state.set_status_for_boot(generation, BackendStatus::Error(e));
        }
    }
}

/// Best-effort startup orphan cleanup (issue #D1): if the machine's shared
/// clio-core daemon is running with ZERO live clients — a crash left it
/// Check the shared `clio-core` daemon registry before spawning our own managed
/// backend without blocking launch on a ~7 s clean-stop + kill handshake.
///
/// Dead client entries and dead daemon pidfiles are pruned immediately (<1 ms).
/// If a live daemon is already running for this home — even with zero live
/// clients after a crash or hard kill — leave it running so the backend's
/// `connect_or_spawn` adopts it directly (and replaces it only if unhealthy or
/// config-mismatched).
fn stop_orphaned_daemon_before_own_boot() {
    let Some(state_dir) = clio_core_registry::runtime_state_dir() else {
        return;
    };
    let live = clio_core_registry::prune_and_list_live_clients(&state_dir);
    let Some(daemon) = clio_core_registry::read_daemon_pidfile(&state_dir) else {
        return;
    };
    if !clio_core_registry::pid_is_alive(daemon.pid, daemon.created_at) {
        clio_core_registry::remove_daemon_pidfile(&state_dir);
        return;
    }
    if !live.is_empty() {
        boot_log_line(&format!(
            "clio-core daemon already running with live client pid(s) {live:?}; attaching normally"
        ));
    } else {
        boot_log_line(&format!(
            "clio-core daemon (pid {}, zero live clients) already running; adopting on boot",
            daemon.pid
        ));
    }
}

/// Connect-mode boot: attach to an already-running backend, never spawn or
/// install. Used for brands whose `backend.mode == "connect"` (the neutral
/// default) where the launcher is intentionally absent — a missing backend is
/// NORMAL, so we surface a friendly "start your backend" error instead of
/// `NeedsInstall`.
pub(crate) fn boot_attach_only(state: SupervisorState, generation: u64) {
    if state.is_boot_cancelled(generation) {
        return;
    }
    reset_boot_log("attach");
    if let Some(handle) = try_attach_existing() {
        boot_log_line("attached to an existing backend on the conventional port");
        if let BackendStatus::AuthUnavailable(reason) = &handle.status {
            boot_log_line(&format!(
                "cannot authenticate to the attached backend: {reason}"
            ));
        }
        let _ = state.set_attached_handle_for_boot(generation, handle);
        return;
    }
    if state.is_boot_cancelled(generation) {
        return;
    }
    let msg = connect_mode_error();
    boot_log_line(&msg);
    let _ = state.set_status_for_boot(generation, BackendStatus::Error(msg));
}
