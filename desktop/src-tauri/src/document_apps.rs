//! Discover file handlers from the desktop's associations, never from an Office allowlist.
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::Path;
use tauri::Manager;
#[cfg(target_os = "windows")]
#[path = "document_apps_windows.rs"]
mod platform;
#[cfg(target_os = "macos")]
#[path = "document_apps_macos.rs"]
mod platform;
#[cfg(target_os = "linux")]
#[path = "document_apps_linux.rs"]
mod platform;

/// A named handler registered with the operating system for a file type.
#[derive(Clone, Debug, Serialize)]
pub struct DocumentApplication {
    pub id: String,
    pub name: String,
    pub is_default: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon_data_url: Option<String>,
}

/// Read associations off the UI thread without launching an application.
#[tauri::command]
pub async fn document_applications(
    app: tauri::AppHandle,
    name: String,
    mime_type: String,
) -> Result<Vec<DocumentApplication>, String> {
    let applications =
        crate::blocking_command::off_main(move || discover(&name, &mime_type)).await?;
    #[cfg(target_os = "linux")]
    return Ok(platform::attach_icons(app, applications).await);
    #[cfg(not(target_os = "linux"))]
    {
        let _ = app;
        Ok(applications)
    }
}

/// Keep app icons local, raster-only and bounded; missing icons do not hide valid handlers.
fn png_data_url(bytes: &[u8]) -> Option<String> {
    if bytes.len() > 2 * 1024 * 1024 || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return None;
    }
    Some(format!("data:image/png;base64,{}", STANDARD.encode(bytes)))
}

/// File types whose system handler runs the file as a program or script on at
/// least one desktop OS: Windows (cmd, Windows Script Host, mshta, PowerShell,
/// installers, shortcuts), macOS (Terminal, Script Editor, installers, bundles)
/// and Linux (desktop entries, shell scripts, AppImages), plus interpreters that
/// register for their scripts. A file the model or a repository wrote must not
/// be one double-click from running, so these types get no system application;
/// "Reveal in folder" still works.
const PROGRAM_EXTENSIONS: &[&str] = &[
    // Windows
    "bat",
    "cmd",
    "com",
    "exe",
    "msi",
    "msp",
    "mst",
    "scr",
    "pif",
    "cpl",
    "hta",
    "js",
    "jse",
    "vbs",
    "vbe",
    "vb",
    "wsf",
    "wsh",
    "wsc",
    "ws",
    "ps1",
    "psm1",
    "psd1",
    "ps1xml",
    "psc1",
    "lnk",
    "url",
    "scf",
    "reg",
    "inf",
    "msc",
    "gadget",
    "application",
    "appref-ms",
    "appx",
    "appxbundle",
    "msix",
    "msixbundle",
    "chm",
    "diagcab",
    "settingcontent-ms",
    "library-ms",
    "search-ms",
    "xbap",
    "jar",
    "jnlp",
    // macOS
    "app",
    "command",
    "tool",
    "terminal",
    "scpt",
    "scptd",
    "applescript",
    "workflow",
    "action",
    "pkg",
    "mpkg",
    "dmg",
    "fileloc",
    "inetloc",
    "webloc",
    // Linux and Unix
    "desktop",
    "sh",
    "bash",
    "zsh",
    "csh",
    "ksh",
    "fish",
    "run",
    "appimage",
    "bin",
    "out",
    // Interpreted scripts that interpreters register to run
    "py",
    "pyw",
    "pyc",
    "pyz",
    "rb",
    "pl",
    "php",
    "lua",
    "tcl",
];

/// Whether a file of this (lower-case) extension is run, not shown, by its system handler.
pub(crate) fn is_program_extension(extension: &str) -> bool {
    PROGRAM_EXTENSIONS.contains(&extension)
}

/// Return unique named handlers, with the operating system's default first.
///
/// Program and script types get none (see [`PROGRAM_EXTENSIONS`]).
pub(crate) fn discover(name: &str, mime_type: &str) -> Result<Vec<DocumentApplication>, String> {
    let extension = extension(name)?;
    if is_program_extension(&extension) {
        return Ok(Vec::new());
    }
    let mut applications = platform::discover(&extension, mime_type)?;
    applications.retain(|app| !app.id.is_empty() && !app.name.trim().is_empty());
    applications.sort_by_key(|app| (!app.is_default, app.name.to_lowercase(), app.id.clone()));
    let mut ids = std::collections::HashSet::new();
    applications.retain(|app| ids.insert(app.id.clone()));
    Ok(applications)
}

