//! GACT Desktop Tauri shell.
//!
//! On launch we boot the bundled sidecar (clio-agent-gact via the Go
//! launcher under `binaries/`) and expose its URL + bearer token to
//! the frontend via the `get_backend` Tauri command.
//!
//! Wave 3: also owns SSH tunnel lifecycles + OS notifications + tray.

mod agent_port;
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
mod app_language;
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
mod app_location;
mod blocking_command;
mod brand_backend;
mod clio_core_daemon;
mod clio_core_registry;
mod commands;
mod credential_cache;
mod credential_chunks;
mod credentials;
mod document_apps;
mod document_path;
mod downloads;
mod execution_install;
mod file_reveal;
#[cfg(any(windows, test))]
mod folder_access;
mod first_launch_setup;
mod gact_http;
mod gact_http_response;
mod host_env;
mod install_log;
#[cfg(not(windows))]
mod install_prepare;
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
mod login_path;
#[cfg_attr(not(windows), allow(dead_code))]
mod installer_dir_swap;
mod installer_options;
#[cfg_attr(not(windows), allow(dead_code))]
mod installer_runtime_stop;
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
mod menu;
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
mod menu_spec;
mod native_copy;
mod net_util;
mod notifications;
mod package_stamp;
mod package_version;
#[cfg(windows)]
mod process_access;
mod quit_lifecycle;
mod quit_preferences;
mod relay_lifecycle;
mod remote_lifecycle;
#[cfg_attr(not(windows), allow(dead_code))]
mod runtime_install_report;
mod runtime_pack;
#[cfg(windows)]
mod runtime_unpack;
mod sidecar_setup;
mod sse_bridge;
mod sse_message;
mod sse_parse;
mod sse_registry;
mod sse_stream;
mod ssh_ephemeral_key;
mod ssh_profile_blocks;
mod ssh_profile_resolve;
mod ssh_profiles;
mod ssh_transport;
mod ssh_transport_command;
mod ssh_transport_forward;
mod ssh_transport_socks;
mod ssh_transport_output;
mod ssh_transport_steps;
mod startup_window;
mod storage_oauth;
mod supervisor;
mod supervisor_attach;
mod supervisor_attach_owner;
mod supervisor_attach_token;
mod supervisor_client_lease;
mod supervisor_boot;
mod supervisor_boot_log;
mod supervisor_install_command;
mod supervisor_install_events;
mod supervisor_installer;
mod supervisor_launcher;
mod supervisor_probe;
mod supervisor_shutdown;
mod supervisor_spawn;
mod supervisor_spawn_command;
mod supervisor_state;
mod supervisor_types;
mod supervisor_update_verify;
mod terminal_pty;
mod terminal_reader;
mod terminal_shell;
#[cfg(target_os = "macos")]
mod text_substitution;
mod tray;
mod update_channel;
mod update_lease;
mod view_containment;
mod view_media;
mod voice;
mod workspace_terminal;

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use supervisor::Supervisor;
use tauri::{Emitter, Manager};

const DESKTOP_RESUMED_EVENT: &str = "clio:desktop-resumed";

/// Windows and Linux: emitted to the main window when a native close request
/// (Alt+F4, the OS close box) arrives, so the frontend can
/// open the same "Keep CLIO running?" prompt the title-bar close button and
/// hamburger Quit use. Native close never auto-quits or auto-hides on its
/// own anymore — the prompt decides. Carries a sequence number (see
/// [`CLOSE_PROMPT_SEQ`]) so a fast repeat (e.g. Alt+F4 pressed twice) can be
/// correlated correctly instead of racing a single global ack flag.
#[cfg(not(target_os = "macos"))]
const CLOSE_REQUESTED_EVENT: &str = "clio:close-requested";

/// Emitted right before the native 500ms fallback hides the window because
/// the frontend never acknowledged a close-request prompt in time, so the
/// frontend can clear its own prompt-open state rather than leaving a
/// confirmation dialog rendered over a now-hidden window.
#[cfg(not(target_os = "macos"))]
const CLOSE_FALLBACK_HIDDEN_EVENT: &str = "clio:close-fallback-hidden";

/// Payload for the close-request and (macOS) quit-request events.
#[derive(Clone, serde::Serialize)]
struct CloseRequestedPayload {
    seq: u64,
}

/// macOS only: emitted to the main window when Cmd-Q or the app/tray menu's
/// Quit is chosen, so the frontend can quit straight away, or first confirm
/// when a conversation is still running. Correlated by sequence like the
/// Windows/Linux close request; an unanswered request quits after
/// [`CLOSE_PROMPT_ACK_TIMEOUT`], so Quit never depends on a live WebView.
#[cfg(target_os = "macos")]
const QUIT_REQUESTED_EVENT: &str = "clio:quit-requested";

#[cfg(target_os = "macos")]
static QUIT_PROMPT_SEQ: AtomicU64 = AtomicU64::new(0);

#[cfg(target_os = "macos")]
static QUIT_PROMPT_ACKED_SEQ: AtomicU64 = AtomicU64::new(0);

/// How long `CloseRequested` waits for the frontend to ack the prompt (via
/// the `close_prompt_shown` command) before assuming no listener is mounted
/// — an unloaded or crashed WebView — and falling back to hiding the window
/// outright. Keeps Alt+F4 / the OS close box safe even when the web layer
/// never answers.
const CLOSE_PROMPT_ACK_TIMEOUT: Duration = Duration::from_millis(500);

/// Monotonic sequence for [`CLOSE_REQUESTED_EVENT`] emissions. Each native
/// close request gets the next number; the frontend echoes it back via
/// `close_prompt_shown(seq)` so a late ack for an OLDER request (e.g. two
/// Alt+F4 presses within the 500ms fallback window) can never be mistaken
/// for an ack of the CURRENT one, and vice versa.
#[cfg(not(target_os = "macos"))]
static CLOSE_PROMPT_SEQ: AtomicU64 = AtomicU64::new(0);

/// The highest close-request sequence number the frontend has acknowledged
/// so far. Monotonic: `close_prompt_shown` only ever advances it (via
/// `fetch_max`), so an out-of-order or duplicate ack of an older seq can
/// never regress an already-acked newer one.
static CLOSE_PROMPT_ACKED_SEQ: AtomicU64 = AtomicU64::new(0);

/// Atomically claims the single quit attempt for this process and cancels any
/// pending startup-window reveal so cold quits cannot re-show the window or
/// launch backend boot after teardown begins.
fn claim_quit() -> bool {
    if quit_lifecycle::claim_quit() {
        startup_window::cancel_pending_reveal();
        true
    } else {
        false
    }
}

/// The app's configuration and assets, generated once at build time.
pub(crate) fn app_context() -> tauri::Context {
    tauri::generate_context!()
}

