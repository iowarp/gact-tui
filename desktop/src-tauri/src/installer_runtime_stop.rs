//! Deterministic process stop for the installer's runtime directory swap (#I1).
//!
//! `runtime_pack::prepare_windows_runtime` renames `bundled-runtime` out of the
//! way and stages a fresh copy in its place. That rename fails with
//! `ERROR_ACCESS_DENIED` (raw OS error 5) or `ERROR_SHARING_VIOLATION` (32)
//! whenever anything still has a handle open under the directory — most
//! notably the shared clio-core runtime daemon, which
//! deliberately breaks away from our Job Object (see `supervisor_shutdown`)
//! so independent CLIO clients can keep using it after this one closes. A
//! user closing CLIO Desktop right before an update leaves that daemon
//! running as an orphan, still holding the very directory the installer is
//! about to replace.
//!
//! The NSIS hooks used to paper over this with a PowerShell one-liner (WMI
//! process enumeration + `Stop-Process -Force`) followed by a fixed
//! `Sleep 1500` — a guess, not a wait. This module replaces both: it finds
//! every CLIO-managed process whose executable lives under the install root
//! (via the same Toolhelp snapshot `supervisor_shutdown` already knows how to
//! walk, plus `QueryFullProcessImageNameW` for the full path WMI would have
//! given us), asks a managed daemon to stop cleanly first, then
//! terminates whatever remains and **waits on its handle** until it has
//! actually exited — never a fixed sleep. Callers are the `--prepare-runtime`
//! path (`runtime_pack.rs`) and the new `--stop-managed-runtime` installer
//! step that the NSIS hooks invoke in place of the old encoded PowerShell.

use std::path::Path;
use std::time::{Duration, Instant};

use crate::clio_core_daemon::is_any_daemon_image;

#[cfg(windows)]
use std::ffi::OsString;
#[cfg(windows)]
use std::os::windows::ffi::OsStringExt;
#[cfg(windows)]
use std::process::{Command, Stdio};

#[cfg(windows)]
use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0},
    System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, TerminateProcess, WaitForSingleObject,
        PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
    },
};

#[cfg(windows)]
use crate::supervisor_shutdown::{windows_process_snapshot, ProcessEntry, SYNCHRONIZE};

/// Executable names (case-insensitive) that belong to a CLIO-managed install,
/// besides the clio-core daemon ([`is_any_daemon_image`]). Mirrors the process
/// list the deleted PowerShell one-liner matched on — see
/// `installer-hooks.nsh`'s (now-removed) `CLIO_STOP_MANAGED_RUNTIME` encoded
/// command for the prior art.
const MANAGED_PROCESS_NAMES: &[&str] = &[
    "clio-desktop.exe",
    "clio-agent.exe",
    "gact-launcher.exe",
    "python.exe",
    "pythonw.exe",
    "uv.exe",
    "copilot-runtime.exe",
    "codex.exe",
    "node.exe",
    "soffice.bin",
    "soffice.exe",
];

/// How long a managed daemon gets to answer `stop` cleanly before this
/// sweep gives up and falls through to `TerminateProcess`. The daemon's own
/// clean-stop handshake (`clio_agent.arc.runtime_stop`) normally releases its
/// port within a few hundred ms; 1.5 s gives clean stop plenty of room without
/// stalling quit or reinstall for 5+ s when a daemon is wedged.
const CLEAN_STOP_TIMEOUT: Duration = Duration::from_millis(1_500);
/// Per-process cap on waiting for a terminated process to actually exit.
const TERMINATE_WAIT_TIMEOUT: Duration = Duration::from_secs(10);
/// Overall last-resort cap across every matched process, so one wedged
/// handle can never hang the installer step forever. The directory-swap
/// retry (`installer_dir_swap`) is the real backstop if anything survives
/// past this — this cap only bounds how long THIS sweep waits before handing
/// control back.
const OVERALL_CAP: Duration = Duration::from_secs(25);

