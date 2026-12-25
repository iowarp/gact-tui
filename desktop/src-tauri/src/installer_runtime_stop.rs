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

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;
use std::time::{Duration, Instant};

use crate::clio_core_daemon::is_any_daemon_image;
use crate::supervisor_shutdown::ProcessEntry;

#[cfg(windows)]
use std::ffi::OsString;
#[cfg(windows)]
use std::os::windows::ffi::OsStringExt;
#[cfg(windows)]
use std::os::windows::process::CommandExt;
#[cfg(windows)]
use std::process::{Command, Stdio};

#[cfg(windows)]
use windows_sys::Win32::{
    Foundation::{CloseHandle, GetLastError, HANDLE},
    System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    },
};

#[cfg(windows)]
use crate::supervisor_boot_log::boot_log_line;
#[cfg(windows)]
use crate::supervisor_shutdown::{
    windows_process_snapshot, windows_terminate_handle, windows_wait_handle,
    WindowsHandleWaitOutcome, WindowsTerminateOutcome, WINDOWS_TERMINATE_WAIT_ACCESS,
};

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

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
    pub state: &'static str,
    pub wait_ms: u128,
    pub error: Option<u32>,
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

/// Compute the set of PIDs belonging to independent live CLIO clients so a
/// desktop-quit sweep under a shared installed runtime never terminates
/// another client (CLI, script, or second Desktop) or its children.
///
/// Includes every PID in `live_client_pids`, every descendant beneath them in
/// `snapshot`, and any direct managed ancestor chain (such as a Python venv
/// shim, `clio-agent.exe` launcher, or second `clio-desktop.exe`) above them.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn protected_client_pids(
    snapshot: &[ProcessEntry],
    live_client_pids: &[u32],
) -> HashSet<u32> {
    if live_client_pids.is_empty() {
        return HashSet::new();
    }
    let mut by_parent: HashMap<u32, Vec<u32>> = HashMap::new();
    let mut by_pid: HashMap<u32, &ProcessEntry> = HashMap::new();
    for entry in snapshot {
        by_parent.entry(entry.parent_pid).or_default().push(entry.pid);
        by_pid.insert(entry.pid, entry);
    }

    let mut protected: HashSet<u32> = HashSet::new();
    let mut queue: VecDeque<u32> = VecDeque::new();
    for &pid in live_client_pids {
        if protected.insert(pid) {
            queue.push_back(pid);
        }
    }
    while let Some(pid) = queue.pop_front() {
        for &child in by_parent.get(&pid).into_iter().flatten() {
            if protected.insert(child) {
                queue.push_back(child);
            }
        }
    }
    for &pid in live_client_pids {
        let mut current = by_pid.get(&pid).map(|entry| entry.parent_pid);
        while let Some(parent_pid) = current {
            let Some(parent_entry) = by_pid.get(&parent_pid) else {
                break;
            };
            if !is_managed_process_name(&parent_entry.name) || !protected.insert(parent_pid) {
                break;
            }
            current = Some(parent_entry.parent_pid);
        }
    }
    protected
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
    stop_processes_under_root_with_options(root, keep_agent_services, true, &[])
}