#[cfg(not(windows))]
pub use install_prepare::prepare_runtime_command;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    startup_window::record_launch_start();
    // Before anything here knows the server's key, and before the web view starts.
    #[cfg(windows)]
    if let Err(error) = process_access::close_own_processes() {
        eprintln!("[clio] the app's own memory stays open to the agent's commands: {error}");
    }
    // Before any thread starts: children inherit the adopted PATH.
    #[cfg(target_os = "macos")]
    login_path::adopt_login_shell_path();
    // Before the first web view: WebKit reads its text substitution defaults once.
    #[cfg(target_os = "macos")]
    text_substitution::register_text_substitution_defaults();
    let supervisor = Supervisor::new();
    let state = Mutex::new(supervisor);

    let mut context = app_context();
    let startup_windows = downloads::defer_configured_windows(context.config_mut());

    let app = tauri::Builder::default()
        // A second launch restores the existing tray-resident process instead
        // of booting another managed backend beside it.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            tray::show_main_window(app);
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(downloads::plugin())
        .plugin(view_containment::plugin())
        .plugin(view_media::plugin())
        // Auto-update: pulls the signed latest.json marker from GitHub
        // releases, verifies it against the `plugins.updater.pubkey` in
        // tauri.conf.json, then downloads + installs on demand. The frontend
        // drives the check/install via @tauri-apps/plugin-updater (see
        // web/src/tauri/desktop-updater.ts). DESKTOP-AUTOUPDATE.md documents the
        // CI signing pipeline that produces latest.json.
        .plugin(tauri_plugin_updater::Builder::new().build())
        // Lets the frontend relaunch the app into the freshly installed binary
        // after the updater finishes (relaunch() in desktop-updater.ts).
        .plugin(tauri_plugin_process::init())
        .manage(state)
        .manage(ssh_transport::SshTransportRegistry::new())
        .manage(remote_lifecycle::DesktopDeploymentOwner(hex::encode(
            rand::random::<[u8; 16]>(),
        )))
        .manage(sse_registry::SseRegistry::new())
        .manage(storage_oauth::StorageOAuth::default())
        .manage(terminal_pty::TerminalRegistry::new())
        .manage(voice::VoiceService::new())
        .invoke_handler(tauri::generate_handler![
            storage_oauth::storage_oauth_listen,
            storage_oauth::storage_oauth_receive,
            storage_oauth::storage_oauth_cancel,
            commands::get_backend,
            native_copy::set_native_copy,
            commands::has_managed_runtime,
            commands::managed_runtime_update_mode,
            commands::retry_backend,
            commands::install_clio,
            commands::update_clio,
            commands::read_logs,
            commands::open_document_path,
            document_apps::document_applications,
            document_apps::open_file_bytes,
            document_apps::reveal_file_bytes,
            ssh_transport::ssh_transport_open,
            remote_lifecycle::desktop_deployment_owner,
            ssh_transport::ssh_transport_status,
            ssh_transport::ssh_transport_write,
            ssh_transport::ssh_transport_exec,
            ssh_transport::ssh_transport_forward,
            ssh_transport::ssh_transport_close,
            ssh_transport::ssh_transport_cancel,
            ssh_transport::ssh_transport_log,
            ssh_profiles::ssh_profiles_list,
            ssh_profiles::ssh_profiles_list_all,
            ssh_profiles::ssh_profile_save,
            ssh_profiles::ssh_profile_set_route,
            ssh_profiles::ssh_profile_set_hidden,
            ssh_profiles::ssh_profile_delete,
            ssh_profiles::ssh_identity_forget_unused,
            installer_options::read_installer_options,
            credentials::credential_store,
            credentials::credential_read,
            credentials::credential_delete,
            credentials::provider_credential_store,
            credentials::provider_credential_read,
            credentials::provider_credential_delete,
            credentials::ssh_identity_store,
            gact_http::gact_http,
            update_channel::check_release_update,
            downloads::open_downloads,
            view_containment::view_engine,
            view_media::view_media_missing,
            sse_bridge::gact_sse_open,
            sse_bridge::gact_sse_close,
            workspace_terminal::open_workspace_terminal,
            workspace_terminal::open_workspace_folder,
            terminal_pty::terminal_open,
            terminal_pty::terminal_write,
            terminal_pty::terminal_resize,
            terminal_pty::terminal_close,
            quit_clio,
            quit_preferences::quit_preferences,
            restart_clio,
            close_prompt_shown,
            quit_prompt_shown,
            startup_window::reveal_startup_window,
            notifications::notification_permission,
            notifications::request_notification_permission,
            notifications::show_notification,
            notifications::take_notification_open,
            notifications::set_attention_badge,
            notifications::open_notification_settings,
            voice::voice_models_status,
            voice::voice_model_download,
            voice::voice_model_cancel,
            voice::voice_model_remove,
            voice::voice_list_devices,
            voice::voice_open_mic_settings,
            voice::voice_local_start,
            voice::voice_local_finish,
            voice::voice_local_discard,
            voice::voice_capture_start,
            voice::voice_capture_stop,
            voice::voice_elevenlabs_status,
            voice::voice_elevenlabs_save_key,
            voice::voice_elevenlabs_remove_key,
            voice::voice_elevenlabs_token
        ])
        .setup(move |app| {
            startup_window::record_setup_entered();
            notifications::install(app.handle());
            let version = app.package_info().version.to_string();
            package_version::remember_app_version(&version);
            // Resolve + remember the persisted boot-log path before anything
            // writes to it, then create the WebView2 window FIRST so the full
            // UI paints at ~1.9 s without main-thread contention.
            let _ = supervisor_boot_log::init_boot_log(app.handle());

            let windows =
                downloads::create_configured_windows(app, &startup_windows, |config, builder| {
                    if config.label == startup_window::STARTUP_WINDOW {
                        startup_window::prepare(builder, &version)
                    } else {
                        builder
                            .initialization_script(startup_window::desktop_marker_script(&version))
                    }
                })?;
            startup_window::record_webview_created();
            for window in windows {
                if window.label() == startup_window::STARTUP_WINDOW {
                    startup_window::reveal_after_fallback(window);
                }
            }

            // Defer managed storage prep + backend supervisor start until the
            // startup window commits its first frame (`after_reveal`, bounded by
            // `REVEAL_FALLBACK`) so WebView2 has uncontested CPU, disk,
            // and `Mutex<Supervisor>` for first paint (<2 s warm and clean).
            let boot_handle = app.handle().clone();
            startup_window::after_reveal(move || {
                std::thread::spawn(move || {
                    if quit_lifecycle::is_quit_started() {
                        return;
                    }
                    let app_data = match boot_handle.path().app_local_data_dir() {
                        Ok(dir) => dir,
                        Err(error) => {
                            let msg = format!("resolve desktop app-data directory: {error}");
                            supervisor_boot_log::boot_log_line(&msg);
                            boot_handle
                                .state::<voice::VoiceService>()
                                .fail_storage(msg.clone());
                            let sup = boot_handle.state::<Mutex<Supervisor>>();
                            supervisor_state::lock_recover(&sup).set_error(msg);
                            return;
                        }
                    };
                    let resource_dir = match boot_handle
                        .path()
                        .resource_dir()
                        .map(sidecar_setup::plain_path)
                    {
                        Ok(dir) => dir,
                        Err(error) => {
                            let msg = format!("resolve desktop resource directory: {error}");
                            supervisor_boot_log::boot_log_line(&msg);
                            boot_handle
                                .state::<voice::VoiceService>()
                                .fail_storage(msg.clone());
                            let sup = boot_handle.state::<Mutex<Supervisor>>();
                            supervisor_state::lock_recover(&sup).set_error(msg);
                            return;
                        }
                    };
                    let managed_storage = if brand_backend::is_managed_install() {
                        match sidecar_setup::prepare_managed_storage_root(&resource_dir, &app_data)
                        {
                            Ok(dir) => dir,
                            Err(error) => {
                                let msg = format!("prepare managed storage root: {error}");
                                supervisor_boot_log::boot_log_line(&msg);
                                boot_handle
                                    .state::<voice::VoiceService>()
                                    .fail_storage(msg.clone());
                                let sup = boot_handle.state::<Mutex<Supervisor>>();
                                supervisor_state::lock_recover(&sup).set_error(msg);
                                return;
                            }
                        }
                    } else {
                        app_data.clone()
                    };

                    // Reuse the resolved managed storage root for voice models
                    // without blocking first paint or silently falling back elsewhere,
                    // and auto-resume any interrupted `.part` downloads.
                    boot_handle.state::<voice::VoiceService>().init_storage(
                        boot_handle.clone(),
                        sidecar_setup::plain_path(managed_storage.clone()),
                    );

                    if let Err(error) = sidecar_setup::install_model_cache_env(&managed_storage) {
                        supervisor_boot_log::boot_log_line(&format!(
                            "warning: could not prepare shared model cache: {error}"
                        ));
                    }

                    let desktop_workspace =
                        match sidecar_setup::prepare_desktop_workspace(&managed_storage) {
                            Ok(dir) => dir,
                            Err(error) => {
                                let msg = format!("prepare desktop workspace: {error}");
                                supervisor_boot_log::boot_log_line(&msg);
                                let sup = boot_handle.state::<Mutex<Supervisor>>();
                                supervisor_state::lock_recover(&sup).set_error(msg);
                                return;
                            }
                        };
                    let desktop_user_dir =
                        match sidecar_setup::prepare_desktop_user_dir(&managed_storage) {
                            Ok(dir) => dir,
                            Err(error) => {
                                let msg = format!("prepare desktop user state: {error}");
                                supervisor_boot_log::boot_log_line(&msg);
                                let sup = boot_handle.state::<Mutex<Supervisor>>();
                                supervisor_state::lock_recover(&sup).set_error(msg);
                                return;
                            }
                        };

                    let setup_choices = match installer_options::read_options(&app_data) {
                        Ok(options) => {
                            Some(first_launch_setup::SetupChoices::from_options(&options))
                        }
                        Err(error) => {
                            supervisor_boot_log::boot_log_line(&format!(
                                "setup choices unavailable: {error}"
                            ));
                            None
                        }
                    };
                    let managed_launcher = if brand_backend::is_managed_install() {
                        Some(supervisor::locate_launcher())
                    } else {
                        None
                    };

                    if quit_lifecycle::is_quit_started() {
                        return;
                    }
                    let sup = boot_handle.state::<Mutex<Supervisor>>();
                    let mut sup = supervisor_state::lock_recover(&sup);
                    if quit_lifecycle::is_quit_started() {
                        return;
                    }
                    sup.set_working_dir(desktop_workspace);
                    sup.set_user_dir(desktop_user_dir);
                    sup.set_bundled_runtime(resource_dir, managed_storage);
                    if let Some(choices) = setup_choices {
                        sup.set_setup_choices(choices);
                    }
                    if let Some(launcher_result) = managed_launcher {
                        match launcher_result {
                            Ok(launcher) => sup.start(launcher),
                            Err(e) => sup.set_error(sidecar_setup::launcher_missing_message(&e)),
                        }
                    } else {
                        sup.start_attach_only();
                    }
                });
            });

            // The tray and menu bar open in the language the interface last reported.
            native_copy::load_saved(app.handle());
            tray::install_tray(app)?;

            // macOS keeps the native global application menu. Windows and
            // Linux use the product-owned title bar rendered by the frontend;
            // installing a native menu there creates a second, dated strip.
            // The tray menu above is independent and remains available.
            #[cfg(target_os = "macos")]
            {
                menu::install_menu(app.handle())?;
                app.on_menu_event(|app, ev| {
                    menu::handle_menu_event(app, ev.id().as_ref());
                });
                app_location::offer_move_to_applications(app.handle());
            }
            // Defense in depth: nothing above should ever install a native
            // menu outside macOS — Tauri does not install a default one on
            // its own — but a debug build catches it immediately if a
            // future change reintroduces one. The whole point of the
            // product-owned window band (`app-menu.tsx`, `window-controls.tsx`) is that
            // Windows and Linux never draw a second, OS-owned menu strip.
            #[cfg(not(target_os = "macos"))]
            debug_assert!(
                app.menu().is_none(),
                "a native menu must never be installed outside macOS"
            );

            Ok(())
        })
        .on_window_event(|window, event| {
            match event {
                // macOS: the red close button and Cmd-W only hide the window.
                // The app, its backend and its Dock icon stay; the Dock icon
                // (RunEvent::Reopen) or a second launch shows it again, and
                // Cmd-Q quits.
                #[cfg(target_os = "macos")]
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    api.prevent_close();
                    if let Some(voice) = window.app_handle().try_state::<voice::VoiceService>() {
                        voice.release_capture_for_window(window.label());
                    }
                    // Hiding a fullscreen window leaves an empty black Space;
                    // leave fullscreen first and hide once its animation ends.
                    if window.is_fullscreen().unwrap_or(false) {
                        let _ = window.set_fullscreen(false);
                        let window = window.clone();
                        thread::spawn(move || {
                            thread::sleep(Duration::from_millis(800));
                            let _ = window.hide();
                        });
                    } else {
                        let _ = window.hide();
                    }
                }
                // Windows and Linux: native close (Alt+F4, the OS close box)
                // never auto-quits or auto-hides by itself: it opens the same
                // confirmation prompt the title-bar close button and
                // hamburger Quit use, via CLOSE_REQUESTED_EVENT. A 500ms
                // fallback covers a WebView that never mounts a listener.
                #[cfg(not(target_os = "macos"))]
                tauri::WindowEvent::CloseRequested { api, .. } => {
                    match quit_lifecycle::handle_windows_close_requested() {
                        quit_lifecycle::CloseRequestedDecision::AllowClose => {}
                        quit_lifecycle::CloseRequestedDecision::IgnoreWhileQuitting => {
                            api.prevent_close();
                        }
                        quit_lifecycle::CloseRequestedDecision::PromptUser => {
                            api.prevent_close();
                            let seq = CLOSE_PROMPT_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
                            let app_handle = window.app_handle().clone();
                            let window_label = window.label().to_string();
                            let _ =
                                app_handle.emit(CLOSE_REQUESTED_EVENT, CloseRequestedPayload { seq });
                            thread::spawn(move || {
                                thread::sleep(CLOSE_PROMPT_ACK_TIMEOUT);
                                if quit_lifecycle::is_quit_started() {
                                    return;
                                }
                                // This specific request (seq) still unacked — a
                                // later close request bumping the seq further
                                // still counts as "handled" (its own prompt/ack
                                // cycle is in flight), so compare, don't just
                                // check "any ack ever happened".
                                if CLOSE_PROMPT_ACKED_SEQ.load(Ordering::SeqCst) < seq {
                                    if let Some(voice) =
                                        app_handle.try_state::<voice::VoiceService>()
                                    {
                                        voice.release_capture_for_window(&window_label);
                                        if window_label != "main" {
                                            voice.release_capture_for_window("main");
                                        }
                                    }
                                    if let Some(window) = app_handle.get_webview_window("main") {
                                        let _ = window.hide();
                                    }
                                    let _ = app_handle.emit(CLOSE_FALLBACK_HIDDEN_EVENT, ());
                                }
                            });
                        }
                    }
                }
                // Hiding a focused window (e.g. Windows/Linux "Keep running"
                // hide-to-tray via `getCurrentWindow().hide()`) delivers
                // `Focused(false)` after clearing visibility, whereas Alt-Tab
                // leaves `is_visible() == Ok(true)`. Release capture owned by
                // this window immediately and notify the WebView so its
                // listening indicator is already cleared when reopened.
                tauri::WindowEvent::Focused(false) => {
                    if matches!(window.is_visible(), Ok(false)) {
                        if let Some(voice) = window.app_handle().try_state::<voice::VoiceService>()
                        {
                            voice.release_capture_for_window(window.label());
                        }
                    }
                }
                // Native window destruction is one of the quit entry points
                // request_quit guards against double teardown.
                tauri::WindowEvent::Destroyed => {
                    if let Some(voice) = window.app_handle().try_state::<voice::VoiceService>() {
                        voice.release_capture_for_window(window.label());
                    }
                    if quit_lifecycle::should_quit_on_window_destroyed(
                        window.label(),
                        startup_window::STARTUP_WINDOW,
                    ) {
                        request_quit(window.app_handle());
                    }
                }
                _ => {}
            }
        })
        .build(context);

    let app = match app {
        Ok(app) => app,
        Err(error) => {
            eprintln!("GACT desktop failed to start: {error}");
            std::process::exit(1);
        }
    };
    app.run(|app_handle, event| match event {
        tauri::RunEvent::Resumed => {
            let _ = app_handle.emit(DESKTOP_RESUMED_EVENT, ());
        }
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => {
            tray::show_main_window(app_handle);
        }
        tauri::RunEvent::ExitRequested { code, api, .. } => {
            // Prevent premature event-loop exit until owned-service teardown
            // has actually completed — covering both native last-window close
            // (`code: None`) and external callers (`code: Some(c)`, e.g.
            // `plugin-process::exit`). Once teardown completes and marks the
            // quit coordinator done, our own `app.exit(code)` re-enters with
            // `is_quit_completed() == true` and proceeds straight to `Exit`.
            // `RESTART_EXIT_CODE` is left to `Exit` below so relays stay open.
            let decision = quit_lifecycle::handle_exit_requested(code, tauri::RESTART_EXIT_CODE);
            if decision.prevent_exit {
                api.prevent_exit();
            }
            if let Some(exit_code) = decision.trigger_quit_exit_code {
                request_quit_with_exit_code(app_handle, QuitRelays::Remembered, exit_code);
            }
        }
        tauri::RunEvent::Exit => {
            // The true last event Tauri will ever deliver: `run()` tears the
            // process down immediately after this callback returns. If no quit
            // started yet (e.g. Windows WM_ENDSESSION or `relaunch()`), run
            // synchronous teardown right here. If a background `request_quit`
            // or `restart_keeping_relays` thread is still tearing down, wait
            // until it completes so the process never exits mid-teardown.
            let _ = quit_lifecycle::handle_native_exit(|| {
                startup_window::cancel_pending_reveal();
                // A session ending (logoff, shutdown) cannot wait for remote sites.
                shutdown_owned_services(app_handle, false);
            });
        }
        _ => {}
    });
}