/// One process this sweep found under the install root and tried to stop.
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, PartialEq, Eq)]
pub(crate) struct StoppedProcess {
    pub pid: u32,
    pub name: String,
    /// Whether it was confirmed to have exited (waited on its own handle),
    /// as opposed to `TerminateProcess` merely being requested.
    pub exited: bool,
}

/// Case-insensitive membership in [`MANAGED_PROCESS_NAMES`], or the daemon under any
/// name it has shipped under: the runtime an upgrade replaces may predate a rename.
pub(crate) fn is_managed_process_name(name: &str) -> bool {
    is_any_daemon_image(name)
        || MANAGED_PROCESS_NAMES
            .iter()
            .any(|candidate| candidate.eq_ignore_ascii_case(name))
}

/// Whether `candidate` (an absolute path) is `root` itself or lives below it.
///
/// Case-insensitive (Windows paths are), and a plain `starts_with` on the
/// lowercased strings is deliberately NOT enough on its own: `root` = `C:\A`
/// must not match `C:\AB\x.exe`, a sibling directory that merely shares `root`
/// as a *textual* prefix. The character right after the shared prefix must be
/// a path separator (or the paths must be exactly equal) for `candidate` to
/// actually be inside `root`.
pub(crate) fn path_is_under_root(candidate: &str, root: &str) -> bool {
    let candidate = candidate.trim_end_matches(['\\', '/']);
    let root = root.trim_end_matches(['\\', '/']);
    if root.is_empty() {
        return false;
    }
    // `Path::join` may mix separators (`D:\CLIO/data`), so compare with one.
    let candidate_lower = candidate.to_ascii_lowercase().replace('/', "\\");
    let root_lower = root.to_ascii_lowercase().replace('/', "\\");
    if candidate_lower == root_lower {
        return true;
    }
    match candidate_lower.strip_prefix(root_lower.as_str()) {
        Some(rest) => rest.starts_with('\\'),
        None => false,
    }
}

/// The managed agent homes below an install root (`sidecar_setup::desktop_user_dir`
/// under `prepare_managed_storage_root`'s `data`, current and legacy names).
///
/// A process still running from one of them when an update installs was
/// started detached on purpose: the agent's own children die with the desktop's
/// Job Object. Those are the person's relay servers and tunnels (an MCP
/// environment under the agent cache), which an update keeps open, exactly as a
/// restart does. The runtime the installer replaces lives in `bundled-runtime`,
/// outside these homes, so sparing them never keeps that directory busy.
pub(crate) fn agent_service_roots(root: &Path) -> Vec<String> {
    let data = root.join("data");
    ["clio-agent", "clio-user"]
        .iter()
        .map(|home| data.join(home).to_string_lossy().into_owned())
        .collect()
}

/// Whether a process belongs in the stop sweep: a CLIO-managed name, an image
/// under `root` but not under any `spared` root, and never the sweeping process
/// itself. The sweep runs inside `clio-desktop.exe --prepare-runtime` /
/// `--stop-managed-runtime`, which is itself a managed name under the install
/// root, so without the `own_pid` exclusion it terminates itself mid-install
/// (exit 1, no report written).
pub(crate) fn is_stop_target(
    pid: u32,
    name: &str,
    image_path: Option<&str>,
    root: &str,
    spared: &[String],
    own_pid: u32,
) -> bool {
    pid != own_pid
        && is_managed_process_name(name)
        && image_path.is_some_and(|path| {
            path_is_under_root(path, root)
                && !spared.iter().any(|kept| path_is_under_root(path, kept))
        })
}

