//! Shutdown: the final stage of the sidecar lifecycle.
//!
//! Reaps the launcher and its sidecar descendants as a process tree
//! (SIGTERM-then-SIGKILL grace, with a poll for the process GROUP to empty
//! out on Unix; a pinned-handle + live-re-walk union + `TerminateProcess` on
//! Windows) so spawned clio-agent processes don't leak when the app exits or
//! restarts.
//!
//! The PID-reuse defense here (pinning a held `OpenProcess` handle per
//! descendant, gating every kill on its creation time) is Windows-only.
//! Unix signals the whole process GROUP by id (`kill(-pgid, ...)`), which
//! has no equivalent per-PID identity-confusion hazard: a reused PID that
//! joined a DIFFERENT process group cannot receive a signal aimed at ours.

use std::{
    collections::{HashMap, HashSet, VecDeque},
    process::Child,
    thread,
    time::{Duration, Instant},
};

#[cfg(windows)]
use std::{os::windows::io::AsRawHandle, path::PathBuf};

#[cfg(windows)]
use windows_sys::Win32::{
    Foundation::{
        CloseHandle, GetLastError, FILETIME, HANDLE, INVALID_HANDLE_VALUE, WAIT_FAILED,
        WAIT_OBJECT_0, WAIT_TIMEOUT,
    },
    System::{
        Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        },
        Threading::{
            GetExitCodeProcess, GetProcessTimes, OpenProcess, TerminateProcess,
            WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE,
        },
    },
};

use crate::clio_core_daemon::is_bundled_daemon_image;
use crate::supervisor_boot_log::boot_log_line;
use crate::supervisor_types::BackendHandle;

/// Grace period between SIGTERM (or graceful kill on Windows) and SIGKILL.
const SHUTDOWN_GRACE: Duration = Duration::from_secs(3);
/// A graceful GACT shutdown normally unwinds in <1 s. Cap the wait tightly so
/// Desktop quit stops the whole process tree promptly and an immediate
/// reinstall/update never finds files locked for 30-60+ s.
const GRACEFUL_SHUTDOWN_STALL: Duration = Duration::from_secs(3);
/// Once the launcher itself has exited on Windows, allow at most this long for
/// straggler descendants to finish exiting before force-reaping them.
#[cfg(windows)]
const POST_LAUNCHER_STRAGGLER_GRACE: Duration = Duration::from_millis(200);
/// Per-handle wait after `TerminateProcess` so Windows releases every file lock
/// before quit returns.
#[cfg(windows)]
const TERMINATE_HANDLE_WAIT_MS: u32 = 2_000;
/// How long the Unix path polls for the process GROUP to empty out after
/// SIGTERM before escalating to SIGKILL. Longer than `SHUTDOWN_GRACE` (which
/// only waits for the launcher itself) because a worker trapping SIGTERM to
/// flush state needs a real chance to exit on its own.
#[cfg(unix)]
const UNIX_GROUP_EMPTY_TIMEOUT: Duration = Duration::from_secs(5);

/// SYNCHRONIZE (0x00100000): a standard Windows access right reused across
/// object types. windows-sys only exposes a generated constant for it under
/// `Storage::FileSystem` even though it is valid on a process handle too
/// (MSDN "Standard Access Rights") — defined locally rather than pulling in
/// an unrelated crate feature for one constant. `pub(crate)` so
/// `installer_runtime_stop` (the installer's own process-under-root sweep,
/// #I1) can wait on the handles it opens without redefining this constant a
/// second time.
#[cfg(windows)]
pub(crate) const SYNCHRONIZE: u32 = 0x0010_0000;

/// Access mask for querying creation time / image path and waiting on real
/// kernel process-handle completion (`WaitForSingleObject`).
#[cfg(windows)]
const WINDOWS_QUERY_WAIT_ACCESS: u32 = PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE;

/// Access mask for pinning a descendant that may also need `TerminateProcess`.
#[cfg(windows)]
pub(crate) const WINDOWS_TERMINATE_WAIT_ACCESS: u32 =
    PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE;

#[cfg(windows)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum WindowsHandleWaitOutcome {
    Exited,
    StillRunning,
    WaitFailed(u32),
}

#[cfg(windows)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum WindowsTerminateOutcome {
    AlreadyExited,
    /// `TerminateProcess` returned `ERROR_ACCESS_DENIED` on a handle opened with
    /// `PROCESS_TERMINATE`, AND `GetExitCodeProcess` confirmed the kernel already
    /// recorded a non-`STILL_ACTIVE` exit status (`STATUS_PROCESS_IS_TERMINATING`
    /// during `ExitProcess` kernel rundown), while `WaitForSingleObject(0)` is
    /// still unsignaled. Callers MUST still wait for `WAIT_OBJECT_0` completion.
    AlreadyTerminating,
    Terminated,
    Failed(u32),
}

/// A single process observed in a process-tree snapshot: just enough
/// parent/child linkage plus the executable name to walk descendants and
/// spare the clio-core daemon.
///
/// Platform-independent and pure, so [`owned_descendants_by_age`] walks a
/// snapshot rather than the live process tree.
/// Only the Windows kill path constructs these outside tests today — see
/// `menu.rs` for the same `cfg_attr` idiom used for the same reason.
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ProcessEntry {
    pub name: String,
    pub parent_pid: u32,
    pub pid: u32,
}

/// Walk `snapshot` breadth-first from one running `root`, collecting every
/// descendant except the clio-core daemon and anything beneath it (see
/// [`is_bundled_daemon_image`]), and following a parent→child link only
/// when the child was created no earlier than that parent.
///
/// Windows never clears a dead process's PID from its children's
/// `parent_pid`, so once that PID is reused — for example by our launcher —
/// an unrelated, older process (observed: a `git fsmonitor--daemon` started
/// the day before) still names it as parent. A real child cannot be older
/// than its parent, so the age check drops exactly those stale links and
/// everything beneath them.
///
/// `open` receives the child PID and any inherited `scope` tag from its
/// parent (used on Windows to propagate a `runtime_log_pump.py`'s daemon
/// `--pidfile` down to its child `conhost.exe`) and resolves that PID to the
/// caller's held handle, creation time, and scope tag for that subtree; `None`
/// means it is already gone.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn owned_descendants_by_age_scoped<P, S: Clone>(
    snapshot: &[ProcessEntry],
    root: u32,
    root_created_at: u64,
    mut open: impl FnMut(u32, Option<S>) -> Option<(P, u64, Option<S>)>,
) -> Vec<P> {
    let mut by_parent: HashMap<u32, Vec<&ProcessEntry>> = HashMap::new();
    for process in snapshot {
        by_parent
            .entry(process.parent_pid)
            .or_default()
            .push(process);
    }
    let mut queue: VecDeque<(u32, u64, Option<S>)> = VecDeque::from([(root, root_created_at, None)]);
    let mut visited: HashSet<u32> = HashSet::from([root]);
    let mut descendants = Vec::new();
    while let Some((parent, parent_created_at, parent_scope)) = queue.pop_front() {
        for process in by_parent.get(&parent).into_iter().flatten() {
            if is_bundled_daemon_image(&process.name) || visited.contains(&process.pid) {
                continue;
            }
            let Some((opened, created_at, scope)) = open(process.pid, parent_scope.clone()) else {
                continue;
            };
            if created_at < parent_created_at {
                continue;
            }
            visited.insert(process.pid);
            descendants.push(opened);
            queue.push_back((process.pid, created_at, scope));
        }
    }
    descendants
}

#[allow(dead_code)]
pub(crate) fn owned_descendants_by_age<P>(
    snapshot: &[ProcessEntry],
    root: u32,
    root_created_at: u64,
    mut open: impl FnMut(u32) -> Option<(P, u64)>,
) -> Vec<P> {
    owned_descendants_by_age_scoped(snapshot, root, root_created_at, |pid, _: Option<()>| {
        open(pid).map(|(opened, created_at)| (opened, created_at, None))
    })
}

/// A shutdown-time kill candidate together with the identity data needed to
/// decide whether it is safe to kill: its own creation time, gated against
/// the launcher's, so a PID that a `parent_pid` field merely appears to
/// match — because it was reused, or because Windows never invalidates a
/// dead process's stale `parent_pid` record — is never treated as ours.
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct KillCandidate {
    pub pid: u32,
    pub created_at: u64,
}

/// Pure decision: which candidate PIDs are safe to kill.
///
/// `pinned` are descendants discovered by walking the PRE-DRAIN snapshot
/// (taken before the graceful wait, while everything — including any
/// intermediate that later exits — was still alive) and pinned with a held
/// `OpenProcess` handle for the whole wait; that handle blocks PID reuse for
/// exactly the PIDs we care about, which is the only way to still target a
/// grandchild whose intermediate parent has since exited. `live_walk` are
/// descendants found by re-walking a FRESH snapshot at kill time, which
/// catches anything spawned after the pre-drain snapshot but carries no
/// pin — a reused PID could slip in here.
///
/// Every candidate, pinned or not, is gated the same way: its own creation
/// time must be no earlier than `launcher_created_at`, since nothing in our
/// tree can have been created before the launcher itself started. This is
/// what catches BOTH a reused live-walk PID and a pre-existing orphan whose
/// stale `parent_pid` field happens to collide with the launcher's
/// (possibly also reused) PID — the latter can appear in `pinned` too, since
/// the pre-drain walk uses the same `parent_pid` matching.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn kill_candidates(
    pinned: &[KillCandidate],
    live_walk: &[KillCandidate],
    launcher_created_at: u64,
) -> Vec<u32> {
    let mut targets: Vec<u32> = Vec::new();
    for candidate in pinned.iter().chain(live_walk.iter()) {
        if candidate.created_at >= launcher_created_at && !targets.contains(&candidate.pid) {
            targets.push(candidate.pid);
        }
    }
    targets
}