/// Expand the bundled runtime during the native installer instead of making
/// the first interactive launch pay that cost.
///
/// The executable itself lives in Tauri's Windows resource directory. Managed
/// storage deliberately lives below that same directory (`data/`) so choosing
/// a non-system drive in NSIS also moves the Python runtime, CTE arena,
/// workspace, and model cache off the system drive.
#[cfg(windows)]
pub fn prepare_runtime_for_install() -> Result<(), String> {
    let started = std::time::Instant::now();
    let executable = std::env::current_exe()
        .map_err(|error| format!("resolve installed desktop executable: {error}"))?;
    let resource_dir = executable
        .parent()
        .ok_or_else(|| format!("installed desktop executable has no parent: {executable:?}"))?;
    let managed_storage =
        sidecar_setup::prepare_managed_storage_root(resource_dir, &resource_dir.join("data"))
            .map_err(|error| format!("prepare installer-managed storage: {error}"))?;
    let runtime = runtime_pack::prepare_runtime_for_installer(resource_dir, &managed_storage)?
        .ok_or_else(|| "the installer did not include a bundled CLIO runtime".to_string())?;
    install_log::line(&format!(
        "Installer checkpoint: bundled runtime ready {:.3}s",
        started.elapsed().as_secs_f64()
    ));
    let workspace = sidecar_setup::prepare_desktop_workspace(&managed_storage)
        .map_err(|error| format!("prepare package workspace: {error}"))?;
    let user = sidecar_setup::prepare_desktop_user_dir(&managed_storage)
        .map_err(|error| format!("prepare package storage: {error}"))?;
    // The providers chosen on the setup's Providers page, so their support is
    // installed now and works on first launch.
    let provider_ids = execution_install::provider_ids_argument(std::env::args_os());
    install_log::line(&format!("Installer providers: {provider_ids}"));
    execution_install::prepare_packages_for_install(&runtime, &workspace, &user, &provider_ids)?;
    install_log::line(&format!(
        "Installer checkpoint: managed packages ready {:.3}s",
        started.elapsed().as_secs_f64()
    ));
    Ok(())
}