/// Find every CLIO-managed process under `root`, ask a managed daemon
/// to stop cleanly, then terminate and wait out whatever is left.
///
/// Best-effort by design: a process that vanishes mid-sweep, or one whose
/// handle this process cannot open (foreign session, already gone), is simply
/// skipped rather than treated as a hard failure — the directory-swap retry
/// is what actually gates on the outcome, this is only the deterministic
/// first line of defense that replaces the old fixed `Sleep 1500`.
///
/// `keep_agent_services` spares the [`agent_service_roots`] (an update or
/// reinstall); an uninstall removes everything and passes `false`.
#[cfg(windows)]
pub(crate) fn stop_processes_under_root(
    root: &Path,
    keep_agent_services: bool,
) -> Vec<StoppedProcess> {
    stop_processes_under_root_with_options(root, keep_agent_services, true)
}

#[cfg(windows)]
fn stop_processes_under_root_with_options(
    root: &Path,
    keep_agent_services: bool,
    include_daemons: bool,
) -> Vec<StoppedProcess> {
    let root_str = root.to_string_lossy().into_owned();
    let spared = if keep_agent_services {
        agent_service_roots(root)
    } else {
        Vec::new()
    };
    let own_pid = std::process::id();
    let snapshot = windows_process_snapshot();
    let matches: Vec<ProcessEntry> = snapshot
        .into_iter()
        .filter(|process| {
            (include_daemons || !is_any_daemon_image(&process.name))
                && is_stop_target(
                    process.pid,
                    &process.name,
                    windows_full_image_path(process.pid).as_deref(),
                    &root_str,
                    &spared,
                    own_pid,
                )
        })
        .collect();

    // Ask any managed daemon to release the runtime cleanly before any
    // TerminateProcess: a clean `stop` lets clio-core close its RPC socket
    // and any open handles into the runtime tree on its own, exactly like an
    // ordinary last-client release (`clio_agent.arc.runtime_stop`).
    for process in &matches {
        if is_any_daemon_image(&process.name) {
            if let Some(exe_path) = windows_full_image_path(process.pid) {
                windows_try_clean_stop(Path::new(&exe_path));
            }
        }
    }

    let deadline = Instant::now() + OVERALL_CAP;
    matches
        .into_iter()
        .map(|process| {
            let remaining = deadline.saturating_duration_since(Instant::now());
            let wait_budget = remaining.min(TERMINATE_WAIT_TIMEOUT);
            let exited = windows_terminate_and_wait(process.pid, wait_budget);
            StoppedProcess {
                pid: process.pid,
                name: process.name,
                exited,
            }
        })
        .collect()
}

/// [`stop_processes_under_root`] plus stderr logging of what it found and
/// whether each match was confirmed to exit. Shared by the `--prepare-runtime`
/// path (`runtime_pack.rs`, right before it touches the runtime directory)
/// and the standalone `--stop-managed-runtime` installer step that the NSIS
/// hooks invoke ahead of an upgrade/uninstall — `label` distinguishes the two
/// call sites in the log.
///
/// Returns how many matched processes did not confirm their exit.
#[cfg(windows)]
pub(crate) fn stop_and_log(root: &Path, label: &str, keep_agent_services: bool) -> usize {
    stop_and_log_with_options(root, label, keep_agent_services, true)
}

/// Same as [`stop_and_log`], but skips clio-core daemon images so a desktop
/// quit never kills a daemon belonging to another home sharing the same
/// installed runtime binary (`release_idle_clio_core_daemon` already reaps
/// this home's daemon).
#[cfg(windows)]
pub(crate) fn stop_and_log_excluding_daemons(
    root: &Path,
    label: &str,
    keep_agent_services: bool,
) -> usize {
    stop_and_log_with_options(root, label, keep_agent_services, false)
}

#[cfg(windows)]
fn stop_and_log_with_options(
    root: &Path,
    label: &str,
    keep_agent_services: bool,
    include_daemons: bool,
) -> usize {
    let mut survivors = 0;
    for stopped in
        stop_processes_under_root_with_options(root, keep_agent_services, include_daemons)
    {
        if stopped.exited {
            eprintln!("[{label}] stopped {} (pid {})", stopped.name, stopped.pid);
        } else {
            survivors += 1;
            eprintln!(
                "[{label}] {} (pid {}) did not confirm exit within its wait budget; the \
                 directory-swap retry will handle any lock it still holds",
                stopped.name, stopped.pid
            );
        }
    }
    survivors
}