struct GracefulShutdownOutcome {
    accepted: bool,
    status: Option<u16>,
    error: Option<String>,
    elapsed: Duration,
}

/// Format `(pid, image_name)` pairs in deterministic ascending PID order,
/// deduplicating by PID so boot logs clearly distinguish launcher, agent,
/// MCP/child, and console processes.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn format_process_list(mut entries: Vec<(u32, String)>) -> String {
    entries.sort_unstable_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    entries.dedup_by_key(|entry| entry.0);
    entries
        .into_iter()
        .map(|(pid, name)| {
            if name.is_empty() {
                pid.to_string()
            } else {
                format!("{pid}:{name}")
            }
        })
        .collect::<Vec<_>>()
        .join(", ")
}

/// Ask an owned GACT server to unwind gracefully before forcing its process
/// tree down.
///
/// A normal interpreter exit runs the shared clio-core last-client cleanup;
/// force-killing the agent skips that hook and leaks the detached daemon.
///
/// Takes the endpoint pieces directly (not a [`BackendHandle`]) so it is
/// testable against a local stub listener without constructing one.
fn request_graceful_shutdown(base_url: &str, bearer_token: &str) -> GracefulShutdownOutcome {
    let started = Instant::now();
    if base_url.is_empty() || bearer_token.is_empty() {
        return GracefulShutdownOutcome {
            accepted: false,
            status: None,
            error: Some("missing backend endpoint or token".to_string()),
            elapsed: started.elapsed(),
        };
    }
    let endpoint = format!("{}/v1/desktop/shutdown", base_url.trim_end_matches('/'));
    let authorization = format!("Bearer {bearer_token}");
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(2))
        .timeout_read(Duration::from_secs(2))
        .build();
    match agent
        .post(&endpoint)
        .set("Authorization", &authorization)
        .call()
    {
        Ok(response) => {
            let status = response.status();
            GracefulShutdownOutcome {
                accepted: matches!(status, 200 | 202),
                status: Some(status),
                error: None,
                elapsed: started.elapsed(),
            }
        }
        Err(ureq::Error::Status(code, _)) => GracefulShutdownOutcome {
            accepted: false,
            status: Some(code),
            error: Some(format!("HTTP {code}")),
            elapsed: started.elapsed(),
        },
        Err(error) => GracefulShutdownOutcome {
            accepted: false,
            status: None,
            error: Some(error.to_string()),
            elapsed: started.elapsed(),
        },
    }
}

/// Summary of a managed sidecar shutdown so immediate Windows callers do not
/// log an unqualified clean-teardown summary when the launcher exited non-zero,
/// had unavailable exit status, or required forced escalation.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) enum ShutdownOutcome {
    NoChild,
    Clean,
    LauncherNonZero {
        exit_code: Option<i32>,
        after_straggler_drain: bool,
    },
    LauncherStatusUnavailable {
        after_straggler_drain: bool,
    },
    Escalated {
        path: &'static str,
    },
}

#[cfg(windows)]
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum WindowsLauncherExit {
    Success,
    NonZero(Option<i32>),
    Unavailable(String),
}

#[cfg(windows)]
impl WindowsLauncherExit {
    fn is_clean(&self) -> bool {
        matches!(self, Self::Success)
    }

    fn log_field(&self) -> String {
        match self {
            Self::Success => "launcher_exit_code=0".to_string(),
            Self::NonZero(Some(code)) => format!("launcher_exit_code={code}"),
            Self::NonZero(None) => "launcher_exit_code=nonzero_unknown".to_string(),
            Self::Unavailable(reason) => {
                format!("launcher_exit_status=unavailable, launcher_exit_error={reason:?}")
            }
        }
    }

    fn summary_phrase(&self) -> String {
        match self {
            Self::Success => "exited cleanly (exit_code=0)".to_string(),
            Self::NonZero(Some(code)) => {
                format!("exited with non-zero status (exit_code={code})")
            }
            Self::NonZero(None) => "exited with non-zero status (exit_code=unknown)".to_string(),
            Self::Unavailable(reason) => format!("exited with unavailable status ({reason})"),
        }
    }
}

#[cfg(windows)]
fn classify_windows_launcher_exit(
    result: std::io::Result<Option<std::process::ExitStatus>>,
) -> WindowsLauncherExit {
    match result {
        Ok(Some(status)) if status.success() => WindowsLauncherExit::Success,
        Ok(Some(status)) => WindowsLauncherExit::NonZero(status.code()),
        Ok(None) => WindowsLauncherExit::Unavailable(
            "try_wait returned None after handle signaled".to_string(),
        ),
        Err(err) => WindowsLauncherExit::Unavailable(format!("try_wait failed: {err}")),
    }
}

#[cfg(windows)]
fn format_windows_graceful_exit_log(
    exit: &WindowsLauncherExit,
    launcher_pid: u32,
    launcher_exit_ms: u128,
    total_ms: u128,
    spared_suffix: &str,
    after_straggler_drain: bool,
) -> (ShutdownOutcome, String) {
    let drain_phrase = if after_straggler_drain {
        " after straggler drain"
    } else {
        ""
    };
    let field = exit.log_field();
    match exit {
        WindowsLauncherExit::Success => (
            ShutdownOutcome::Clean,
            format!(
                "supervisor_shutdown: completed cleanly{drain_phrase} \
                 (path=graceful, launcher_pid={launcher_pid}, {field}, \
                 launcher_exit_ms={launcher_exit_ms}, total_ms={total_ms}, \
                 forced=0{spared_suffix})"
            ),
        ),
        WindowsLauncherExit::NonZero(code) => {
            let path = if after_straggler_drain {
                "graceful_launcher_nonzero_after_straggler_drain"
            } else {
                "graceful_launcher_nonzero"
            };
            (
                ShutdownOutcome::LauncherNonZero {
                    exit_code: *code,
                    after_straggler_drain,
                },
                format!(
                    "[supervisor_shutdown] graceful shutdown exited with non-zero launcher \
                     status{drain_phrase} (path={path}, launcher_pid={launcher_pid}, {field}, \
                     launcher_exit_ms={launcher_exit_ms}, total_ms={total_ms}, \
                     forced=0{spared_suffix})"
                ),
            )
        }
        WindowsLauncherExit::Unavailable(_) => {
            let path = if after_straggler_drain {
                "graceful_launcher_status_unavailable_after_straggler_drain"
            } else {
                "graceful_launcher_status_unavailable"
            };
            (
                ShutdownOutcome::LauncherStatusUnavailable {
                    after_straggler_drain,
                },
                format!(
                    "[supervisor_shutdown] graceful shutdown exited with unavailable launcher \
                     status{drain_phrase} (path={path}, launcher_pid={launcher_pid}, {field}, \
                     launcher_exit_ms={launcher_exit_ms}, total_ms={total_ms}, \
                     forced=0{spared_suffix})"
                ),
            )
        }
    }
}

#[cfg(windows)]
fn report_windows_graceful_exit(
    exit: &WindowsLauncherExit,
    launcher_pid: u32,
    launcher_exit_ms: u128,
    total_ms: u128,
    spared_suffix: &str,
    after_straggler_drain: bool,
) -> ShutdownOutcome {
    let (outcome, message) = format_windows_graceful_exit_log(
        exit,
        launcher_pid,
        launcher_exit_ms,
        total_ms,
        spared_suffix,
        after_straggler_drain,
    );
    if !exit.is_clean() {
        eprintln!("{message}");
    }
    boot_log_line(&message);
    outcome
}

/// Best-effort reap of the launcher and any sidecar descendants.
///
/// The launcher can spawn the real `clio-agent-gact` process underneath it.
/// Reaping just the direct child leaks that grandchild on some platforms, so
/// shutdown targets the process tree/group before waiting for the launcher.
pub(crate) fn reap_owned_child_tree(mut child: Child, handle: &BackendHandle) -> ShutdownOutcome {
    reap_child_tree_with_shutdown(&mut child, Some(handle))
}

