//! Tauri command handlers exposed to the SolidJS frontend over IPC.
//!
//! Thin glue between the WebView and the native subsystems: backend
//! status/install/repair (supervisor), SSH tunnels, and boot-log reveal.

use crate::blocking_command::off_main;
use crate::document_path::is_document_working_copy_path;
use std::path::PathBuf;
use std::sync::Mutex;

use crate::supervisor::Supervisor;
use crate::supervisor_boot_log;
use crate::supervisor_boot_log_open;
use crate::supervisor_installer;
use crate::supervisor_state::lock_recover;
use crate::supervisor_types::BackendHandle;
use tauri::Manager;

/// Frontend mounts on app load and polls this until `status.kind == "ready"`.
#[tauri::command]
pub fn get_backend(state: tauri::State<'_, Mutex<Supervisor>>) -> BackendHandle {
    lock_recover(&state).snapshot()
}

/// Whether this Desktop owns the bundled or legacy runtime it can update.
#[tauri::command]
pub fn has_managed_runtime(state: tauri::State<'_, Mutex<Supervisor>>) -> bool {
    lock_recover(&state).owns_runtime()
}

/// Determine which parts of one CLIO release the signed app installer supplies.
#[tauri::command]
pub fn managed_runtime_update_mode(state: tauri::State<'_, Mutex<Supervisor>>) -> String {
    lock_recover(&state).runtime_update_mode().to_string()
}

/// Retry a failed managed-backend boot without restarting the desktop shell.
///
/// A killed or stalled child leaves the supervisor in a typed Error state.
/// Merely polling that state can never recover it, so explicit user actions
/// such as "Use local CLIO" call this command before resuming readiness polls.
#[tauri::command]
pub async fn retry_backend(app: tauri::AppHandle) -> Result<(), String> {
    // A restart first stops the old child, which can wait out its graceful
    // shutdown; never on the main thread.
    off_main(move || {
        if let Some(state) = app.try_state::<Mutex<Supervisor>>() {
            lock_recover(&state).restart();
        }
        Ok(())
    })
    .await
}

/// First-run "one swoop" install. When `get_backend` reports
/// `{kind: "needs_install"}` the frontend Splash invokes this command,
/// which runs the upstream clio-agent installer and streams progress back
/// as Tauri events.
#[tauri::command]
pub fn install_clio(app: tauri::AppHandle) -> Result<(), String> {
    run_installer(app, false)
}

/// Repair / reinstall the clio-agent runtime. Distinct from `install_clio`
/// and from the splash "Retry": this re-runs the upstream installer with a
/// force flag (`CLIO_FORCE=1`).
#[tauri::command]
pub fn repair_clio(app: tauri::AppHandle) -> Result<(), String> {
    run_installer(app, true)
}

/// Update the exact CLIO runtime owned by this desktop installation.
/// Bundled installs are upgraded in place; legacy/lightweight installs use
/// the upstream bootstrap installer. The caller chooses whether this update
/// restarts immediately (CLIO-only) or lets a following desktop update perform
/// the single combined restart.
#[tauri::command]
pub async fn update_clio(
    app: tauri::AppHandle,
    target_version: Option<String>,
    restart_app: Option<bool>,
) -> Result<(), String> {
    // Stopping the managed runtime waits for it to exit; never on the main thread.
    off_main(move || {
        if let Some(reason) = crate::source_agent::install_refusal() {
            return Err(reason);
        }
        let target = target_version
            .as_deref()
            .filter(|value| !value.trim().is_empty())
            .ok_or("Select an exact CLIO release before updating.")?;
        crate::package_version::python_package_version(target)?;
        let lease = crate::update_lease::UpdateLease::acquire()?;
        let mode = app
            .try_state::<Mutex<Supervisor>>()
            .map(|state| lock_recover(&state).runtime_update_mode())
            .unwrap_or("external");
        if mode == "external" {
            return Err(
                "This CLIO service is not owned by Desktop; use its installation's update action."
                    .into(),
            );
        }
        if mode == "bundled" {
            return Err(
                "Use the signed app installer to update or repair this bundled runtime.".into(),
            );
        }
        update_clio_blocking(app, target_version, restart_app, lease);
        Ok(())
    })
    .await
}