/// The full Win32 path (`QueryFullProcessImageNameW`) of a running process's
/// executable, or `None` when it has already exited or this process cannot
/// query it (a foreign session, insufficient rights) — either way, best
/// effort, matching the rest of this module.
///
/// `pub(crate)`: shared with `clio_core_daemon` (#D1), which resolves the
/// shared clio-core daemon's own exe path from its pidfile PID the same way
/// this sweep resolves a managed process's path from a Toolhelp snapshot
/// entry — one Win32 FFI wrapper, not two.
#[cfg(windows)]
pub(crate) fn windows_full_image_path(pid: u32) -> Option<String> {
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle.is_null() {
        return None;
    }
    let mut buffer = [0_u16; 1024];
    let mut size = buffer.len() as u32;
    let ok = unsafe {
        QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, buffer.as_mut_ptr(), &mut size)
    };
    unsafe {
        CloseHandle(handle);
    }
    if ok == 0 {
        return None;
    }
    Some(
        OsString::from_wide(&buffer[..size as usize])
            .to_string_lossy()
            .into_owned(),
    )
}

/// Spawn `<exe_path> stop` and give it [`CLEAN_STOP_TIMEOUT`] to finish. Purely
/// best-effort: any failure (the helper cannot start, exits non-zero, or does
/// not finish in time) just falls through to the hard-terminate step below —
/// this is an optimization to avoid a needless TerminateProcess, not a
/// required step.
///
/// `pub(crate)`: shared with `clio_core_daemon` (#D1)'s quit-time and
/// startup-orphan release, which asks the exact same daemon for the
/// exact same clean `stop` before ever falling back to a hard kill.
#[cfg(windows)]
pub(crate) fn windows_try_clean_stop(exe_path: &Path) {
    windows_try_clean_stop_with_config(exe_path, None);
}

#[cfg(windows)]
pub(crate) fn windows_try_clean_stop_with_config(exe_path: &Path, config_path: Option<&Path>) {
    let Some(bin_dir) = exe_path.parent() else {
        return;
    };
    let mut command = Command::new(exe_path);
    command
        .arg("stop")
        .current_dir(bin_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(config) = config_path {
        command.env("CLIO_SERVER_CONF", config);
    }
    let Ok(mut child) = command.spawn() else {
        return;
    };
    let deadline = Instant::now() + CLEAN_STOP_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => return,
            Ok(None) if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                return;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(50)),
            Err(_) => return,
        }
    }
}