fn reap_child_tree_with_shutdown(
    child: &mut Child,
    handle: Option<&BackendHandle>,
) -> ShutdownOutcome {
    let shutdown_started = Instant::now();
    let launcher_pid = child.id();

    // Windows: capture the launcher's own creation time and pin the
    // PRE-DRAIN descendant topology — BEFORE the graceful wait, while
    // everything is still alive — for the whole rest of this call. See the
    // `kill_candidates` doc comment for why both pieces exist.
    //
    // Read off the ALREADY-HELD `Child` handle (never a fresh
    // OpenProcess-by-PID): `child` is the exact process object we spawned,
    // so there is no PID-reuse gap to guard against here, unlike every
    // other creation-time read in this module. `None` means the read
    // failed (see the Windows kill block below for how that degrades the
    // gate rather than silently disabling it).
    #[cfg(windows)]
    let launcher_created_at = windows_handle_created_at(child.as_raw_handle() as HANDLE);
    // Without the launcher's creation time, its own links stay unchecked
    // (deeper links are still age-checked), as before.
    #[cfg(windows)]
    let pinned: Vec<PinnedProcess> = windows_owned_tree(
        launcher_pid,
        launcher_created_at.unwrap_or(0),
        WINDOWS_TERMINATE_WAIT_ACCESS,
    );

    let graceful_outcome = handle.map(|h| request_graceful_shutdown(&h.url, &h.bearer_token));
    let graceful_requested = graceful_outcome.as_ref().is_some_and(|o| o.accepted);
    match &graceful_outcome {
        Some(outcome) if outcome.accepted => {
            boot_log_line(&format!(
                "supervisor_shutdown: POST /v1/desktop/shutdown accepted \
                 (launcher_pid={launcher_pid}, status={}, request_ms={})",
                outcome.status.unwrap_or(0),
                outcome.elapsed.as_millis()
            ));
        }
        Some(outcome) => {
            boot_log_line(&format!(
                "supervisor_shutdown: POST /v1/desktop/shutdown rejected/failed \
                 (launcher_pid={launcher_pid}, status={:?}, error={}, request_ms={}); \
                 escalating to process-tree termination",
                outcome.status,
                outcome.error.as_deref().unwrap_or("none"),
                outcome.elapsed.as_millis()
            ));
        }
        None => {}
    }

    #[cfg(windows)]
    let mut launcher_already_exited = false;
    #[cfg(windows)]
    let mut windows_launcher_exit: Option<WindowsLauncherExit> = None;
    #[cfg(windows)]
    let mut escalation_path = if graceful_requested {
        "stalled_force_killed"
    } else {
        "unrequested_force_killed"
    };

    if graceful_requested {
        let deadline = Instant::now() + GRACEFUL_SHUTDOWN_STALL;
        #[cfg(windows)]
        {
            // Wait directly on the launcher's process handle instead of
            // sleeping in 100ms polling steps so clean shutdown completes the
            // exact millisecond the launcher exits while still enforcing the
            // strict 3s stall cap.
            let remaining_ms = deadline
                .saturating_duration_since(Instant::now())
                .as_millis()
                .min(u128::from(u32::MAX - 1)) as u32;
            let launcher_wait = windows_wait_handle(child.as_raw_handle() as HANDLE, remaining_ms);
            let launcher_exit = match launcher_wait {
                WindowsHandleWaitOutcome::Exited => {
                    Some(classify_windows_launcher_exit(child.try_wait()))
                }
                WindowsHandleWaitOutcome::StillRunning => None,
                WindowsHandleWaitOutcome::WaitFailed(err) => {
                    boot_log_line(&format!(
                        "[supervisor_shutdown] launcher handle wait failed \
                         (launcher_pid={launcher_pid}, win32_err={err}); \
                         treating launcher as still running"
                    ));
                    None
                }
            };
            let launcher_exit_ms = shutdown_started.elapsed().as_millis();
            if let Some(exit) = launcher_exit {
                launcher_already_exited = true;
                windows_launcher_exit = Some(exit.clone());
                if windows_everything_gone(&pinned, launcher_pid, launcher_created_at.unwrap_or(0))
                {
                    let spared = windows_spared_daemon_helpers_summary(
                        &pinned,
                        launcher_pid,
                        launcher_created_at.unwrap_or(0),
                    );
                    let spared_suffix = if spared.is_empty() {
                        String::new()
                    } else {
                        format!(", spared_daemon_helpers=[{spared}]")
                    };
                    return report_windows_graceful_exit(
                        &exit,
                        launcher_pid,
                        launcher_exit_ms,
                        shutdown_started.elapsed().as_millis(),
                        &spared_suffix,
                        false,
                    );
                }
                let straggler_deadline = Instant::now() + POST_LAUNCHER_STRAGGLER_GRACE;
                windows_wait_for_pinned_exit(&pinned, straggler_deadline);
                if windows_everything_gone(&pinned, launcher_pid, launcher_created_at.unwrap_or(0))
                {
                    let spared = windows_spared_daemon_helpers_summary(
                        &pinned,
                        launcher_pid,
                        launcher_created_at.unwrap_or(0),
                    );
                    let spared_suffix = if spared.is_empty() {
                        String::new()
                    } else {
                        format!(", spared_daemon_helpers=[{spared}]")
                    };
                    return report_windows_graceful_exit(
                        &exit,
                        launcher_pid,
                        launcher_exit_ms,
                        shutdown_started.elapsed().as_millis(),
                        &spared_suffix,
                        true,
                    );
                }
                let surviving = windows_surviving_descendants_summary(
                    &pinned,
                    launcher_pid,
                    launcher_created_at.unwrap_or(0),
                );
                let message = format!(
                    "[supervisor_shutdown] launcher {} after {launcher_exit_ms}ms \
                     (launcher_pid={launcher_pid}), {} straggler descendants remained after \
                     {POST_LAUNCHER_STRAGGLER_GRACE:?}: [{surviving}]; force-reaping stragglers",
                    exit.summary_phrase(),
                    if exit.is_clean() { "but" } else { "and" },
                );
                eprintln!("{message}");
                boot_log_line(&message);
                escalation_path = match &exit {
                    WindowsLauncherExit::Success => "launcher_exited_stragglers_reaped",
                    WindowsLauncherExit::NonZero(_) => "launcher_nonzero_stragglers_reaped",
                    WindowsLauncherExit::Unavailable(_) => {
                        "launcher_status_unavailable_stragglers_reaped"
                    }
                };
            } else {
                let surviving = windows_surviving_descendants_summary(
                    &pinned,
                    launcher_pid,
                    launcher_created_at.unwrap_or(0),
                );
                let message = format!(
                    "[supervisor_shutdown] graceful shutdown stalled after \
                     {GRACEFUL_SHUTDOWN_STALL:?}; launcher_pid={launcher_pid}; \
                     launcher exited: false; descendants still running: [{surviving}]"
                );
                eprintln!("{message}");
                boot_log_line(&message);
                escalation_path = "stalled_force_killed";
            }
        }
        #[cfg(not(windows))]
        loop {
            let launcher_exited = matches!(child.try_wait(), Ok(Some(_)));
            if launcher_exited {
                // R2: the old code returned here without ever signaling the
                // process group, so a graceful shutdown that let the
                // launcher exit on its own could leak detached stdio MCP
                // children left behind in that group. Always signal it — a
                // no-op once it's already empty — before returning.
                #[cfg(unix)]
                {
                    terminate_process_group(launcher_pid, libc::SIGTERM);
                    boot_log_line(&format!(
                        "supervisor_shutdown: completed cleanly \
                         (path=graceful, launcher_pid={launcher_pid}, total_ms={}, forced=0)",
                        shutdown_started.elapsed().as_millis()
                    ));
                    return ShutdownOutcome::Clean;
                }
                #[cfg(not(any(windows, unix)))]
                return ShutdownOutcome::Clean;
            }
            if Instant::now() >= deadline {
                boot_log_line(&format!(
                    "[supervisor_shutdown] graceful shutdown stalled after \
                     {GRACEFUL_SHUTDOWN_STALL:?}; launcher_pid={launcher_pid}; \
                     launcher exited: false"
                ));
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
    }

    // Windows: union the pinned pre-drain descendants (still alive, still
    // identity-verified by the held handle) with a fresh live re-walk (for
    // anything spawned since the pre-drain snapshot), then gate every kill
    // on creation time — see `kill_candidates`. `owned_descendants_by_age`
    // already spares the daemon's subtree, so this cannot corrupt independent
    // CLIO clients sharing that host-global daemon.
    #[cfg(windows)]
    {
        let pinned_candidates: Vec<KillCandidate> = pinned
            .iter()
            .filter(|p| windows_handle_is_alive(p.handle) && !pinned_is_spared_daemon_helper(p))
            .map(|p| KillCandidate {
                pid: p.pid,
                created_at: p.created_at,
            })
            .collect();

        // `launcher_created_at` gates every candidate below — see
        // `kill_candidates`. When it could not be read, the live walk is
        // skipped entirely: a live-walk PID carries no identity pin of its
        // own, so without the creation-time gate there is nothing left to
        // tell a real descendant from a reused PID (silently defaulting the
        // gate to "always pass" would be exactly the silent-fallback bug
        // this module exists to avoid). The pinned set stays safe to kill
        // either way — each entry is terminated through the exact handle
        // captured at pre-drain pin time, never re-resolved by PID.
        let (targets, live_pinned): (Vec<u32>, Vec<PinnedProcess>) = match launcher_created_at {
            Some(created_at) => {
                // Opened ONCE per live-walk PID with TERMINATE +
                // QUERY_LIMITED_INFORMATION + SYNCHRONIZE and held through the
                // kill and handle wait below, so creation-time verification,
                // liveness check, termination, and completion wait all act on
                // the SAME handle — never a second OpenProcess-by-PID race.
                let live_pinned: Vec<PinnedProcess> = windows_owned_tree(
                    child.id(),
                    created_at,
                    WINDOWS_TERMINATE_WAIT_ACCESS,
                );
                let live_candidates: Vec<KillCandidate> = live_pinned
                    .iter()
                    .filter(|p| {
                        windows_handle_is_alive(p.handle) && !pinned_is_spared_daemon_helper(p)
                    })
                    .map(|p| KillCandidate {
                        pid: p.pid,
                        created_at: p.created_at,
                    })
                    .collect();
                let mut targets = kill_candidates(&pinned_candidates, &live_candidates, created_at);
                targets.sort_unstable();
                (targets, live_pinned)
            }
            None => {
                eprintln!(
                    "[supervisor_shutdown] could not read the launcher's own creation time; \
                     the creation-time gate is unavailable this shutdown — killing only the \
                     pre-drain pinned descendants (identity-verified via their held handles), \
                     the fresh live-walk set is skipped"
                );
                let mut targets: Vec<u32> = pinned_candidates.iter().map(|c| c.pid).collect();
                targets.sort_unstable();
                (targets, Vec::new())
            }
        };

        // Reverse-numeric order is a cheap best-effort bias toward killing
        // deeper descendants first (PIDs tend to increase with spawn order,
        // NOT a guaranteed topological/tree order — Windows recycles PIDs,
        // so this can be wrong). It only reduces, never eliminates,
        // transient "parent already gone" noise; every target is killed
        // regardless of order, so correctness never depends on it.
        let mut terminated_handles: Vec<(u32, String, HANDLE)> = Vec::new();
        let mut forced_attempted: usize = 0;
        let mut forced_succeeded: usize = 0;
        let mut forced_failed: usize = 0;
        let mut already_exited_before_kill: usize = 0;
        let mut already_terminating_before_kill: usize = 0;
        let mut forced_pids: Vec<(u32, String)> = Vec::new();
        let mut already_terminating_pids: Vec<(u32, String)> = Vec::new();
        let mut failed_kills: Vec<String> = Vec::new();

        for pid in targets.into_iter().rev() {
            // Terminate through the ALREADY-HELD handle — either the one
            // pinned at the top of this function or the one opened for the
            // live walk above — guaranteed to be the exact process object
            // identified, never a fresh OpenProcess-by-PID race against a
            // PID reused in the meantime.
            let pinned_target = pinned
                .iter()
                .find(|p| p.pid == pid)
                .or_else(|| live_pinned.iter().find(|p| p.pid == pid));
            match pinned_target {
                Some(proc_ref) => match windows_terminate_handle(proc_ref.handle) {
                    WindowsTerminateOutcome::AlreadyExited => {
                        already_exited_before_kill += 1;
                    }
                    WindowsTerminateOutcome::AlreadyTerminating => {
                        already_terminating_before_kill += 1;
                        already_terminating_pids.push((pid, proc_ref.name.clone()));
                        terminated_handles.push((pid, proc_ref.name.clone(), proc_ref.handle));
                    }
                    WindowsTerminateOutcome::Terminated => {
                        forced_attempted += 1;
                        forced_succeeded += 1;
                        forced_pids.push((pid, proc_ref.name.clone()));
                        terminated_handles.push((pid, proc_ref.name.clone(), proc_ref.handle));
                    }
                    WindowsTerminateOutcome::Failed(err) => {
                        forced_attempted += 1;
                        forced_failed += 1;
                        failed_kills.push(format!("{pid}:{}:err={err}", proc_ref.name));
                        terminated_handles.push((pid, proc_ref.name.clone(), proc_ref.handle));
                    }
                },
                None => match windows_terminate_pid_checked(pid) {
                    WindowsTerminateOutcome::AlreadyExited => {
                        already_exited_before_kill += 1;
                    }
                    WindowsTerminateOutcome::AlreadyTerminating => {
                        already_terminating_before_kill += 1;
                        already_terminating_pids.push((pid, String::new()));
                    }
                    WindowsTerminateOutcome::Terminated => {
                        forced_attempted += 1;
                        forced_succeeded += 1;
                        forced_pids.push((pid, String::new()));
                    }
                    WindowsTerminateOutcome::Failed(err) => {
                        forced_attempted += 1;
                        forced_failed += 1;
                        failed_kills.push(format!("{pid}:err={err}"));
                    }
                },
            }
        }

        let mut launcher_kill_attempted = false;
        let mut launcher_killed = false;
        let mut launcher_kill_failed = false;
        if !launcher_already_exited {
            let launcher_handle = child.as_raw_handle() as HANDLE;
            match windows_terminate_handle(launcher_handle) {
                WindowsTerminateOutcome::AlreadyExited => {
                    windows_launcher_exit = Some(classify_windows_launcher_exit(child.try_wait()));
                    launcher_already_exited = true;
                }
                WindowsTerminateOutcome::AlreadyTerminating => {
                    already_terminating_before_kill += 1;
                    already_terminating_pids.push((launcher_pid, "launcher".to_string()));
                    terminated_handles.push((
                        launcher_pid,
                        "launcher".to_string(),
                        launcher_handle,
                    ));
                }
                WindowsTerminateOutcome::Terminated => {
                    launcher_kill_attempted = true;
                    launcher_killed = true;
                    terminated_handles.push((
                        launcher_pid,
                        "launcher".to_string(),
                        launcher_handle,
                    ));
                }
                WindowsTerminateOutcome::Failed(err) => {
                    launcher_kill_attempted = true;
                    launcher_kill_failed = true;
                    failed_kills.push(format!("{launcher_pid}:launcher:err={err}"));
                    terminated_handles.push((
                        launcher_pid,
                        "launcher".to_string(),
                        launcher_handle,
                    ));
                }
            }
        }

        // Wait for every terminated descendant handle AND the launcher/server
        // `child` itself so Windows actually finishes tearing down every
        // process (including the GACT server registered in
        // `clio-runtime.clients`) and releases all file locks before quit
        // proceeds to `release_idle_clio_core_daemon`.
        let wait_started = Instant::now();
        let wait_deadline = wait_started + Duration::from_millis(u64::from(TERMINATE_HANDLE_WAIT_MS));
        let mut handle_wait_incomplete: usize = 0;
        let mut handle_wait_failed: usize = 0;
        let mut incomplete_pids: Vec<(u32, String)> = Vec::new();
        for (pid, name, h) in terminated_handles {
            let remaining_ms = wait_deadline
                .saturating_duration_since(Instant::now())
                .as_millis()
                .min(u128::from(TERMINATE_HANDLE_WAIT_MS)) as u32;
            match windows_wait_handle(h, remaining_ms) {
                WindowsHandleWaitOutcome::Exited => {}
                WindowsHandleWaitOutcome::StillRunning => {
                    handle_wait_incomplete += 1;
                    incomplete_pids.push((pid, name.clone()));
                    boot_log_line(&format!(
                        "[supervisor_shutdown] post-terminate handle still unsignaled after \
                         {TERMINATE_HANDLE_WAIT_MS}ms (pid={pid}, image={name})"
                    ));
                }
                WindowsHandleWaitOutcome::WaitFailed(err) => {
                    handle_wait_failed += 1;
                    boot_log_line(&format!(
                        "[supervisor_shutdown] post-terminate WaitForSingleObject failed \
                         (pid={pid}, image={name}, win32_err={err})"
                    ));
                }
            }
        }
        let _ = child.try_wait();
        let forced_pids_summary = format_process_list(forced_pids);
        let already_terminating_suffix = if already_terminating_pids.is_empty() {
            String::new()
        } else {
            format!(
                ", already_terminating_pids=[{}]",
                format_process_list(already_terminating_pids)
            )
        };
        let incomplete_suffix = if incomplete_pids.is_empty() {
            String::new()
        } else {
            format!(
                ", handle_wait_incomplete_pids=[{}]",
                format_process_list(incomplete_pids)
            )
        };
        let failed_suffix = if failed_kills.is_empty() {
            String::new()
        } else {
            format!(", forced_failures=[{}]", failed_kills.join(", "))
        };
        let launcher_exit_suffix = windows_launcher_exit
            .as_ref()
            .map(|exit| format!(", {}", exit.log_field()))
            .unwrap_or_default();
        boot_log_line(&format!(
            "supervisor_shutdown: escalation complete \
             (path={escalation_path}, launcher_pid={launcher_pid}, \
             forced={forced_succeeded}, forced_attempted={forced_attempted}, \
             forced_failed={forced_failed}, already_exited={already_exited_before_kill}, \
             already_terminating={already_terminating_before_kill}, \
             forced_pids=[{forced_pids_summary}], \
             launcher_kill_attempted={launcher_kill_attempted}, \
             launcher_killed={launcher_killed}, launcher_kill_failed={launcher_kill_failed}, \
             handle_wait_ms={}, handle_wait_incomplete={handle_wait_incomplete}, \
             handle_wait_failed={handle_wait_failed}, total_ms={}{already_terminating_suffix}{incomplete_suffix}{failed_suffix}{launcher_exit_suffix})",
            wait_started.elapsed().as_millis(),
            shutdown_started.elapsed().as_millis()
        ));
        // `pinned` and `live_pinned`'s handles close here as they drop at
        // end of scope.
        // If the launcher handle already signaled WAIT_OBJECT_0, return without
        // entering the fallback `child.kill()` loop below (never force a dead
        // launcher or spend an extra SHUTDOWN_GRACE if `try_wait()` was unavailable).
        if launcher_already_exited {
            return ShutdownOutcome::Escalated {
                path: escalation_path,
            };
        }
    }
    // Unix: spawn_and_probe places the launcher and its descendants into a
    // dedicated process group. SIGTERM the whole group, then poll for it to
    // actually empty out — `kill(-pgid, 0)` reports ESRCH once every member
    // has exited — for up to UNIX_GROUP_EMPTY_TIMEOUT before escalating to
    // SIGKILL. A worker trapping SIGTERM to flush state needs a real chance
    // to exit on its own; killing only the launcher's own PID would leave
    // the rest of the group behind.
    //
    // `child` (the launcher itself) must be reaped with `try_wait` as part
    // of this poll: an un-reaped launcher stays a zombie, and a zombie is
    // still a live process-group member as far as `kill(-pgid, 0)` is
    // concerned (it only reports ESRCH once EVERY member, zombies
    // included, is gone). Without this, a launcher that exits cleanly right
    // after SIGTERM would sit as a zombie for the rest of the poll, the
    // loop would never observe the group as empty, and every shutdown would
    // burn the full UNIX_GROUP_EMPTY_TIMEOUT and escalate to SIGKILL
    // regardless of whether the group actually needed it.
    #[cfg(unix)]
    {
        terminate_process_group(child.id(), libc::SIGTERM);
        let deadline = Instant::now() + UNIX_GROUP_EMPTY_TIMEOUT;
        loop {
            let _ = child.try_wait();
            if Instant::now() >= deadline || unix_process_group_is_empty(child.id()) {
                break;
            }
            thread::sleep(Duration::from_millis(100));
        }
        let _ = child.try_wait();
        if !unix_process_group_is_empty(child.id()) {
            terminate_process_group(child.id(), libc::SIGKILL);
        }
    }

    #[cfg(not(any(windows, unix)))]
    let _ = child.kill();

    let deadline = Instant::now() + SHUTDOWN_GRACE;
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if Instant::now() >= deadline => {
                let _ = child.kill();
                let _ = child.wait();
                break;
            }
            Ok(None) => thread::sleep(Duration::from_millis(50)),
            Err(_) => break,
        }
    }

    #[cfg(windows)]
    {
        ShutdownOutcome::Escalated {
            path: escalation_path,
        }
    }
    #[cfg(not(windows))]
    {
        ShutdownOutcome::Escalated { path: "escalated" }
    }
}