fn update_clio_blocking(
    app: tauri::AppHandle,
    target_version: Option<String>,
    restart_app: Option<bool>,
    lease: crate::update_lease::UpdateLease,
) {
    let target = target_version.filter(|v| !v.trim().is_empty());
    let runtime = app
        .try_state::<Mutex<Supervisor>>()
        .and_then(|state| lock_recover(&state).managed_runtime_dir());
    let agent_home = app
        .try_state::<Mutex<Supervisor>>()
        .and_then(|state| lock_recover(&state).user_dir());
    if let Some(state) = app.try_state::<Mutex<Supervisor>>() {
        lock_recover(&state).shutdown();
    }
    std::thread::spawn(move || {
        let _lease = lease;
        let after_update = {
            let app = app.clone();
            move || {
                if restart_app.unwrap_or(true) {
                    // Let the verified-success event reach the webview before
                    // replacing the process.  This keeps the agent-only path
                    // observable instead of making a healthy restart look like
                    // a dropped update request.
                    std::thread::spawn(move || {
                        std::thread::sleep(std::time::Duration::from_millis(250));
                        crate::restart_keeping_relays(app);
                    });
                }
            }
        };
        match (runtime, target.as_deref()) {
            (Some(runtime), Some(version)) => {
                supervisor_installer::update_bundled_clio(app, &runtime, version, after_update)
            }
            _ => supervisor_installer::install_clio_versioned(
                app,
                true,
                target,
                agent_home,
                after_update,
            ),
        }
    });
}

fn run_installer(app: tauri::AppHandle, force: bool) -> Result<(), String> {
    if let Some(reason) = crate::source_agent::install_refusal() {
        return Err(reason);
    }
    let lease = crate::update_lease::UpdateLease::acquire()?;
    let agent_home = app
        .try_state::<Mutex<Supervisor>>()
        .and_then(|state| lock_recover(&state).user_dir());
    std::thread::spawn(move || {
        let _lease = lease;
        let restart_app = app.clone();
        supervisor_installer::install_clio(app, force, agent_home, move || {
            if let Some(state) = restart_app.try_state::<Mutex<Supervisor>>() {
                lock_recover(&state).restart();
            }
        });
    });
    Ok(())
}

/// Reveal the persisted boot log in the OS file manager so the user can
/// open it in their default viewer.
#[tauri::command]
pub fn open_logs() -> Result<String, String> {
    supervisor_boot_log_open::open_boot_log().map(|p| p.display().to_string())
}

/// Return the persisted boot-log transcript text for inline display + copy in
/// the boot-failure card. Distinct from `open_logs`, which reveals the file in
/// the OS file manager; this hands the WebView the text so the user can read
/// and copy it without leaving the app.
#[tauri::command]
pub fn read_logs() -> Result<String, String> {
    supervisor_boot_log::read_boot_log()
}

/// Open a confined working copy with a handler currently associated with its type.
#[tauri::command]
pub async fn open_document_path(path: String, application: String) -> Result<String, String> {
    off_main(move || open_document_path_blocking(path, application)).await
}

fn open_document_path_blocking(path: String, application: String) -> Result<String, String> {
    let requested = PathBuf::from(path);
    let canonical = requested
        .canonicalize()
        .map_err(|error| format!("document path is unavailable: {error}"))?;
    if !canonical.is_file() {
        return Err("document path is not a file".to_string());
    }
    if !is_document_working_copy_path(&canonical) {
        return Err("document path is outside a CLIO working copy".to_string());
    }
    crate::document_apps::open_in(&application, &canonical)?;
    Ok(canonical.display().to_string())
}
