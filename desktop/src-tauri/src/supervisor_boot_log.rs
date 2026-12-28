//! Persisted boot-log transcript shared across the lifecycle.
//!
//! Captures each boot/install/repair attempt to a single truncate-on-start
//! file so a boot failure's "Open logs" reveals only the latest run; the
//! supervisor's `AppHandle`-less worker threads append through it.

use std::{
    fs::{self, File, OpenOptions},
    io::Write,
    path::PathBuf,
    sync::Mutex,
};
use tauri::AppHandle;

/// Filename of the persisted boot log under the app log dir. The
/// boot-failure card's "Open logs" button reveals THIS file. It is
/// truncated at the start of every boot/install/repair so it always
/// reflects the most recent attempt (not an ever-growing transcript).
const BOOT_LOG_FILENAME: &str = "backend-boot.log";

/// Process-wide path of the persisted boot log. Set once at startup by
/// [`init_boot_log`] (which has the `AppHandle` needed to resolve the OS
/// log dir) and read by the streaming/spawn paths — which run on worker
/// threads with no `AppHandle` in scope. `None` until init runs (e.g. in
/// unit tests that never call `init_boot_log`), in which case logging is a
/// silent no-op rather than a panic.
static BOOT_LOG_PATH: Mutex<Option<PathBuf>> = Mutex::new(None);

/// Resolve + remember the persisted boot-log path from the Tauri app log
/// dir, creating the directory if needed. Called once during `setup` so the
/// supervisor's worker threads (which hold no `AppHandle`) can append to it
/// via [`boot_log_line`] / [`open_boot_log`]. Returns the resolved path so
/// the caller can log it. Best-effort: a failure to create the dir leaves
/// the path unset (logging no-ops) rather than blocking boot.
pub fn init_boot_log<R: tauri::Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    use tauri::Manager;
    let dir = app.path().app_log_dir().ok()?;
    if fs::create_dir_all(&dir).is_err() {
        return None;
    }
    let path = dir.join(BOOT_LOG_FILENAME);
    if let Ok(mut g) = BOOT_LOG_PATH.lock() {
        *g = Some(path.clone());
    }
    Some(path)
}

/// The persisted boot-log path, if [`init_boot_log`] has run.
pub(crate) fn boot_log_path() -> Option<PathBuf> {
    BOOT_LOG_PATH.lock().ok().and_then(|g| g.clone())
}

#[cfg(test)]
pub(crate) fn set_boot_log_path_for_test(path: Option<PathBuf>) {
    if let Ok(mut g) = BOOT_LOG_PATH.lock() {
        *g = path;
    }
}

/// Current boot-transcript size, used as a monotone startup-progress marker.
pub(crate) fn boot_log_size() -> Option<u64> {
    fs::metadata(boot_log_path()?)
        .ok()
        .map(|metadata| metadata.len())
}

/// Truncate the boot log so the next attempt starts a fresh transcript.
/// Writes a header line with the supplied phase label, followed on macOS by
/// how the app's PATH was resolved. No-op when the path is unset (tests) or
/// the file can't be opened.
pub(crate) fn reset_boot_log(phase: &str) {
    if crate::quit_lifecycle::is_quit_started() {
        return;
    }
    let Some(path) = boot_log_path() else { return };
    if let Ok(mut f) = File::create(&path) {
        let _ = writeln!(f, "=== backend {phase} log ===");
        #[cfg(target_os = "macos")]
        if let Some(note) = crate::login_path::outcome() {
            let _ = writeln!(f, "{note}");
        }
    }
}

/// Append one line to the persisted boot log (best-effort; never panics,
/// never blocks boot on an I/O error). Used by the spawn path and the
/// install/repair streamers so a failed boot leaves a re-openable log.
pub(crate) fn boot_log_line(line: &str) {
    let Some(path) = boot_log_path() else { return };
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&path) {
        let _ = writeln!(f, "{line}");
    }
}

/// Read the full persisted boot-log transcript, for inline display + copy in
/// the boot-failure card. Returns a friendly error string (never panics) when
/// the path is unset (tests) or the file cannot be read.
pub(crate) fn read_boot_log() -> Result<String, String> {
    let path = boot_log_path().ok_or_else(|| "boot log path is not initialized".to_string())?;
    if !path.is_file() {
        return Err(format!("boot log not found at {}", path.display()));
    }
    fs::read_to_string(&path).map_err(|e| format!("read boot log {}: {e}", path.display()))
}