#[cfg(windows)]
fn stop_processes_under_root_with_options(
    root: &Path,
    keep_agent_services: bool,
    include_daemons: bool,
    live_client_pids: &[u32],
) -> Vec<StoppedProcess> {
    let root_str = root.to_string_lossy().into_owned();
    let spared = if keep_agent_services {
        agent_service_roots(root)
    } else {
        Vec::new()
    };
    let own_pid = std::process::id();
    let snapshot = windows_process_snapshot();
    let protected = protected_client_pids(&snapshot, live_client_pids);
    let matches: Vec<ProcessEntry> = snapshot
        .into_iter()
        .filter(|process| {
            if protected.contains(&process.pid)
                || (!include_daemons && is_any_daemon_image(&process.name))
            {
                return false;
            }
            if !is_stop_target(
                process.pid,
                &process.name,
                windows_full_image_path(process.pid).as_deref(),
                &root_str,
                &spared,
                own_pid,
            ) {
                return false;
            }
            if !include_daemons
                && crate::clio_core_registry::is_live_daemon_log_pump(process.pid, &process.name)
            {
                boot_log_line(&format!(
                    "[desktop-quit] sparing live daemon log pump {} (pid {}) during runtime sweep",
                    process.name, process.pid
                ));
                return false;
            }
            true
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
            let outcome = windows_terminate_and_wait_detailed(process.pid, wait_budget);
            StoppedProcess {
                pid: process.pid,
                name: process.name,
                exited: outcome.exited,
                state: outcome.state,
                wait_ms: outcome.wait_ms,
                error: outcome.error,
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
    stop_and_log_with_options(root, label, keep_agent_services, true, &[])
}

/// Same as [`stop_and_log`], but skips clio-core daemon images and any
/// independent registered live clients (plus their process subtrees and
/// managed ancestors) so a desktop quit never kills another client or daemon
/// sharing the same installed runtime binary.
#[cfg(windows)]
pub(crate) fn stop_and_log_excluding_daemons_and_clients(
    root: &Path,
    label: &str,
    keep_agent_services: bool,
    live_client_pids: &[u32],
) -> usize {
    if !live_client_pids.is_empty() {
        boot_log_line(&format!(
            "[{label}] sparing independent registered client pid(s) {live_client_pids:?} during runtime sweep"
        ));
    }
    stop_and_log_with_options(root, label, keep_agent_services, false, live_client_pids)
}

#[cfg(windows)]
fn stop_and_log_with_options(
    root: &Path,
    label: &str,
    keep_agent_services: bool,
    include_daemons: bool,
    live_client_pids: &[u32],
) -> usize {
    let mut survivors = 0;
    for stopped in stop_processes_under_root_with_options(
        root,
        keep_agent_services,
        include_daemons,
        live_client_pids,
    ) {
        if stopped.exited {
            let line = format!(
                "[{label}] stopped {} (pid {}, state={}, wait_ms={})",
                stopped.name, stopped.pid, stopped.state, stopped.wait_ms
            );
            eprintln!("{line}");
            boot_log_line(&line);
        } else {
            survivors += 1;
            let err_suffix = stopped
                .error
                .map(|err| format!(", win32_err={err}"))
                .unwrap_or_default();
            let line = format!(
                "[{label}] {} (pid {}, state={}, wait_ms={}{err_suffix}) did not confirm exit \
                 within its wait budget; the directory-swap retry will handle any lock it still holds",
                stopped.name, stopped.pid, stopped.state, stopped.wait_ms
            );
            eprintln!("{line}");
            boot_log_line(&line);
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
    windows_try_clean_stop_inner(exe_path, config_path, None);
}

/// Spawn `<exe_path> stop` targeting a specific daemon PID and stop waiting on
/// the stop helper the moment the target daemon itself has confirmed exit —
/// Windows `clio-run.exe stop` helpers can linger past daemon exit, so waiting
/// out the helper wastes up to `CLEAN_STOP_TIMEOUT` after the daemon is already
/// dead.
#[cfg(windows)]
pub(crate) fn windows_try_clean_stop_for_daemon(
    exe_path: &Path,
    config_path: Option<&Path>,
    daemon_pid: u32,
    daemon_created_at: Option<f64>,
) {
    windows_try_clean_stop_inner(exe_path, config_path, Some((daemon_pid, daemon_created_at)));
}

#[cfg(windows)]
fn windows_try_clean_stop_inner(
    exe_path: &Path,
    config_path: Option<&Path>,
    target_daemon: Option<(u32, Option<f64>)>,
) {
    let Some(bin_dir) = exe_path.parent() else {
        return;
    };
    let mut command = Command::new(exe_path);
    command
        .arg("stop")
        .current_dir(bin_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW);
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
            Ok(None) => {
                let daemon_already_gone = target_daemon.is_some_and(|(pid, created_at)| {
                    !crate::clio_core_registry::pid_is_alive(pid, created_at)
                });
                if daemon_already_gone || Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return;
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(_) => return,
        }
    }
}

#[cfg(windows)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct TerminateWaitResult {
    exited: bool,
    state: &'static str,
    wait_ms: u128,
    error: Option<u32>,
}

#[cfg(windows)]
fn open_process_error_means_already_gone(win32_err: u32) -> bool {
    const ERROR_INVALID_PARAMETER: u32 = 87;
    win32_err == ERROR_INVALID_PARAMETER
}

#[cfg(windows)]
fn bounded_wait_millis(timeout: Duration) -> u32 {
    // Clamp below `u32::MAX` (`INFINITE`) so a large duration can never turn
    // into an unbounded `WaitForSingleObject` wait.
    timeout
        .as_millis()
        .min(u128::from(u32::MAX - 1)) as u32
}

#[cfg(windows)]
fn windows_terminate_and_wait_detailed(pid: u32, timeout: Duration) -> TerminateWaitResult {
    let handle: HANDLE = unsafe { OpenProcess(WINDOWS_TERMINATE_WAIT_ACCESS, 0, pid) };
    if handle.is_null() {
        let err = unsafe { GetLastError() };
        if open_process_error_means_already_gone(err) {
            return TerminateWaitResult {
                exited: true,
                state: "already_exited",
                wait_ms: 0,
                error: None,
            };
        }
        boot_log_line(&format!(
            "[runtime-stop] OpenProcess failed (pid={pid}, win32_err={err}); \
             treating process as unconfirmed"
        ));
        return TerminateWaitResult {
            exited: false,
            state: "open_failed",
            wait_ms: 0,
            error: Some(err),
        };
    }

    let term_outcome = windows_terminate_handle(handle);
    let result = match term_outcome {
        WindowsTerminateOutcome::AlreadyExited => TerminateWaitResult {
            exited: true,
            state: "already_exited",
            wait_ms: 0,
            error: None,
        },
        WindowsTerminateOutcome::Failed(err) => {
            boot_log_line(&format!(
                "[runtime-stop] TerminateProcess failed (pid={pid}, win32_err={err})"
            ));
            TerminateWaitResult {
                exited: false,
                state: "terminate_failed",
                wait_ms: 0,
                error: Some(err),
            }
        }
        WindowsTerminateOutcome::Terminated | WindowsTerminateOutcome::AlreadyTerminating => {
            let state = if matches!(term_outcome, WindowsTerminateOutcome::AlreadyTerminating) {
                "already_terminating"
            } else {
                "terminated"
            };
            let wait_started = Instant::now();
            let millis = bounded_wait_millis(timeout);
            match windows_wait_handle(handle, millis) {
                WindowsHandleWaitOutcome::Exited => TerminateWaitResult {
                    exited: true,
                    state,
                    wait_ms: wait_started.elapsed().as_millis(),
                    error: None,
                },
                WindowsHandleWaitOutcome::StillRunning => TerminateWaitResult {
                    exited: false,
                    state,
                    wait_ms: wait_started.elapsed().as_millis(),
                    error: None,
                },
                WindowsHandleWaitOutcome::WaitFailed(err) => {
                    boot_log_line(&format!(
                        "[runtime-stop] WaitForSingleObject failed (pid={pid}, win32_err={err})"
                    ));
                    TerminateWaitResult {
                        exited: false,
                        state: "wait_failed",
                        wait_ms: wait_started.elapsed().as_millis(),
                        error: Some(err),
                    }
                }
            }
        }
    };
    unsafe {
        CloseHandle(handle);
    }
    result
}

/// `TerminateProcess`, then actually wait on the handle (`WaitForSingleObject`)
/// rather than assume the call took effect immediately — `TerminateProcess`
/// only *requests* termination; the target still needs time to unwind and
/// release its open handles into the directory this sweep exists to free up.
/// Returns whether the process was confirmed to exit within `timeout`.
///
/// Fails closed on `OpenProcess` errors other than `ERROR_INVALID_PARAMETER`
/// (87, nonexistent PID), `TerminateProcess` failures, and `WAIT_FAILED`.
///
/// `pub(crate)`: shared with `clio_core_daemon` (#D1)'s hard-kill fallback
/// when the clean `stop` above doesn't confirm in time.
#[cfg(windows)]
pub(crate) fn windows_terminate_and_wait(pid: u32, timeout: Duration) -> bool {
    windows_terminate_and_wait_detailed(pid, timeout).exited
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protected_client_pids_spares_independent_client_subtree_and_managed_ancestors() {
        let snapshot = vec![
            ProcessEntry {
                name: "explorer.exe".into(),
                parent_pid: 1,
                pid: 10,
            },
            ProcessEntry {
                name: "clio-agent.exe".into(),
                parent_pid: 10,
                pid: 100,
            },
            ProcessEntry {
                name: "python.exe".into(),
                parent_pid: 100,
                pid: 200,
            },
            ProcessEntry {
                name: "python.exe".into(),
                parent_pid: 200,
                pid: 300,
            },
            ProcessEntry {
                name: "soffice.bin".into(),
                parent_pid: 10,
                pid: 999,
            },
        ];

        let protected = protected_client_pids(&snapshot, &[200]);

        assert!(protected.contains(&200));
        assert!(protected.contains(&300));
        assert!(protected.contains(&100));
        assert!(!protected.contains(&10));
        assert!(!protected.contains(&999));
    }

    #[cfg(windows)]
    #[test]
    fn open_process_errors_fail_closed_except_invalid_parameter() {
        const ERROR_ACCESS_DENIED: u32 = 5;
        const ERROR_INVALID_PARAMETER: u32 = 87;

        assert!(open_process_error_means_already_gone(
            ERROR_INVALID_PARAMETER
        ));
        assert!(!open_process_error_means_already_gone(ERROR_ACCESS_DENIED));
        assert!(!open_process_error_means_already_gone(0));
        assert_eq!(bounded_wait_millis(Duration::MAX), u32::MAX - 1);
    }

    #[cfg(windows)]
    #[test]
    fn windows_terminate_and_wait_confirms_real_exit_and_nonexistent_pid() {
        let mut child = Command::new("ping.exe")
            .args(["127.0.0.1", "-n", "30"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .expect("spawn ping sleeper");
        let pid = child.id();

        let outcome = windows_terminate_and_wait_detailed(pid, Duration::from_secs(5));
        assert!(outcome.exited, "expected confirmed exit, got {outcome:?}");
        assert_eq!(outcome.state, "terminated");
        assert_eq!(outcome.error, None);
        let _ = child.wait();

        let after_exit = windows_terminate_and_wait_detailed(pid, Duration::from_secs(1));
        assert!(
            after_exit.exited && after_exit.state == "already_exited",
            "expected already_exited after handle reaped, got {after_exit:?}"
        );
    }
}