/// The `--prepare-runtime` installer step. On failure the returned text leads
/// with the real error and names the saved log; the installer shows it and
/// offers the issue page recorded next to that log.
#[cfg(windows)]
pub fn prepare_runtime_command() -> Result<(), String> {
    let install_dir = std::env::current_exe()
        .ok()
        .and_then(|executable| executable.parent().map(std::path::Path::to_path_buf));
    install_log::start(
        install_dir
            .as_ref()
            .map(|dir| dir.join("data").join("runtime-install.log"))
            .as_deref(),
    );
    let outcome = prepare_runtime_for_install();
    if let Err(error) = &outcome {
        install_log::record(&format!("Installer failed: {error}"));
    }
    match outcome {
        Ok(()) => {
            if let Some(dir) = &install_dir {
                runtime_install_report::clear_failure(dir);
            }
            Ok(())
        }
        Err(error) => Err(match &install_dir {
            Some(dir) => runtime_install_report::record_failure(
                dir,
                &error,
                runtime_install_report::issue_url().as_deref(),
            ),
            None => error,
        }),
    }
}

/// Discover any per-home clio-agent keyring service names recorded under
/// `<resource_dir>/data/*/config/storage-auth/home_scope.json` so the
/// uninstaller's "remove all data" option clears both desktop and agent
/// credentials for this installation before deleting `data/`.
fn discover_managed_agent_keyring_services(resource_dir: &std::path::Path) -> Vec<String> {
    let data_dir = resource_dir.join("data");
    let mut services = Vec::new();
    for home_name in ["clio-user", "clio-agent"] {
        let home_dir = data_dir.join(home_name);
        for scope_path in [
            home_dir
                .join("config")
                .join("storage-auth")
                .join("home_scope.json"),
            home_dir.join("storage-auth").join("home_scope.json"),
        ] {
            let Ok(raw) = std::fs::read_to_string(&scope_path) else {
                continue;
            };
            let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw) else {
                continue;
            };
            if let Some(service) = parsed.get("service").and_then(|value| value.as_str()) {
                let trimmed = service.trim();
                if !trimmed.is_empty() && !services.iter().any(|existing| existing == trimmed) {
                    services.push(trimmed.to_string());
                }
            }
        }
    }
    services
}