/// A fresh snapshot of every process on the system (name + parent/own PID).
///
/// `pub(crate)`: shared with `installer_runtime_stop`, which walks this same
/// snapshot to find CLIO-managed processes living under the install root
/// before the installer swaps the runtime directory (#I1) — a second,
/// independent `CreateToolhelp32Snapshot` call would just re-walk the exact
/// same table this shutdown path already knows how to read.
#[cfg(windows)]
pub(crate) fn windows_process_snapshot() -> Vec<ProcessEntry> {
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if snapshot == INVALID_HANDLE_VALUE {
        return Vec::new();
    }
    let mut entry = PROCESSENTRY32W {
        dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
        ..unsafe { std::mem::zeroed() }
    };
    let mut processes = Vec::new();
    let mut more = unsafe { Process32FirstW(snapshot, &mut entry) } != 0;
    while more {
        let name_len = entry
            .szExeFile
            .iter()
            .position(|character| *character == 0)
            .unwrap_or(entry.szExeFile.len());
        processes.push(ProcessEntry {
            name: String::from_utf16_lossy(&entry.szExeFile[..name_len]),
            parent_pid: entry.th32ParentProcessID,
            pid: entry.th32ProcessID,
        });
        more = unsafe { Process32NextW(snapshot, &mut entry) } != 0;
    }
    unsafe {
        CloseHandle(snapshot);
    }
    processes
}

