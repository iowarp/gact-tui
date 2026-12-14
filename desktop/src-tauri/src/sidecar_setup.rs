//! Bundled-runtime discovery for the sidecar.
//!
//! Resolves the optional `gact-runtime` bundled with the app and exports
//! its path via env so the launcher can prefer it over a system install.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

pub(crate) const BUNDLED_RUNTIME_ENV: &str = "GACT_BUNDLED_RUNTIME_DIR";
pub(crate) const HF_HOME_ENV: &str = "HF_HOME";
pub(crate) const HF_HUB_CACHE_ENV: &str = "HF_HUB_CACHE";
pub(crate) const HF_XET_CACHE_ENV: &str = "HF_XET_CACHE";
pub(crate) const CLIO_AGENT_HOME_ENV: &str = "CLIO_AGENT_HOME";
pub(crate) const CLIO_USER_DIR_ENV: &str = "CLIO_USER_DIR";

/// Select the root for managed, potentially large desktop state.
///
/// A Windows user can deliberately choose a non-system drive in the NSIS
/// directory page. Keeping the runtime, model cache, workspace, and CTE arena
/// under that selected directory makes the choice real instead of installing
/// only the small shell there while silently filling C:. If the chosen install
/// directory is not writable (for example a machine-wide Program Files
/// install), fall back to Tauri's per-user data root.
pub(crate) fn prepare_managed_storage_root(
    resource_dir: &Path,
    app_local_data_dir: &Path,
) -> io::Result<PathBuf> {
    #[cfg(windows)]
    {
        let selected_drive_root = resource_dir.join("data");
        if fs::create_dir_all(&selected_drive_root).is_ok() {
            return Ok(selected_drive_root);
        }
    }

    fs::create_dir_all(app_local_data_dir)?;
    Ok(app_local_data_dir.to_path_buf())
}

/// Drop the `\\?\` verbatim prefix Tauri's Windows `resource_dir()` returns.
///
/// Every backend path (agent home, workspace, bundled runtime) is derived from
/// it. The clio-core client crashes on a verbatim agent home, and the same
/// folder spelled two ways reads as two homes to the agent.
pub(crate) fn plain_path(path: PathBuf) -> PathBuf {
    let Some(text) = path.to_str() else {
        return path;
    };
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{rest}"));
    }
    match text.strip_prefix(r"\\?\") {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
        _ => path,
    }
}

pub(crate) fn bundled_runtime_dir(resource_dir: &Path) -> Option<PathBuf> {
    let runtime = resource_dir.join("gact-runtime");
    runtime.is_dir().then_some(runtime)
}

pub(crate) fn model_cache_dir(app_cache_dir: &Path) -> PathBuf {
    app_cache_dir.join("huggingface")
}

pub(crate) fn desktop_workspace_dir(app_local_data_dir: &Path) -> PathBuf {
    app_local_data_dir.join("workspace")
}

pub(crate) fn prepare_desktop_workspace(app_local_data_dir: &Path) -> io::Result<PathBuf> {
    let workspace = desktop_workspace_dir(app_local_data_dir);
    fs::create_dir_all(&workspace)?;
    Ok(workspace)
}

pub(crate) fn desktop_user_dir(app_local_data_dir: &Path) -> PathBuf {
    let legacy = app_local_data_dir.join("clio-user");
    if legacy.exists() {
        legacy
    } else {
        app_local_data_dir.join("clio-agent")
    }
}

pub(crate) fn prepare_desktop_user_dir(app_local_data_dir: &Path) -> io::Result<PathBuf> {
    let user_dir = desktop_user_dir(app_local_data_dir);
    fs::create_dir_all(&user_dir)?;
    Ok(user_dir)
}

/// The env var that hands the desktop's agent store to CLIO, or `None` when the
/// operator already exported one (their choice then wins everywhere).
///
/// The backend and the upstream installer must both receive it: the installer
/// places its environment, migrates the store and prepares packages under the
/// agent home it is given, so without it a lite install prepared the default
/// home while the desktop ran its agent on this one.
pub(crate) fn agent_home_env(user_dir: &Path) -> Option<&'static str> {
    if std::env::var_os(CLIO_AGENT_HOME_ENV).is_some()
        || std::env::var_os(CLIO_USER_DIR_ENV).is_some()
    {
        return None;
    }
    // Keep the legacy layout until explicitly migrated. Fresh installs use the
    // product prefix and separated roles.
    Some(if user_dir.file_name().is_some_and(|n| n == "clio-user") {
        CLIO_USER_DIR_ENV
    } else {
        CLIO_AGENT_HOME_ENV
    })
}

/// Configure one persistent model cache for this OS user and packaged app.
///
/// Tauri's app cache directory is keyed by the bundle identifier, so the cache
/// survives upgrades without leaking into workspaces or the executable tree.
///
/// An operator who already exported `HF_HOME` has pointed this machine's model
/// downloads somewhere deliberate — a shared volume, a large disk, a cache
/// primed offline. Overwriting it would silently re-download tens of gigabytes
/// into the app's own cache, so a pre-existing value wins and the whole trio is
/// left alone: HF_HUB_CACHE and HF_XET_CACHE derive from HF_HOME, and mixing a
/// caller's root with our subdirectories would split one cache in two.
///
/// Returns the root now in effect, whether this call set it or found it.
///
/// Called from Tauri's `setup` hook, which runs on the main thread before the
/// supervisor's worker threads exist: `set_var` is only sound while this process
/// is still single-threaded, so it must not move later in boot.
pub(crate) fn install_model_cache_env(app_cache_dir: &Path) -> io::Result<PathBuf> {
    if let Some(existing) = std::env::var_os(HF_HOME_ENV).filter(|value| !value.is_empty()) {
        return Ok(PathBuf::from(existing));
    }
    let root = model_cache_dir(app_cache_dir);
    let hub = root.join("hub");
    let xet = root.join("xet");
    fs::create_dir_all(&hub)?;
    fs::create_dir_all(&xet)?;
    std::env::set_var(HF_HOME_ENV, &root);
    std::env::set_var(HF_HUB_CACHE_ENV, &hub);
    std::env::set_var(HF_XET_CACHE_ENV, &xet);
    Ok(root)
}

pub(crate) fn launcher_missing_message(err: &str) -> String {
    format!("sidecar launcher missing: {err}. Run `pnpm fetch-sidecar` and rebuild.")
}