/// Remove every desktop credential saved in the OS keyring (`--purge-desktop-credentials`,
/// which `clio uninstall --desktop --purge` runs on Linux and macOS).
pub fn purge_desktop_credentials_command() -> Result<(), String> {
    let extra_services = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(discover_managed_agent_keyring_services))
        .unwrap_or_default();
    let _ = credentials::purge_all_desktop_credentials_sync(&extra_services)?;
    Ok(())
}

/// Remove installer-owned runtime, CTE, and model-cache storage without
/// making NSIS interpret each file in the expanded Python environment.
/// `include_user_data` also clears OS-keyring credentials for this install
/// and removes the install-folder data directory, for the uninstaller's
/// "Also delete my settings, saved credentials, and conversations".
/// `release_folders` takes CLIO's access entries off the person's folders; an update, which
/// removes the old version first, keeps them for the next.
#[cfg(windows)]
pub fn remove_managed_storage_for_uninstall(
    include_user_data: bool,
    release_folders: bool,
) -> Result<(), String> {
    let executable = std::env::current_exe()
        .map_err(|error| format!("resolve installed desktop executable: {error}"))?;
    let resource_dir = executable
        .parent()
        .ok_or_else(|| format!("installed desktop executable has no parent: {executable:?}"))?;
    if release_folders {
        // Before the settings that list them go.
        let left = folder_access::release(resource_dir);
        if left > 0 {
            eprintln!("{left} of CLIO's access entries stay on your folders");
        }
    }
    if include_user_data {
        let agent_services = discover_managed_agent_keyring_services(resource_dir);
        if let Err(error) = credentials::purge_all_desktop_credentials_sync(&agent_services) {
            // Best-effort so an unavailable OS keyring never blocks uninstalling files.
            eprintln!("CLIO credential purge during uninstall reported an error: {error}");
        }
    }
    runtime_pack::remove_managed_install_storage(resource_dir, include_user_data)
}

/// The `--stop-managed-runtime <install dir>` installer step: stop every
/// CLIO-managed process under the install root deterministically, waiting for
/// each to actually exit, before NSIS overwrites or removes anything.
///
/// The installer runs this from a copy of the NEW executable it extracts to
/// `$PLUGINSDIR` (see `installer-hooks.nsh`), never from the installed one: an
/// older installed binary may not know this flag, and an unknown flag starts
/// the full application instead, which the installer would then wait on
/// forever. Because the copy does not live in the install directory, the
/// root is always passed explicitly.
///
/// Returns the typed outcome line the installer logs; `Err` means some
/// managed process did not confirm its exit within the bounded wait.
///
/// `keep_agent_services` (`--keep-agent-services`, the upgrade path) spares
/// processes running from the agent home: an update keeps the person's relays
/// open, like a restart. The uninstall path omits it and stops everything.
#[cfg(windows)]
pub fn stop_managed_runtime_command(
    root: &std::path::Path,
    keep_agent_services: bool,
) -> Result<String, String> {
    if !root.is_dir() {
        return Err(format!(
            "result=invalid_install_dir path={}",
            root.display()
        ));
    }
    let survivors =
        installer_runtime_stop::stop_and_log(root, "stop-managed-runtime", keep_agent_services);
    if survivors == 0 {
        Ok("result=stopped".to_string())
    } else {
        Err(format!("result=processes_survived count={survivors}"))
    }
}

/// The one quit path every entry point funnels through: the title-bar/
/// hamburger "Quit CLIO" action (via `quit_clio`), the tray Quit item, the
/// macOS app-menu Quit, and the native `ExitRequested`/`Exit`/`Destroyed`
/// events Tauri delivers once this function's own `app.exit(0)` unwinds the
/// runtime.
///
/// Hides the main window immediately — so the app disappears from the screen
/// right away even though reaping the owned process tree can take up to
/// `GRACEFUL_SHUTDOWN_STALL` — then tears down on a background thread and
/// exits once that finishes. Guarded by [`claim_quit`]: only the first
/// caller across the whole process does any of this; every later call is a
/// no-op, which is what makes running it from every entry point (rather than
/// threading a "did we already quit" flag through each of them) safe.
pub(crate) fn request_quit<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    request_quit_with(app, QuitRelays::Remembered);
}

/// Whether a quit also closes the person's open relays.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum QuitRelays {
    /// A quit with no prompt (tray, app menu, nothing running): the saved choice.
    Remembered,
    /// The person's answer in the quit prompt, saved for next time. With `true` the
    /// window stays up, showing "Closing relays…", until the relays are closed.
    Chosen(bool),
    /// CLIO relaunches at once (a moved app): relays stay open, the choice unchanged.
    KeepOpen,
}

/// [`request_quit`] with the relay choice made explicit.
pub(crate) fn request_quit_with<R: tauri::Runtime>(app: &tauri::AppHandle<R>, relays: QuitRelays) {
    request_quit_with_exit_code(app, relays, 0);
}