/// Only invoke a handler rediscovered for this exact extension at launch time.
pub fn open_in(application: &str, path: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Err("The file is no longer available.".into());
    }
    let extension = extension(&path.to_string_lossy())?;
    if is_program_extension(&extension) {
        return Err(format!(
            "Program and script files (.{extension}) are not opened in a system application. \
             Use Reveal in folder to find the file."
        ));
    }
    platform::open_in(application, path, &extension)
}

/// Materialize an uploaded or remote file on this desktop before invoking its handler.
#[tauri::command]
pub async fn open_file_bytes(
    app: tauri::AppHandle,
    name: String,
    bytes: Vec<u8>,
    application: String,
) -> Result<String, String> {
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?;
    crate::blocking_command::off_main(move || {
        open_file_bytes_in(&root, &name, &bytes, &application)
    })
    .await
}

/// Reveal a confined desktop copy without requiring an associated application.
#[tauri::command]
pub async fn reveal_file_bytes(
    app: tauri::AppHandle,
    name: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let root = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?;
    crate::blocking_command::off_main(move || reveal_file_bytes_in(&root, &name, &bytes)).await
}

pub(crate) fn open_file_bytes_in(
    root: &Path,
    name: &str,
    bytes: &[u8],
    application: &str,
) -> Result<String, String> {
    use_staged_file(root, name, bytes, |path| open_in(application, path))
}

pub(crate) fn reveal_file_bytes_in(
    root: &Path,
    name: &str,
    bytes: &[u8],
) -> Result<String, String> {
    use_staged_file(root, name, bytes, crate::file_reveal::reveal_in_os)
}

fn use_staged_file(
    root: &Path,
    name: &str,
    bytes: &[u8],
    action: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<String, String> {
    let (path, created) = stage_file(root, name, bytes)?;
    if let Err(error) = action(&path) {
        // Never remove a pre-existing copy (or a user's edits) when launching fails.
        if created {
            let _ = std::fs::remove_file(&path);
            if let Some(parent) = path.parent() {
                let _ = std::fs::remove_dir(parent);
            }
        }
        return Err(error);
    }
    Ok(path.display().to_string())
}

fn stage_file(root: &Path, name: &str, bytes: &[u8]) -> Result<(std::path::PathBuf, bool), String> {
    if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', ':', '\0']) {
        return Err("Opening a file requires a plain filename.".into());
    }
    let key = hex::encode(Sha256::digest(bytes));
    let mut directory = root.join("open-in").join(key);
    let existing = directory.join(name);
    if existing.is_file() && std::fs::read(&existing).is_ok_and(|content| content == bytes) {
        return Ok((existing, false));
    }
    // Opening again must not overwrite local edits. Unchanged files reuse their copy.
    if directory.exists() {
        directory = root
            .join("open-in")
            .join(format!("{:016x}", rand::random::<u64>()));
    }
    std::fs::create_dir_all(root.join("open-in"))
        .and_then(|_| std::fs::create_dir(&directory))
        .map_err(|error| format!("Prepare the desktop copy: {error}"))?;
    let file = directory.join(name);
    if let Err(error) = std::fs::write(&file, bytes) {
        let _ = std::fs::remove_dir(&directory);
        return Err(format!("Save the desktop copy: {error}"));
    }
    Ok((file, true))
}

fn extension(name: &str) -> Result<String, String> {
    if name.contains('\0') {
        return Err("The filename contains a null character.".into());
    }
    // A service can use another OS's path separator. Only the suffix is used for lookup.
    let filename = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let suffix = filename
        .rsplit_once('.')
        .map(|(_, suffix)| suffix)
        .unwrap_or("");
    if suffix.len() > 64 || suffix.chars().any(|ch| ch.is_control()) {
        return Err("The file extension is invalid.".into());
    }
    Ok(suffix.to_lowercase())
}