/// Live descendants of `root` from a snapshot taken right now, each pinned
/// with `access` (which must include `PROCESS_QUERY_LIMITED_INFORMATION` and
/// `SYNCHRONIZE` whenever the caller inspects liveness or waits on the handle)
/// and reached only through age-consistent links — see
/// [`owned_descendants_by_age`]. Cannot, by construction, reach a
/// descendant whose intermediate parent has already exited — see the
/// `pinned` pre-drain walk in `reap_child_tree_with_shutdown` for that case.
#[cfg(windows)]
fn windows_owned_tree(root: u32, root_created_at: u64, access: u32) -> Vec<PinnedProcess> {
    let snapshot = windows_process_snapshot();
    let names: HashMap<u32, String> = snapshot
        .iter()
        .map(|entry| (entry.pid, entry.name.clone()))
        .collect();
    owned_descendants_by_age_scoped(
        &snapshot,
        root,
        root_created_at,
        |pid, inherited_daemon_pidfile: Option<PathBuf>| {
            let name = names.get(&pid).cloned().unwrap_or_default();
            windows_pin_process(pid, name, access).map(|mut process| {
                let daemon_pidfile = inherited_daemon_pidfile.or_else(|| {
                    crate::clio_core_registry::daemon_log_pump_pidfile_for_handle(
                        process.handle,
                        &process.name,
                    )
                });
                process.daemon_pidfile = daemon_pidfile.clone();
                let created_at = process.created_at;
                (process, created_at, daemon_pidfile)
            })
        },
    )
}

/// Terminate every live descendant of `pid`, following only age-consistent
/// links (see [`owned_descendants_by_age`]) so a process that merely names a
/// dead predecessor of `pid` as its parent is left alone. When `pid` itself
/// is already gone its own links cannot be checked and are followed as
/// before.
#[cfg(windows)]
pub(crate) fn windows_kill_descendants(pid: u32) {
    let root_created_at =
        windows_pin_process(pid, String::new(), PROCESS_QUERY_LIMITED_INFORMATION)
            .map_or(0, |root| root.created_at);
    let tree = windows_owned_tree(pid, root_created_at, WINDOWS_TERMINATE_WAIT_ACCESS);
    for process in tree.iter().rev() {
        if pinned_is_spared_daemon_helper(process) {
            continue;
        }
        let _ = windows_terminate_handle(process.handle);
    }
}

/// A held `OpenProcess` handle for a descendant discovered in the pre-drain
/// snapshot, plus its creation time captured at pin time (a process's
/// creation time never changes, so one read up front is enough). Holding
/// the handle for the struct's whole lifetime blocks Windows from reusing
/// this PID for an unrelated process while we still care about it.
#[cfg(windows)]
struct PinnedProcess {
    handle: HANDLE,
    pid: u32,
    created_at: u64,
    name: String,
    /// When this process is `clio_agent`'s detached `runtime_log_pump.py` (or
    /// a descendant such as its `conhost.exe`), holds the owning daemon's
    /// `--pidfile` path so shutdown spares it while that daemon stays alive
    /// for another client and waits for its natural EOF exit once the daemon
    /// stops.
    daemon_pidfile: Option<PathBuf>,
}

#[cfg(windows)]
fn pinned_is_spared_daemon_helper(process: &PinnedProcess) -> bool {
    process
        .daemon_pidfile
        .as_deref()
        .is_some_and(crate::clio_core_registry::daemon_pidfile_is_alive)
}

#[cfg(windows)]
impl Drop for PinnedProcess {
    fn drop(&mut self) {
        unsafe {
            CloseHandle(self.handle);
        }
    }
}

/// Open and pin `pid` for the caller's lifetime with the given access mask,
/// capturing its creation time. Returns `None` if the process is already
/// gone or access is denied — best-effort, matching the rest of this
/// module.
///
/// Callers pass `WINDOWS_QUERY_WAIT_ACCESS` when inspecting liveness/waiting
/// for completion and `WINDOWS_TERMINATE_WAIT_ACCESS` when the handle may also
/// be terminated — both include `SYNCHRONIZE` so `WaitForSingleObject` checks
/// real kernel process completion on the pinned handle.
#[cfg(windows)]
fn windows_pin_process(pid: u32, name: String, access: u32) -> Option<PinnedProcess> {
    let handle = unsafe { OpenProcess(access, 0, pid) };
    if handle.is_null() {
        return None;
    }
    match windows_handle_created_at(handle) {
        Some(created_at) => Some(PinnedProcess {
            handle,
            pid,
            created_at,
            name,
            daemon_pidfile: None,
        }),
        None => {
            unsafe {
                CloseHandle(handle);
            }
            None
        }
    }
}

#[cfg(windows)]
pub(crate) fn windows_wait_handle(handle: HANDLE, timeout_ms: u32) -> WindowsHandleWaitOutcome {
    let status = unsafe { WaitForSingleObject(handle, timeout_ms) };
    if status == WAIT_OBJECT_0 {
        WindowsHandleWaitOutcome::Exited
    } else if status == WAIT_TIMEOUT {
        WindowsHandleWaitOutcome::StillRunning
    } else if status == WAIT_FAILED {
        WindowsHandleWaitOutcome::WaitFailed(unsafe { GetLastError() })
    } else {
        WindowsHandleWaitOutcome::WaitFailed(status)
    }
}

#[cfg(windows)]
fn windows_wait_for_pinned_exit(pinned: &[PinnedProcess], deadline: Instant) {
    for process in pinned {
        if !windows_handle_is_alive(process.handle) || pinned_is_spared_daemon_helper(process) {
            continue;
        }
        let remaining_ms = deadline
            .saturating_duration_since(Instant::now())
            .as_millis()
            .min(u128::from(u32::MAX - 1)) as u32;
        if remaining_ms == 0 {
            break;
        }
        if let WindowsHandleWaitOutcome::WaitFailed(err) =
            windows_wait_handle(process.handle, remaining_ms)
        {
            boot_log_line(&format!(
                "[supervisor_shutdown] straggler WaitForSingleObject failed \
                 (pid={}, name={}, win32_err={err})",
                process.pid, process.name
            ));
        }
    }
}

#[cfg(windows)]
fn windows_spared_daemon_helpers_summary(
    pinned: &[PinnedProcess],
    launcher_pid: u32,
    launcher_created_at: u64,
) -> String {
    let mut spared: Vec<(u32, String)> = pinned
        .iter()
        .filter(|p| windows_handle_is_alive(p.handle) && pinned_is_spared_daemon_helper(p))
        .map(|p| (p.pid, p.name.clone()))
        .collect();
    spared.extend(
        windows_owned_tree(launcher_pid, launcher_created_at, WINDOWS_QUERY_WAIT_ACCESS)
            .into_iter()
            .filter(|p| windows_handle_is_alive(p.handle) && pinned_is_spared_daemon_helper(p))
            .map(|p| (p.pid, p.name.clone())),
    );
    format_process_list(spared)
}

#[cfg(windows)]
fn windows_surviving_descendants_summary(
    pinned: &[PinnedProcess],
    launcher_pid: u32,
    launcher_created_at: u64,
) -> String {
    let mut alive: Vec<(u32, String)> = pinned
        .iter()
        .filter(|p| windows_handle_is_alive(p.handle) && !pinned_is_spared_daemon_helper(p))
        .map(|p| (p.pid, p.name.clone()))
        .collect();
    alive.extend(
        windows_owned_tree(launcher_pid, launcher_created_at, WINDOWS_QUERY_WAIT_ACCESS)
            .into_iter()
            .filter(|p| windows_handle_is_alive(p.handle) && !pinned_is_spared_daemon_helper(p))
            .map(|p| (p.pid, p.name.clone())),
    );
    format_process_list(alive)
}