fn request_quit_with_exit_code<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    relays: QuitRelays,
    exit_code: i32,
) {
    if !claim_quit() {
        return;
    }
    let close_relays = match relays {
        QuitRelays::Remembered => quit_preferences::load(app).close_relays_on_quit,
        QuitRelays::Chosen(choice) => {
            quit_preferences::save(
                app,
                quit_preferences::QuitPreferences {
                    close_relays_on_quit: choice,
                },
            );
            choice
        }
        QuitRelays::KeepOpen => false,
    };
    let keep_window = relays == QuitRelays::Chosen(true);
    if !close_relays && relays != QuitRelays::KeepOpen {
        supervisor_boot_log::boot_log_line("relays on quit: left running, as chosen");
    }
    if !keep_window {
        if let Some(voice) = app.try_state::<voice::VoiceService>() {
            voice.release_capture_for_window("main");
        }
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.hide();
        }
    }
    let app_handle = app.clone();
    let run_teardown = move || {
        {
            let _complete = quit_lifecycle::complete_guard();
            shutdown_owned_services(&app_handle, close_relays);
        }
        app_handle.exit(exit_code);
    };
    if let Err(error) = thread::Builder::new()
        .name("clio-quit-teardown".to_owned())
        .spawn(run_teardown)
    {
        supervisor_boot_log::boot_log_line(&format!(
            "quit teardown thread spawn failed ({error}); running teardown synchronously"
        ));
        {
            let _complete = quit_lifecycle::complete_guard();
            shutdown_owned_services(app, close_relays);
        }
        app.exit(exit_code);
    }
}

/// A user's Quit request: Cmd-Q and the app menu's Quit, the tray Quit and the
/// hamburger Quit.
///
/// macOS asks the frontend first ([`QUIT_REQUESTED_EVENT`]) so it can confirm
/// while a conversation is still running; it answers through
/// [`quit_prompt_shown`] and quits through `quit_clio`. Unanswered, this quits
/// after [`CLOSE_PROMPT_ACK_TIMEOUT`]. Elsewhere it quits straight away.
pub(crate) fn request_user_quit<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    #[cfg(target_os = "macos")]
    {
        if quit_lifecycle::is_quit_started() {
            return;
        }
        let seq = QUIT_PROMPT_SEQ.fetch_add(1, Ordering::SeqCst) + 1;
        let _ = app.emit(QUIT_REQUESTED_EVENT, CloseRequestedPayload { seq });
        let app_handle = app.clone();
        thread::spawn(move || {
            thread::sleep(CLOSE_PROMPT_ACK_TIMEOUT);
            if QUIT_PROMPT_ACKED_SEQ.load(Ordering::SeqCst) < seq {
                request_quit(&app_handle);
            }
        });
    }
    #[cfg(not(target_os = "macos"))]
    request_quit(app);
}

/// Tear down every process and stream owned by this desktop process.
///
/// Called exactly once per process, from inside [`request_quit`]'s guard (or
/// synchronously from `RunEvent::Exit` on the native paths that skip
/// `request_quit` entirely — see `run()`).
///
/// Order matters: the SSE bridge holds an open reader against the GACT
/// server we are about to ask to unwind. Stopping it FIRST closes that
/// reader before the server sees the shutdown request, so the server never
/// has to wait out its own connection-close grace on a reader we were going
/// to kill anyway — cheaper than closing it after. A running managed-package
/// installer is stopped alongside all of this (see
/// `execution_install::stop_package_installs`).
///
/// With `close_relays`, the person's open relays close first, while the agent that
/// reaches them still runs (see [`relay_lifecycle::close_relays`], bounded), and the
/// window hides once they have.
pub(crate) fn shutdown_owned_services<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    close_relays: bool,
) {
    let quit_started = std::time::Instant::now();
    startup_window::cancel_pending_reveal();
    // A managed-package installer is independent of the backend: interrupt it
    // now and let it clean up while the rest stops. Joined before returning, so
    // a relaunched or moved copy (which waits for this process to exit) never
    // overlaps it.
    let package_installs = thread::spawn(execution_install::stop_package_installs);
    let backend_handle = app
        .try_state::<Mutex<Supervisor>>()
        .map(|state| supervisor_state::lock_recover(&state).snapshot());
    let remote_owner = app
        .try_state::<remote_lifecycle::DesktopDeploymentOwner>()
        .map(|owner| owner.0.clone());

    if close_relays {
        let remote_thread = match (backend_handle.clone(), remote_owner.clone()) {
            (Some(handle), Some(owner_id)) => Some(thread::spawn(move || {
                if let Err(error) = remote_lifecycle::stop_remote_agents(
                    &handle.url,
                    &handle.bearer_token,
                    &owner_id,
                ) {
                    eprintln!("{error}");
                }
            })),
            _ => None,
        };
        if let Some(handle) = backend_handle.as_ref() {
            relay_lifecycle::close_relays(handle);
        }
        if !quit_lifecycle::is_native_exit_entered() {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.hide();
            }
        }
        if let Some(thread_handle) = remote_thread {
            let _ = thread_handle.join();
        }
    } else if let (Some(handle), Some(owner_id)) = (backend_handle.as_ref(), remote_owner.as_deref())
    {
        if let Err(error) =
            remote_lifecycle::stop_remote_agents(&handle.url, &handle.bearer_token, owner_id)
        {
            eprintln!("{error}");
        }
    }
    let pre_shutdown_ms = quit_started.elapsed().as_millis();

    // Reject new frontend HTTP/SSE traffic BEFORE sending /v1/desktop/shutdown
    // so hidden-WebView pollers and SSE reconnects cannot race uvicorn's drain.
    gact_http::mark_shutting_down();
    if let Some(sse) = app.try_state::<sse_registry::SseRegistry>() {
        sse.stop_all();
    }
    let (managed_user_dir, managed_runtime_dir) = app
        .try_state::<Mutex<Supervisor>>()
        .map(|state| {
            let sup = supervisor_state::lock_recover(&state);
            (sup.user_dir(), sup.managed_runtime_dir())
        })
        .unwrap_or((None, None));

    // SSH bridges and PTY terminals no longer need the local backend once
    // remote agent shutdown has finished; tear them down alongside the
    // supervisor instead of adding sequentially to quit latency.
    let aux_app = app.clone();
    let aux_teardown = thread::spawn(move || {
        if let Some(transports) = aux_app.try_state::<ssh_transport::SshTransportRegistry>() {
            transports.shutdown_all();
        }
        if let Some(terminals) = aux_app.try_state::<terminal_pty::TerminalRegistry>() {
            terminals.shutdown_all();
        }
        if let Some(voice) = aux_app.try_state::<voice::VoiceService>() {
            voice.shutdown();
        }
    });

    let supervisor_started = std::time::Instant::now();
    let supervisor_outcome = if let Some(state) = app.try_state::<Mutex<Supervisor>>() {
        // lock_recover, not plain lock(): a poisoned mutex here would silently
        // skip child reaping and leak the sidecar process tree on exit.
        // `shutdown_for_quit` permanently blocks any racing post-quit boot.
        supervisor_state::lock_recover(&state).shutdown_for_quit()
    } else {
        supervisor_shutdown::ShutdownOutcome::NoChild
    };
    let supervisor_ms = supervisor_started.elapsed().as_millis();
    let _ = aux_teardown.join();

    // Bundled Windows installs can also leave detached or re-parented children
    // running from `<install>/gact-runtime` or `<data>/bundled-runtime` (e.g.
    // background package prep or MCP servers whose intermediate launcher
    // exited). Sweep that runtime root (excluding clio-core daemons AND any
    // independent registered clients sharing this installed runtime) BEFORE
    // releasing the daemon so no unowned orphan keeps our daemon alive or
    // locks files for an immediate update or uninstall.
    #[cfg(windows)]
    let sweep_ms = {
        let sweep_started = std::time::Instant::now();
        if let Some(runtime_dir) = managed_runtime_dir.as_deref() {
            let sweep_root = runtime_dir.parent().unwrap_or(runtime_dir);
            let mut live_clients: Vec<u32> = Vec::new();
            for state_dir in
                clio_core_registry::daemon_state_dirs_for_user(managed_user_dir.as_deref())
            {
                live_clients.extend(clio_core_registry::prune_and_list_live_clients(&state_dir));
            }
            live_clients.sort_unstable();
            live_clients.dedup();
            installer_runtime_stop::stop_and_log_excluding_daemons_and_clients(
                sweep_root,
                "desktop-quit",
                !close_relays,
                &live_clients,
            );
        }
        sweep_started.elapsed().as_millis()
    };
    #[cfg(not(windows))]
    let sweep_ms: u128 = {
        let _ = &managed_runtime_dir;
        0
    };

    // Runs AFTER the supervisor shutdown and runtime-root sweep above, so every
    // server/client process from this desktop is already gone. The shared
    // clio-core daemon deliberately survives that process-tree reap
    // (`supervisor_shutdown::owned_descendants_by_age_scoped` spares the clio-core daemon for
    // independent CLIO clients); this is the second line of defense that
    // stops it when THIS desktop's own client was the last one attached.
    let daemon_started = std::time::Instant::now();
    let unconfirmed_daemon_pids = release_idle_clio_core_daemon(managed_user_dir.as_deref());
    let daemon_release_ms = daemon_started.elapsed().as_millis();
    let _ = package_installs.join();
    #[cfg(windows)]
    supervisor_boot_log::boot_log_line(&format_windows_quit_teardown_line(
        &supervisor_outcome,
        &unconfirmed_daemon_pids,
        quit_started.elapsed().as_millis(),
        pre_shutdown_ms,
        supervisor_ms,
        sweep_ms,
        daemon_release_ms,
    ));
    #[cfg(not(windows))]
    {
        let _ = (&supervisor_outcome, &unconfirmed_daemon_pids);
        supervisor_boot_log::boot_log_line(&format!(
            "desktop quit teardown complete: total_ms={} pre_shutdown_ms={} supervisor_ms={} \
             sweep_ms={} daemon_release_ms={}",
            quit_started.elapsed().as_millis(),
            pre_shutdown_ms,
            supervisor_ms,
            sweep_ms,
            daemon_release_ms
        ));
    }
}

