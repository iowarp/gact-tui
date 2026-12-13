use serde::Serialize;
use std::sync::{Arc, Mutex};

/// Tauri event names for the streamed install. The frontend subscribes to
/// these on the `needs_install` -> auto-install transition.
pub(crate) const EVT_INSTALL_PROGRESS: &str = "clio:install-progress";
pub(crate) const EVT_INSTALL_DONE: &str = "clio:install-done";
pub(crate) const EVT_INSTALL_FAILED: &str = "clio:install-failed";

/// How many trailing log lines to ship in the `clio:install-failed` payload
/// so the error card can show the tail without the whole transcript.
pub(crate) const INSTALL_FAILURE_TAIL_LINES: usize = 30;

#[derive(Clone, Serialize)]
pub(crate) struct InstallProgress {
    pub(crate) line: String,
}

#[derive(Clone, Serialize)]
pub(crate) struct InstallFailed {
    /// Process exit code, or `None` when the installer couldn't be launched
    /// / waited on at all.
    pub(crate) code: Option<i32>,
    /// The last ~30 lines of combined stdout/stderr.
    pub(crate) tail: String,
}

pub(crate) type InstallRecentLines = Arc<Mutex<Vec<String>>>;

/// Record one progress line in the shared failure-tail ring buffer.
pub(crate) fn record_recent_line(recent: &InstallRecentLines, line: String) {
    let mut buf = crate::supervisor_state::lock_recover(recent);
    buf.push(line);
    // Keep enough slack that readers can request the latest tail without
    // retaining an unbounded install transcript in memory.
    if buf.len() > INSTALL_FAILURE_TAIL_LINES * 2 {
        let drop = buf.len() - INSTALL_FAILURE_TAIL_LINES;
        buf.drain(0..drop);
    }
}

/// Join the last [`INSTALL_FAILURE_TAIL_LINES`] recorded lines into one
/// string for the `clio:install-failed` payload.
pub(crate) fn tail_of(recent: &InstallRecentLines) -> String {
    let buf = crate::supervisor_state::lock_recover(recent);
    let start = buf.len().saturating_sub(INSTALL_FAILURE_TAIL_LINES);
    buf[start..].join("\n")
}