#[cfg(windows)]
fn windows_handle_created_at(handle: HANDLE) -> Option<u64> {
    let mut creation = FILETIME {
        dwLowDateTime: 0,
        dwHighDateTime: 0,
    };
    let mut exit = creation;
    let mut kernel = creation;
    let mut user = creation;
    let ok = unsafe { GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user) };
    if ok == 0 {
        return None;
    }
    Some(((creation.dwHighDateTime as u64) << 32) | creation.dwLowDateTime as u64)
}

/// Whether a pinned handle's process has not completed kernel exit yet, via
/// non-blocking `WaitForSingleObject(handle, 0)` (requires `SYNCHRONIZE`).
///
/// Unlike `GetExitCodeProcess == STILL_ACTIVE`, process-handle completion
/// stays unsignaled throughout Windows `ExitProcess` / `TerminateProcess`
/// kernel rundown until the process actually finishes tearing down, and is
/// unaffected by a process legitimately exiting with code 259 (`STILL_ACTIVE`).
/// Wait errors fail closed (`true`) and are logged so a missing right or
/// invalid handle is never miscounted as a completed exit.
#[cfg(windows)]
fn windows_handle_is_alive(handle: HANDLE) -> bool {
    match windows_wait_handle(handle, 0) {
        WindowsHandleWaitOutcome::Exited => false,
        WindowsHandleWaitOutcome::StillRunning => true,
        WindowsHandleWaitOutcome::WaitFailed(err) => {
            boot_log_line(&format!(
                "[supervisor_shutdown] WaitForSingleObject(0) failed (win32_err={err}); \
                 treating process handle as still alive"
            ));
            true
        }
    }
}

/// Everything we would need to kill is already gone: every pinned
/// descendant has exited AND a fresh, age-checked live re-walk from
/// `launcher_pid` finds nothing running (ignoring detached daemon log pumps
/// whose owning daemon is still alive for another client). Checked from the
/// held handles directly (not a snapshot), so it is precise for the set we
/// pinned; the live re-walk exists only to catch something spawned after the
/// pre-drain snapshot.
#[cfg(windows)]
fn windows_everything_gone(
    pinned: &[PinnedProcess],
    launcher_pid: u32,
    launcher_created_at: u64,
) -> bool {
    if pinned
        .iter()
        .any(|p| windows_handle_is_alive(p.handle) && !pinned_is_spared_daemon_helper(p))
    {
        return false;
    }
    windows_owned_tree(launcher_pid, launcher_created_at, WINDOWS_QUERY_WAIT_ACCESS)
        .iter()
        .all(|p| !windows_handle_is_alive(p.handle) || pinned_is_spared_daemon_helper(p))
}

#[cfg(windows)]
fn windows_process_exit_code(handle: HANDLE) -> Option<u32> {
    let mut exit_code: u32 = 0;
    if unsafe { GetExitCodeProcess(handle, &mut exit_code) } != 0 {
        Some(exit_code)
    } else {
        None
    }
}

#[cfg(windows)]
fn classify_terminate_error(
    err: u32,
    wait_outcome: WindowsHandleWaitOutcome,
    exit_code: Option<u32>,
) -> WindowsTerminateOutcome {
    const ERROR_ACCESS_DENIED: u32 = 5;
    const STILL_ACTIVE: u32 = 259;
    // `TerminateProcess` can return ERROR_ACCESS_DENIED either when the
    // process just finished exiting (`WAIT_OBJECT_0`) or when Windows has
    // already entered `ExitProcess` kernel rundown (`STATUS_PROCESS_IS_TERMINATING`,
    // mapped to `ERROR_ACCESS_DENIED`, where `GetExitCodeProcess` already
    // reports the non-`STILL_ACTIVE` exit status while `WaitForSingleObject(0)`
    // stays unsignaled until kernel teardown finishes). A real permission
    // denial on a live process keeps `STILL_ACTIVE` (or fails `GetExitCodeProcess`)
    // and stays `Failed(err)`.
    if matches!(wait_outcome, WindowsHandleWaitOutcome::Exited) {
        WindowsTerminateOutcome::AlreadyExited
    } else if err == ERROR_ACCESS_DENIED
        && matches!(wait_outcome, WindowsHandleWaitOutcome::StillRunning)
        && exit_code.is_some_and(|code| code != STILL_ACTIVE)
    {
        WindowsTerminateOutcome::AlreadyTerminating
    } else {
        WindowsTerminateOutcome::Failed(err)
    }
}

#[cfg(windows)]
pub(crate) fn windows_terminate_handle(handle: HANDLE) -> WindowsTerminateOutcome {
    const ERROR_ACCESS_DENIED: u32 = 5;
    if matches!(
        windows_wait_handle(handle, 0),
        WindowsHandleWaitOutcome::Exited
    ) {
        return WindowsTerminateOutcome::AlreadyExited;
    }
    if unsafe { TerminateProcess(handle, 1) } != 0 {
        return WindowsTerminateOutcome::Terminated;
    }
    let err = unsafe { GetLastError() };
    let wait_outcome = windows_wait_handle(handle, 0);
    let exit_code = if err == ERROR_ACCESS_DENIED
        && matches!(wait_outcome, WindowsHandleWaitOutcome::StillRunning)
    {
        windows_process_exit_code(handle)
    } else {
        None
    };
    classify_terminate_error(err, wait_outcome, exit_code)
}

#[cfg(windows)]
fn windows_terminate_pid_checked(pid: u32) -> WindowsTerminateOutcome {
    const ERROR_INVALID_PARAMETER: u32 = 87;
    let process = unsafe { OpenProcess(WINDOWS_TERMINATE_WAIT_ACCESS, 0, pid) };
    if process.is_null() {
        let err = unsafe { GetLastError() };
        return if err == ERROR_INVALID_PARAMETER {
            WindowsTerminateOutcome::AlreadyExited
        } else {
            WindowsTerminateOutcome::Failed(err)
        };
    }
    let outcome = windows_terminate_handle(process);
    unsafe {
        CloseHandle(process);
    }
    outcome
}

#[cfg(unix)]
pub(crate) fn terminate_process_group(pid: u32, signal: libc::c_int) {
    let pgid = pid as libc::pid_t;
    // Negative pid targets the process group whose id equals `pid`.
    unsafe {
        let _ = libc::kill(-pgid, signal);
    }
}