#[cfg(windows)]
fn format_windows_quit_teardown_line(
    outcome: &supervisor_shutdown::ShutdownOutcome,
    unconfirmed_daemon_pids: &[u32],
    total_ms: u128,
    pre_shutdown_ms: u128,
    supervisor_ms: u128,
    sweep_ms: u128,
    daemon_release_ms: u128,
) -> String {
    if !unconfirmed_daemon_pids.is_empty() {
        let supervisor_label = match outcome {
            supervisor_shutdown::ShutdownOutcome::NoChild => "no_child".to_string(),
            supervisor_shutdown::ShutdownOutcome::Clean => "clean".to_string(),
            supervisor_shutdown::ShutdownOutcome::LauncherNonZero {
                exit_code,
                after_straggler_drain,
            } => {
                let code = exit_code.map_or_else(|| "unknown".to_string(), |c| c.to_string());
                format!(
                    "launcher_nonzero(exit_code={code}, \
                     after_straggler_drain={after_straggler_drain})"
                )
            }
            supervisor_shutdown::ShutdownOutcome::LauncherStatusUnavailable {
                after_straggler_drain,
            } => format!(
                "launcher_status_unavailable(after_straggler_drain={after_straggler_drain})"
            ),
            supervisor_shutdown::ShutdownOutcome::Escalated { path } => {
                format!("escalated({path})")
            }
        };
        return format!(
            "desktop quit teardown finished with unconfirmed clio-core daemon termination: \
             supervisor_outcome={supervisor_label} \
             unconfirmed_daemon_pids={unconfirmed_daemon_pids:?} total_ms={total_ms} \
             pre_shutdown_ms={pre_shutdown_ms} supervisor_ms={supervisor_ms} sweep_ms={sweep_ms} \
             daemon_release_ms={daemon_release_ms}"
        );
    }
    match outcome {
        supervisor_shutdown::ShutdownOutcome::NoChild => format!(
            "desktop quit teardown complete: supervisor_outcome=no_child total_ms={total_ms} \
             pre_shutdown_ms={pre_shutdown_ms} supervisor_ms={supervisor_ms} sweep_ms={sweep_ms} \
             daemon_release_ms={daemon_release_ms}"
        ),
        supervisor_shutdown::ShutdownOutcome::Clean => format!(
            "desktop quit teardown complete: supervisor_outcome=clean total_ms={total_ms} \
             pre_shutdown_ms={pre_shutdown_ms} supervisor_ms={supervisor_ms} sweep_ms={sweep_ms} \
             daemon_release_ms={daemon_release_ms}"
        ),
        supervisor_shutdown::ShutdownOutcome::LauncherNonZero {
            exit_code,
            after_straggler_drain,
        } => {
            let code = exit_code.map_or_else(|| "unknown".to_string(), |c| c.to_string());
            format!(
                "desktop quit teardown finished with non-zero backend exit: \
                 supervisor_outcome=launcher_nonzero(exit_code={code}, \
                 after_straggler_drain={after_straggler_drain}) total_ms={total_ms} \
                 pre_shutdown_ms={pre_shutdown_ms} supervisor_ms={supervisor_ms} \
                 sweep_ms={sweep_ms} daemon_release_ms={daemon_release_ms}"
            )
        }
        supervisor_shutdown::ShutdownOutcome::LauncherStatusUnavailable {
            after_straggler_drain,
        } => format!(
            "desktop quit teardown finished with unavailable backend exit status: \
             supervisor_outcome=launcher_status_unavailable(\
             after_straggler_drain={after_straggler_drain}) total_ms={total_ms} \
             pre_shutdown_ms={pre_shutdown_ms} supervisor_ms={supervisor_ms} sweep_ms={sweep_ms} \
             daemon_release_ms={daemon_release_ms}"
        ),
        supervisor_shutdown::ShutdownOutcome::Escalated { path } => format!(
            "desktop quit teardown finished after forced escalation: \
             supervisor_outcome=escalated({path}) total_ms={total_ms} \
             pre_shutdown_ms={pre_shutdown_ms} supervisor_ms={supervisor_ms} sweep_ms={sweep_ms} \
             daemon_release_ms={daemon_release_ms}"
        ),
    }
}