/// `TerminateProcess`, then actually wait on the handle (`WaitForSingleObject`)
/// rather than assume the call took effect immediately — `TerminateProcess`
/// only *requests* termination; the target still needs time to unwind and
/// release its open handles into the directory this sweep exists to free up.
/// Returns whether the process was confirmed to exit within `timeout`.
///
/// `pub(crate)`: shared with `clio_core_daemon` (#D1)'s hard-kill fallback
/// when the clean `stop` above doesn't confirm in time.
#[cfg(windows)]
pub(crate) fn windows_terminate_and_wait(pid: u32, timeout: Duration) -> bool {
    let handle: HANDLE = unsafe { OpenProcess(PROCESS_TERMINATE | SYNCHRONIZE, 0, pid) };
    if handle.is_null() {
        // Cannot open it at all -- most likely already gone.
        return true;
    }
    unsafe {
        TerminateProcess(handle, 1);
    }
    let millis = u32::try_from(timeout.as_millis()).unwrap_or(u32::MAX);
    let result = unsafe { WaitForSingleObject(handle, millis) };
    unsafe {
        CloseHandle(handle);
    }
    result == WAIT_OBJECT_0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn managed_process_names_match_case_insensitively() {
        let daemon = crate::clio_core_daemon::bundled_daemon_executable();
        assert!(is_managed_process_name(&format!("{daemon}.exe")));
        assert!(is_managed_process_name("Clio-Desktop.exe"));
        assert!(is_managed_process_name("python.EXE"));
        assert!(!is_managed_process_name("notepad.exe"));
        assert!(!is_managed_process_name(daemon));
    }

    #[test]
    fn stop_sweep_never_targets_the_sweeping_process() {
        let root = r"C:\Users\u\AppData\Local\CLIO Desktop";
        let exe = r"C:\Users\u\AppData\Local\CLIO Desktop\clio-desktop.exe";
        // The installer helper is clio-desktop.exe under the root: excluded.
        assert!(!is_stop_target(42, "clio-desktop.exe", Some(exe), root, &[], 42));
        // Another clio-desktop.exe under the root (the running app) is a target.
        assert!(is_stop_target(7, "clio-desktop.exe", Some(exe), root, &[], 42));
        // Outside the root, an unmanaged name, or an unreadable image: not targets.
        assert!(!is_stop_target(
            7,
            "clio-desktop.exe",
            Some(r"D:\other\clio-desktop.exe"),
            root,
            &[],
            42
        ));
        assert!(!is_stop_target(7, "notepad.exe", Some(exe), root, &[], 42));
        assert!(!is_stop_target(7, "clio-desktop.exe", None, root, &[], 42));
    }

    #[test]
    fn an_update_sweep_spares_the_agent_home_but_not_the_runtime() {
        let root = r"D:\CLIO";
        let spared = agent_service_roots(Path::new(root));
        let relay = r"D:\CLIO\data\clio-agent\cache\mcp-project-envs\server-1\Scripts\python.exe";
        let legacy = r"D:\CLIO\data\clio-user\cache\mcp-project-envs\server-1\Scripts\python.exe";
        let runtime = r"D:\CLIO\data\bundled-runtime\gact-runtime\python\python.exe";
        assert!(!is_stop_target(7, "python.exe", Some(relay), root, &spared, 42));
        assert!(!is_stop_target(7, "python.exe", Some(legacy), root, &spared, 42));
        assert!(is_stop_target(7, "python.exe", Some(runtime), root, &spared, 42));
        // An uninstall spares nothing.
        assert!(is_stop_target(7, "python.exe", Some(relay), root, &[], 42));
    }

    #[test]
    fn path_under_root_matches_the_root_itself() {
        assert!(path_is_under_root(r"C:\CLIO Desktop", r"C:\CLIO Desktop"));
        assert!(path_is_under_root(r"C:\CLIO Desktop\", r"C:\CLIO Desktop"));
    }

    #[test]
    fn path_under_root_matches_nested_files_case_insensitively() {
        assert!(path_is_under_root(
            r"c:\clio desktop\data\bundled-runtime\gact-runtime\python\lib\site-packages\iowarp_core\bin\clio-core-daemon.exe",
            r"C:\CLIO Desktop"
        ));
    }

    #[test]
    fn path_under_root_rejects_a_sibling_that_shares_a_textual_prefix() {
        // "bundled-runtime2" must not be treated as inside "bundled-runtime".
        assert!(!path_is_under_root(
            r"C:\CLIO Desktop\data\bundled-runtime2\x.exe",
            r"C:\CLIO Desktop\data\bundled-runtime"
        ));
        // Same hazard one level up: "CLIO Desktop Beta" vs "CLIO Desktop".
        assert!(!path_is_under_root(
            r"C:\CLIO Desktop Beta\clio-desktop.exe",
            r"C:\CLIO Desktop"
        ));
    }

    #[test]
    fn path_under_root_rejects_an_unrelated_path() {
        assert!(!path_is_under_root(
            r"C:\Windows\System32\python.exe",
            r"C:\CLIO Desktop"
        ));
    }

    #[test]
    fn path_under_root_rejects_an_empty_root() {
        assert!(!path_is_under_root(r"C:\CLIO Desktop\x.exe", ""));
    }
}