/// Whether the process group `pid` leads has no members left. `kill(pid, 0)`
/// sends no signal but still validates existence: ESRCH means nothing in
/// that group answers any more.
#[cfg(unix)]
pub(crate) fn unix_process_group_is_empty(pid: u32) -> bool {
    let pgid = pid as libc::pid_t;
    let result = unsafe { libc::kill(-pgid, 0) };
    result == -1 && std::io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_process_list_sorts_dedups_and_labels_images() {
        let formatted = format_process_list(vec![
            (8528, "python.exe".into()),
            (2520, "python.exe".into()),
            (8528, "python.exe".into()),
            (3248, "conhost.exe".into()),
            (4000, String::new()),
        ]);
        assert_eq!(
            formatted,
            "2520:python.exe, 3248:conhost.exe, 4000, 8528:python.exe"
        );
    }

    #[test]
    fn owned_descendants_by_age_scoped_propagates_pump_tag_to_conhost_only() {
        let snapshot = vec![
            ProcessEntry {
                pid: 20,
                parent_pid: 10,
                name: "python.exe".into(),
            },
            ProcessEntry {
                pid: 30,
                parent_pid: 20,
                name: "python.exe".into(), // runtime_log_pump.py
            },
            ProcessEntry {
                pid: 31,
                parent_pid: 30,
                name: "conhost.exe".into(), // child of runtime_log_pump.py
            },
            ProcessEntry {
                pid: 40,
                parent_pid: 20,
                name: "python.exe".into(), // MCP server
            },
            ProcessEntry {
                pid: 41,
                parent_pid: 40,
                name: "conhost.exe".into(), // child of MCP server
            },
            ProcessEntry {
                pid: 50,
                parent_pid: 20,
                name: "clio-run.exe".into(), // daemon, excluded directly
            },
        ];
        let walked = owned_descendants_by_age_scoped(&snapshot, 10, 100, |pid, inherited| {
            let scope = inherited.or_else(|| (pid == 30).then_some("clio-runtime.pid"));
            Some(((pid, scope), 100 + u64::from(pid), scope))
        });
        assert_eq!(
            walked,
            vec![
                (20, None),
                (30, Some("clio-runtime.pid")),
                (40, None),
                (31, Some("clio-runtime.pid")),
                (41, None),
            ]
        );
    }

    #[cfg(windows)]
    mod windows_handle_tests {
        use super::*;
        use crate::supervisor_boot_log::set_boot_log_path_for_test;
        use crate::supervisor_types::BackendStatus;
        use std::io::{Read, Write};
        use std::net::TcpListener;
        use std::os::windows::process::CommandExt;
        use std::process::{Command, Stdio};
        use std::sync::mpsc;

        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        fn spawn_sleeper() -> Child {
            Command::new("ping.exe")
                .args(["-n", "30", "127.0.0.1"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .expect("spawn ping.exe sleeper")
        }

        fn spawn_parent_with_sleeper_grandchild() -> Child {
            Command::new("cmd.exe")
                .args(["/C", "ping.exe -n 30 127.0.0.1 >nul"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .expect("spawn cmd.exe with ping.exe child")
        }

        fn wait_for_ping_descendant(root_pid: u32, root_created_at: u64) -> Vec<PinnedProcess> {
            let deadline = Instant::now() + Duration::from_secs(5);
            while Instant::now() < deadline {
                let tree =
                    windows_owned_tree(root_pid, root_created_at, WINDOWS_TERMINATE_WAIT_ACCESS);
                if tree.iter().any(|p| p.name.eq_ignore_ascii_case("ping.exe")) {
                    return tree;
                }
                thread::sleep(Duration::from_millis(25));
            }
            Vec::new()
        }

        fn start_mock_shutdown_server(
            token: &'static str,
            on_accept: Option<mpsc::Sender<()>>,
        ) -> String {
            let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock shutdown server");
            let addr = listener.local_addr().expect("mock server addr");
            thread::spawn(move || {
                if let Ok((mut stream, _)) = listener.accept() {
                    let mut buf = [0u8; 1024];
                    let n = stream.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let authed = req.contains(&format!("Authorization: Bearer {token}"));
                    let resp = if authed {
                        "HTTP/1.1 202 Accepted\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}"
                    } else {
                        "HTTP/1.1 401 Unauthorized\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}"
                    };
                    let _ = stream.write_all(resp.as_bytes());
                    let _ = stream.flush();
                    if authed {
                        if let Some(tx) = on_accept {
                            let _ = tx.send(());
                        }
                    }
                }
            });
            format!("http://{addr}")
        }

        static BOOT_LOG_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

        #[test]
        fn handle_completion_and_fail_closed_wait_errors() {
            let _log_guard = BOOT_LOG_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            const ERROR_ACCESS_DENIED: u32 = 5;
            let mut child = spawn_sleeper();
            let pid = child.id();

            let query_wait = unsafe { OpenProcess(WINDOWS_QUERY_WAIT_ACCESS, 0, pid) };
            let query_only = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
            let term_wait = unsafe { OpenProcess(WINDOWS_TERMINATE_WAIT_ACCESS, 0, pid) };
            assert!(!query_wait.is_null());
            assert!(!query_only.is_null());
            assert!(!term_wait.is_null());

            // Live process: SYNCHRONIZE handle reports StillRunning.
            assert_eq!(
                windows_wait_handle(query_wait, 0),
                WindowsHandleWaitOutcome::StillRunning
            );
            assert!(windows_handle_is_alive(query_wait));

            // Handle WITHOUT SYNCHRONIZE: WaitForSingleObject fails with
            // ERROR_ACCESS_DENIED and must fail closed (never counted as exited).
            assert_eq!(
                windows_wait_handle(query_only, 0),
                WindowsHandleWaitOutcome::WaitFailed(ERROR_ACCESS_DENIED)
            );
            assert!(windows_handle_is_alive(query_only));

            // Terminate through handle with PROCESS_TERMINATE succeeds once.
            assert_eq!(
                windows_terminate_handle(term_wait),
                WindowsTerminateOutcome::Terminated
            );
            assert_eq!(
                windows_wait_handle(term_wait, 2_000),
                WindowsHandleWaitOutcome::Exited
            );
            let _ = child.wait();

            // After kernel completion: SYNCHRONIZE handle reports Exited,
            // re-termination reports AlreadyExited (not forced/failed), and the
            // handle lacking SYNCHRONIZE STILL fails closed rather than
            // returning Exited on a WaitFailed error.
            assert!(!windows_handle_is_alive(query_wait));
            assert_eq!(
                windows_terminate_handle(term_wait),
                WindowsTerminateOutcome::AlreadyExited
            );
            assert_eq!(
                windows_wait_handle(query_only, 0),
                WindowsHandleWaitOutcome::WaitFailed(ERROR_ACCESS_DENIED)
            );
            assert!(windows_handle_is_alive(query_only));

            unsafe {
                CloseHandle(query_wait);
                CloseHandle(query_only);
                CloseHandle(term_wait);
            }
        }

        #[test]
        fn terminate_handle_reports_failure_separately_from_success() {
            const ERROR_ACCESS_DENIED: u32 = 5;
            let mut child = spawn_sleeper();
            let pid = child.id();

            let no_terminate = unsafe { OpenProcess(WINDOWS_QUERY_WAIT_ACCESS, 0, pid) };
            assert!(!no_terminate.is_null());

            assert_eq!(
                windows_terminate_handle(no_terminate),
                WindowsTerminateOutcome::Failed(ERROR_ACCESS_DENIED)
            );
            assert!(windows_handle_is_alive(no_terminate));

            let _ = child.kill();
            let _ = child.wait();
            assert_eq!(
                windows_wait_handle(no_terminate, 2_000),
                WindowsHandleWaitOutcome::Exited
            );
            unsafe {
                CloseHandle(no_terminate);
            }
        }

        #[test]
        fn exited_pinned_descendant_is_filtered_from_live_checks() {
            let mut parent = spawn_parent_with_sleeper_grandchild();
            let parent_created_at =
                windows_handle_created_at(parent.as_raw_handle() as HANDLE).expect("parent ctime");
            let tree = wait_for_ping_descendant(parent.id(), parent_created_at);
            assert!(
                tree.iter().any(|p| p.name.eq_ignore_ascii_case("ping.exe")),
                "expected cmd.exe parent to have live ping.exe descendant"
            );
            assert!(!windows_everything_gone(
                &tree,
                parent.id(),
                parent_created_at
            ));

            for proc_ref in &tree {
                assert_eq!(
                    windows_terminate_handle(proc_ref.handle),
                    WindowsTerminateOutcome::Terminated
                );
                assert_eq!(
                    windows_wait_handle(proc_ref.handle, 2_000),
                    WindowsHandleWaitOutcome::Exited
                );
            }
            let _ = parent.wait();

            assert!(tree.iter().all(|p| !windows_handle_is_alive(p.handle)));
            assert!(windows_everything_gone(
                &tree,
                parent.id(),
                parent_created_at
            ));
        }

        #[test]
        fn graceful_shutdown_completes_under_3s_with_zero_forced_kills() {
            let _log_guard = BOOT_LOG_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            let log_path = std::env::temp_dir()
                .join(format!("clio-shutdown-graceful-{}.log", std::process::id()));
            let _ = std::fs::remove_file(&log_path);
            set_boot_log_path_for_test(Some(log_path.clone()));

            let mut child = Command::new("cmd.exe")
                .args(["/C", "sort.exe >nul"])
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .expect("spawn graceful cmd.exe");
            let stdin = child.stdin.take().expect("child stdin");
            let (tx, rx) = mpsc::channel();
            thread::spawn(move || {
                let _ = rx.recv();
                drop(stdin);
            });

            let url = start_mock_shutdown_server("graceful-tok", Some(tx));
            let handle = BackendHandle {
                url,
                bearer_token: "graceful-tok".into(),
                status: BackendStatus::Ready,
                progress: None,
            };

            let started = Instant::now();
            let outcome = reap_child_tree_with_shutdown(&mut child, Some(&handle));
            let elapsed = started.elapsed();

            set_boot_log_path_for_test(None);
            let log = std::fs::read_to_string(&log_path).unwrap_or_default();
            let _ = std::fs::remove_file(&log_path);

            assert_eq!(outcome, ShutdownOutcome::Clean);
            assert!(
                elapsed < GRACEFUL_SHUTDOWN_STALL,
                "graceful shutdown took {elapsed:?}, expected < 3s; log:\n{log}"
            );
            assert!(matches!(child.try_wait(), Ok(Some(_))));
            assert!(
                log.contains("completed cleanly")
                    && log.contains("path=graceful,")
                    && log.contains("launcher_exit_code=0")
                    && log.contains("forced=0"),
                "expected clean graceful log without escalation; got:\n{log}"
            );
            assert!(
                !log.contains("escalation complete"),
                "unexpected forced escalation on clean shutdown:\n{log}"
            );
        }

        #[test]
        fn classify_windows_launcher_exit_distinguishes_zero_nonzero_and_unavailable() {
            let zero_status = Command::new("cmd.exe")
                .args(["/C", "exit /b 0"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .status()
                .expect("exit 0 status");
            let nonzero_status = Command::new("cmd.exe")
                .args(["/C", "exit /b 1"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .status()
                .expect("exit 1 status");

            assert_eq!(
                classify_windows_launcher_exit(Ok(Some(zero_status))),
                WindowsLauncherExit::Success
            );
            assert_eq!(
                classify_windows_launcher_exit(Ok(Some(nonzero_status))),
                WindowsLauncherExit::NonZero(Some(1))
            );
            assert!(matches!(
                classify_windows_launcher_exit(Ok(None)),
                WindowsLauncherExit::Unavailable(_)
            ));
            assert!(matches!(
                classify_windows_launcher_exit(Err(std::io::Error::new(
                    std::io::ErrorKind::PermissionDenied,
                    "access denied"
                ))),
                WindowsLauncherExit::Unavailable(_)
            ));

            for after_drain in [false, true] {
                let (ok_outcome, ok_line) = format_windows_graceful_exit_log(
                    &WindowsLauncherExit::Success,
                    42,
                    10,
                    12,
                    "",
                    after_drain,
                );
                assert_eq!(ok_outcome, ShutdownOutcome::Clean);
                assert!(ok_line.contains("completed cleanly"));
                assert!(ok_line.contains("launcher_exit_code=0"));

                let (nz_outcome, nz_line) = format_windows_graceful_exit_log(
                    &WindowsLauncherExit::NonZero(Some(1)),
                    42,
                    10,
                    12,
                    "",
                    after_drain,
                );
                assert_eq!(
                    nz_outcome,
                    ShutdownOutcome::LauncherNonZero {
                        exit_code: Some(1),
                        after_straggler_drain: after_drain,
                    }
                );
                assert!(!nz_line.contains("completed cleanly"));
                assert!(nz_line.contains("launcher_exit_code=1"));

                let (unavail_outcome, unavail_line) = format_windows_graceful_exit_log(
                    &WindowsLauncherExit::Unavailable("try_wait failed".into()),
                    42,
                    10,
                    12,
                    "",
                    after_drain,
                );
                assert_eq!(
                    unavail_outcome,
                    ShutdownOutcome::LauncherStatusUnavailable {
                        after_straggler_drain: after_drain,
                    }
                );
                assert!(!unavail_line.contains("completed cleanly"));
                assert!(unavail_line.contains("launcher_exit_status=unavailable"));
            }
        }

        #[test]
        fn graceful_shutdown_reports_nonzero_launcher_exit_without_claiming_clean() {
            let _log_guard = BOOT_LOG_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            let log_path = std::env::temp_dir()
                .join(format!("clio-shutdown-nonzero-{}.log", std::process::id()));
            let _ = std::fs::remove_file(&log_path);
            set_boot_log_path_for_test(Some(log_path.clone()));

            let mut child = Command::new("cmd.exe")
                .args(["/C", "sort.exe >nul & exit /b 1"])
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .expect("spawn nonzero cmd.exe");
            let stdin = child.stdin.take().expect("child stdin");
            let (tx, rx) = mpsc::channel();
            thread::spawn(move || {
                let _ = rx.recv();
                drop(stdin);
            });

            let url = start_mock_shutdown_server("nonzero-tok", Some(tx));
            let handle = BackendHandle {
                url,
                bearer_token: "nonzero-tok".into(),
                status: BackendStatus::Ready,
                progress: None,
            };

            let started = Instant::now();
            let outcome = reap_child_tree_with_shutdown(&mut child, Some(&handle));
            let elapsed = started.elapsed();

            set_boot_log_path_for_test(None);
            let log = std::fs::read_to_string(&log_path).unwrap_or_default();
            let _ = std::fs::remove_file(&log_path);

            assert!(
                matches!(
                    outcome,
                    ShutdownOutcome::LauncherNonZero {
                        exit_code: Some(1),
                        ..
                    }
                ),
                "expected LauncherNonZero(Some(1)); got {outcome:?}; log:\n{log}"
            );
            assert!(
                elapsed < GRACEFUL_SHUTDOWN_STALL,
                "nonzero launcher exit took {elapsed:?}, expected < 3s; log:\n{log}"
            );
            assert!(
                (log.contains("path=graceful_launcher_nonzero,")
                    || log.contains("path=graceful_launcher_nonzero_after_straggler_drain,"))
                    && log.contains("launcher_exit_code=1")
                    && log.contains("forced=0"),
                "expected nonzero graceful exit report; got:\n{log}"
            );
            assert!(
                !log.contains("completed cleanly") && !log.contains("escalation complete"),
                "nonzero launcher exit must not claim clean or escalate; got:\n{log}"
            );
        }

        #[test]
        fn graceful_shutdown_nonzero_launcher_with_stragglers_does_not_force_dead_launcher() {
            let _log_guard = BOOT_LOG_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            let log_path = std::env::temp_dir().join(format!(
                "clio-shutdown-nonzero-straggler-{}.log",
                std::process::id()
            ));
            let _ = std::fs::remove_file(&log_path);
            set_boot_log_path_for_test(Some(log_path.clone()));

            let mut child = Command::new("cmd.exe")
                .args([
                    "/C",
                    "start /B ping.exe -n 30 127.0.0.1 >nul & sort.exe >nul & exit /b 1",
                ])
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .expect("spawn nonzero cmd.exe with straggler");
            let parent_created_at =
                windows_handle_created_at(child.as_raw_handle() as HANDLE).expect("parent ctime");
            let descendants_before = wait_for_ping_descendant(child.id(), parent_created_at);
            assert!(
                descendants_before
                    .iter()
                    .any(|p| p.name.eq_ignore_ascii_case("ping.exe")),
                "expected live ping.exe straggler before shutdown"
            );

            let stdin = child.stdin.take().expect("child stdin");
            let (tx, rx) = mpsc::channel();
            thread::spawn(move || {
                let _ = rx.recv();
                drop(stdin);
            });

            let url = start_mock_shutdown_server("straggler-nz-tok", Some(tx));
            let handle = BackendHandle {
                url,
                bearer_token: "straggler-nz-tok".into(),
                status: BackendStatus::Ready,
                progress: None,
            };

            let outcome = reap_child_tree_with_shutdown(&mut child, Some(&handle));

            set_boot_log_path_for_test(None);
            let log = std::fs::read_to_string(&log_path).unwrap_or_default();
            let _ = std::fs::remove_file(&log_path);

            assert_eq!(
                outcome,
                ShutdownOutcome::Escalated {
                    path: "launcher_nonzero_stragglers_reaped",
                }
            );
            assert!(
                windows_everything_gone(&descendants_before, child.id(), parent_created_at),
                "straggler ping.exe must be reaped; log:\n{log}"
            );
            assert!(
                log.contains("path=launcher_nonzero_stragglers_reaped")
                    && log.contains("launcher_kill_attempted=false")
                    && log.contains("launcher_killed=false")
                    && log.contains("launcher_exit_code=1"),
                "expected straggler reap without forcing dead launcher; got:\n{log}"
            );
            assert!(
                !log.contains("exited cleanly") && !log.contains("completed cleanly"),
                "nonzero launcher straggler reap must not claim clean exit; got:\n{log}"
            );
        }

        #[test]
        fn stalled_shutdown_escalates_accurately_and_leaves_zero_survivors() {
            let _log_guard = BOOT_LOG_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
            let log_path = std::env::temp_dir()
                .join(format!("clio-shutdown-stalled-{}.log", std::process::id()));
            let _ = std::fs::remove_file(&log_path);
            set_boot_log_path_for_test(Some(log_path.clone()));

            let mut child = spawn_parent_with_sleeper_grandchild();
            let parent_created_at =
                windows_handle_created_at(child.as_raw_handle() as HANDLE).expect("parent ctime");
            let descendants_before = wait_for_ping_descendant(child.id(), parent_created_at);
            let ping_pid = descendants_before
                .iter()
                .find(|p| p.name.eq_ignore_ascii_case("ping.exe"))
                .map(|p| p.pid)
                .expect("expected live ping.exe descendant before stall");

            let url = start_mock_shutdown_server("stalled-tok", None);
            let handle = BackendHandle {
                url,
                bearer_token: "stalled-tok".into(),
                status: BackendStatus::Ready,
                progress: None,
            };

            reap_child_tree_with_shutdown(&mut child, Some(&handle));

            set_boot_log_path_for_test(None);
            let log = std::fs::read_to_string(&log_path).unwrap_or_default();
            let _ = std::fs::remove_file(&log_path);

            assert!(matches!(child.try_wait(), Ok(Some(_))));
            assert!(
                descendants_before
                    .iter()
                    .all(|p| !windows_handle_is_alive(p.handle)),
                "all descendants must reach kernel completion after escalation; log:\n{log}"
            );
            assert!(
                windows_everything_gone(&descendants_before, child.id(), parent_created_at),
                "zero survivors allowed after stalled escalation"
            );
            let expected_ping = format!("{ping_pid}:ping.exe");
            let log_lower = log.to_ascii_lowercase();
            assert!(
                log.contains("path=stalled_force_killed")
                    && log.contains("forced_failed=0")
                    && log.contains("already_terminating=0")
                    && log.contains("launcher_kill_attempted=true")
                    && log.contains("launcher_killed=true")
                    && log.contains("launcher_kill_failed=false")
                    && log.contains("handle_wait_incomplete=0")
                    && log.contains("handle_wait_failed=0")
                    && log_lower.contains(&expected_ping)
                    && !log.contains("forced=0"),
                "expected accurate forced/failure/wait accounting including {expected_ping}; got:\n{log}"
            );
        }

        #[test]
        fn classify_terminate_error_distinguishes_kernel_rundown_from_access_denied() {
            const ERROR_ACCESS_DENIED: u32 = 5;
            const STILL_ACTIVE: u32 = 259;

            // Process finished kernel exit before we re-probed: AlreadyExited.
            assert_eq!(
                classify_terminate_error(
                    ERROR_ACCESS_DENIED,
                    WindowsHandleWaitOutcome::Exited,
                    Some(0),
                ),
                WindowsTerminateOutcome::AlreadyExited
            );
            // Process is in ExitProcess(0) kernel rundown (STATUS_PROCESS_IS_TERMINATING ->
            // ERROR_ACCESS_DENIED, exit code already 0, handle still unsignaled): AlreadyTerminating.
            assert_eq!(
                classify_terminate_error(
                    ERROR_ACCESS_DENIED,
                    WindowsHandleWaitOutcome::StillRunning,
                    Some(0),
                ),
                WindowsTerminateOutcome::AlreadyTerminating
            );
            // Live process with real permission denial still reports STILL_ACTIVE (or None): Failed(5).
            assert_eq!(
                classify_terminate_error(
                    ERROR_ACCESS_DENIED,
                    WindowsHandleWaitOutcome::StillRunning,
                    Some(STILL_ACTIVE),
                ),
                WindowsTerminateOutcome::Failed(ERROR_ACCESS_DENIED)
            );
            assert_eq!(
                classify_terminate_error(
                    ERROR_ACCESS_DENIED,
                    WindowsHandleWaitOutcome::StillRunning,
                    None,
                ),
                WindowsTerminateOutcome::Failed(ERROR_ACCESS_DENIED)
            );
            // Wait failure must never be downgraded to AlreadyExited or AlreadyTerminating.
            assert_eq!(
                classify_terminate_error(
                    ERROR_ACCESS_DENIED,
                    WindowsHandleWaitOutcome::WaitFailed(ERROR_ACCESS_DENIED),
                    Some(0),
                ),
                WindowsTerminateOutcome::Failed(ERROR_ACCESS_DENIED)
            );
        }
    }
}
