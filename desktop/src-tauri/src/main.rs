// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(windows)]
    {
        let args: Vec<std::ffi::OsString> = std::env::args_os().collect();
        if let Some(flag) = args.iter().position(|arg| arg == "--stop-managed-runtime") {
            let Some(root) = args.get(flag + 1) else {
                println!("result=missing_install_dir");
                std::process::exit(64);
            };
            let keep_agent_services = args.iter().any(|arg| arg == "--keep-agent-services");
            match clio_desktop_lib::stop_managed_runtime_command(
                std::path::Path::new(root),
                keep_agent_services,
            ) {
                Ok(outcome) => println!("{outcome}"),
                Err(outcome) => {
                    println!("{outcome}");
                    std::process::exit(2);
                }
            }
            return;
        }
    }
    if std::env::args_os().any(|arg| arg == "--prepare-runtime") {
        if let Err(report) = clio_desktop_lib::prepare_runtime_command() {
            eprintln!("{report}");
            std::process::exit(1);
        }
        return;
    }
    if std::env::args_os().any(|arg| arg == "--purge-desktop-credentials") {
        if let Err(error) = clio_desktop_lib::purge_desktop_credentials_command() {
            eprintln!("CLIO credential purge failed: {error}");
            std::process::exit(1);
        }
        return;
    }
    #[cfg(windows)]
    if std::env::args_os().any(|arg| arg == "--remove-managed-storage") {
        let include_user_data = std::env::args_os().any(|arg| arg == "--include-user-data");
        let release_folders = std::env::args_os().any(|arg| arg == "--release-folders");
        if let Err(error) = clio_desktop_lib::remove_managed_storage_for_uninstall(
            include_user_data,
            release_folders,
        ) {
            eprintln!("CLIO runtime removal failed: {error}");
            std::process::exit(1);
        }
        return;
    }
    clio_desktop_lib::run();
}