/// Stop the machine's shared clio-core daemon if this process's own exit
/// leaves no live client registered; leave it running for any other attached
/// client (a CLI, a dev server). Best-effort and logged either way — see
/// `clio_core_daemon::release_idle_daemon_on_quit`.
///
/// Returns the PIDs of any daemons whose termination could not be confirmed,
/// so the Windows quit teardown summary never claims clean completion when a
/// daemon release failed.
fn release_idle_clio_core_daemon(user_dir: Option<&std::path::Path>) -> Vec<u32> {
    let state_dirs = clio_core_registry::daemon_state_dirs_for_user(user_dir);
    if state_dirs.is_empty() {
        supervisor_boot_log::boot_log_line(
            "clio-core daemon release skipped: could not resolve any daemon state directory \
             (no CLIO_RUNTIME_STATE_DIR, no user_dir, and no home directory)",
        );
        return Vec::new();
    }
    let mut unconfirmed_pids = Vec::new();
    for state_dir in state_dirs {
        match clio_core_daemon::release_idle_daemon_on_quit(&state_dir) {
            clio_core_daemon::DaemonOutcome::AlreadyGone => {}
            clio_core_daemon::DaemonOutcome::LiveClientsPresent(pids) => {
                supervisor_boot_log::boot_log_line(&format!(
                    "clio-core daemon ({}) left running: kept alive by other client pid(s) {pids:?}",
                    state_dir.display()
                ));
            }
            clio_core_daemon::DaemonOutcome::StoppedCleanly(pid) => {
                supervisor_boot_log::boot_log_line(&format!(
                    "clio-core daemon (pid {pid}, {}) stopped cleanly on quit — this was the last client",
                    state_dir.display()
                ));
            }
            clio_core_daemon::DaemonOutcome::StoppedByForce(pid) => {
                supervisor_boot_log::boot_log_line(&format!(
                    "clio-core daemon (pid {pid}, {}) required a hard kill on quit \
                     (clean stop did not confirm in time) — this was the last client",
                    state_dir.display()
                ));
            }
            clio_core_daemon::DaemonOutcome::StopUnconfirmed(pid) => {
                unconfirmed_pids.push(pid);
                supervisor_boot_log::boot_log_line(&format!(
                    "clio-core daemon (pid {pid}, {}) termination could not be confirmed on quit \
                     — keeping pidfile for recovery",
                    state_dir.display()
                ));
            }
        }
    }
    unconfirmed_pids
}

/// Product-owned Quit action, invoked from the title-bar/hamburger close
/// prompt's "Quit CLIO" button.
///
/// Returns immediately — `request_quit` only hides the window and spawns the
/// teardown before coming back — so the frontend's `invoke()` promise
/// resolves right away instead of racing `GRACEFUL_SHUTDOWN_STALL`. Before
/// this, quitting synchronously ran teardown on the command's own thread, so
/// a slow shutdown could make the invoke look rejected on a perfectly normal
/// quit and trip the "could not update the desktop window" toast.
///
/// `close_relays` is the quit prompt's "Also close open relays" answer, saved as the
/// person's choice; without it (a quit with no prompt) the saved choice applies.
#[tauri::command]
fn quit_clio(app: tauri::AppHandle, close_relays: Option<bool>) {
    request_quit_with(
        &app,
        close_relays.map_or(QuitRelays::Remembered, QuitRelays::Chosen),
    );
}

/// Whole-app relaunch, invoked from the Infrastructure > Agent "Protected
/// execution" row once a sandbox setup reports `sandbox_fence_pending_restart`.
///
/// A first version of this command called `Supervisor::restart()` directly —
/// that only respawns the managed backend child on a fresh port with a fresh
/// bearer token, which the webview never learns (the connection handshake
/// runs once, at mount, in `connection-provider.tsx`), so every request after
/// that "restart" failed. Restarting the whole app instead makes the webview
/// reload from scratch and redo that handshake against whatever the fresh
/// backend boots with — the only way this button's promise ("the fence is
/// active now") is actually kept.
///
/// Goes through the SAME owned-process teardown as [`quit_clio`] (guarded by
/// the same [`claim_quit`], so a restart can never race a concurrent quit or
/// vice versa) before calling [`tauri::AppHandle::restart`], which never
/// returns — it exits this process with Tauri's own restart exit code and a
/// fresh instance takes over. Runs on a background thread: `restart()` blocks
/// the calling thread until the process actually exits (it hands off to the
/// main event loop and parks), and this is a `#[tauri::command]` — parking
/// the command's own thread would otherwise stall the invoking webview call
/// for however long teardown and the runtime's own exit sequencing take.
#[tauri::command]
fn restart_clio(app: tauri::AppHandle) {
    restart_keeping_relays(app);
}

/// Relaunch CLIO: the owned services stop, the person's relays stay open, and no
/// quit prompt or remembered quit choice applies. Every relaunch (a restart, an
/// update, a moved app) is a restart rather than a quit, so the relaunched CLIO
/// reattaches to the same relays and their operations without a fresh sign-in.
pub(crate) fn restart_keeping_relays<R: tauri::Runtime>(app: tauri::AppHandle<R>) {
    if !claim_quit() {
        return;
    }
    let fallback_app = app.clone();
    if let Err(error) = thread::Builder::new()
        .name("clio-restart-teardown".to_owned())
        .spawn(move || {
            {
                let _complete = quit_lifecycle::complete_guard();
                shutdown_owned_services(&app, false);
            }
            app.restart();
        })
    {
        supervisor_boot_log::boot_log_line(&format!(
            "restart teardown thread spawn failed ({error}); running teardown synchronously"
        ));
        {
            let _complete = quit_lifecycle::complete_guard();
            shutdown_owned_services(&fallback_app, false);
        }
        fallback_app.restart();
    }
}

/// Frontend ack for [`CLOSE_REQUESTED_EVENT`]: called once the close
/// confirmation prompt has mounted for the given `seq` (echoed from the
/// event payload), so the native 500ms fallback for THAT SAME close request
/// does not race a slow but healthy render and hide the window out from
/// under an open dialog. `fetch_max` keeps this monotonic — an ack for an
/// older seq arriving late (e.g. two Alt+F4 presses within 500ms) can never
/// regress a newer one that already acked.
#[tauri::command]
fn close_prompt_shown(seq: u64) {
    CLOSE_PROMPT_ACKED_SEQ.fetch_max(seq, Ordering::SeqCst);
}

/// Frontend answer to [`QUIT_REQUESTED_EVENT`] (macOS): it owns this quit
/// request now. With `show_window` it is about to ask for confirmation, so
/// the main window comes forward even if the red button had hidden it.
#[tauri::command]
fn quit_prompt_shown(app: tauri::AppHandle, seq: u64, show_window: bool) {
    #[cfg(target_os = "macos")]
    {
        QUIT_PROMPT_ACKED_SEQ.fetch_max(seq, Ordering::SeqCst);
        if show_window {
            tray::show_main_window(&app);
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (app, seq, show_window);
}
