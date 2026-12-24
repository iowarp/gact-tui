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
    Foundation::{CloseHandle, FILETIME, HANDLE, INVALID_HANDLE_VALUE, STILL_ACTIVE},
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

#[cfg_attr(not(windows), allow(dead_code))]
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

/// Best-effort reap of the launcher and any sidecar descendants.
///
/// The launcher can spawn the real `clio-agent-gact` process underneath it.
/// Reaping just the direct child leaks that grandchild on some platforms, so
/// shutdown targets the process tree/group before waiting for the launcher.
pub(crate) fn reap_owned_child_tree(mut child: Child, handle: &BackendHandle) {
    reap_child_tree_with_shutdown(&mut child, Some(handle));
}

fn reap_child_tree_with_shutdown(child: &mut Child, handle: Option<&BackendHandle>) {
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
        PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE,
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
            if remaining_ms > 0 {
                unsafe {
                    WaitForSingleObject(child.as_raw_handle() as HANDLE, remaining_ms);
                }
            }
            let launcher_exited = matches!(child.try_wait(), Ok(Some(_)));
            let launcher_exit_ms = shutdown_started.elapsed().as_millis();
            if launcher_exited {
                launcher_already_exited = true;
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
                    boot_log_line(&format!(
                        "supervisor_shutdown: completed cleanly \
                         (path=graceful, launcher_pid={launcher_pid}, \
                         launcher_exit_ms={launcher_exit_ms}, total_ms={}, forced=0{spared_suffix})",
                        shutdown_started.elapsed().as_millis()
                    ));
                    return;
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
                    boot_log_line(&format!(
                        "supervisor_shutdown: completed cleanly after straggler drain \
                         (path=graceful, launcher_pid={launcher_pid}, \
                         launcher_exit_ms={launcher_exit_ms}, total_ms={}, forced=0{spared_suffix})",
                        shutdown_started.elapsed().as_millis()
                    ));
                    return;
                }
                let surviving = windows_surviving_descendants_summary(
                    &pinned,
                    launcher_pid,
                    launcher_created_at.unwrap_or(0),
                );
                let message = format!(
                    "[supervisor_shutdown] launcher exited cleanly after {launcher_exit_ms}ms \
                     (launcher_pid={launcher_pid}), but straggler descendants remained after \
                     {POST_LAUNCHER_STRAGGLER_GRACE:?}: [{surviving}]; force-reaping stragglers"
                );
                eprintln!("{message}");
                boot_log_line(&message);
                escalation_path = "launcher_exited_stragglers_reaped";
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
                    return;
                }
                #[cfg(not(any(windows, unix)))]
                return;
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
                // QUERY_LIMITED_INFORMATION and held through the kill below,
                // so the creation-time read and the terminate act on the
                // SAME handle — never a second OpenProcess-by-PID, which
                // would reopen a fresh (and possibly PID-reused) process in
                // the gap between the read and the kill.
                let live_pinned: Vec<PinnedProcess> = windows_owned_tree(
                    child.id(),
                    created_at,
                    PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION | SYNCHRONIZE,
                );
                let live_candidates: Vec<KillCandidate> = live_pinned
                    .iter()
                    .filter(|p| !pinned_is_spared_daemon_helper(p))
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
        let mut terminated_handles: Vec<HANDLE> = Vec::new();
        let forced_count = targets.len();
        for pid in targets.into_iter().rev() {
            // Terminate through the ALREADY-HELD handle — either the one
            // pinned at the top of this function or the one opened for the
            // live walk above — guaranteed to be the exact process object
            // identified, never a fresh OpenProcess-by-PID race against a
            // PID reused in the meantime.
            let handle = pinned
                .iter()
                .find(|p| p.pid == pid)
                .map(|p| p.handle)
                .or_else(|| live_pinned.iter().find(|p| p.pid == pid).map(|p| p.handle));
            match handle {
                Some(h) => unsafe {
                    TerminateProcess(h, 1);
                    terminated_handles.push(h);
                },
                None => windows_terminate(pid),
            }
        }
        if !launcher_already_exited {
            let _ = child.kill();
            terminated_handles.push(child.as_raw_handle() as HANDLE);
        }
        // Wait for every terminated descendant handle AND the launcher/server
        // `child` itself so Windows actually finishes tearing down every
        // process (including the GACT server registered in
        // `clio-runtime.clients`) and releases all file locks before quit
        // proceeds to `release_idle_clio_core_daemon`.
        let wait_started = Instant::now();
        let wait_deadline = wait_started + Duration::from_millis(u64::from(TERMINATE_HANDLE_WAIT_MS));
        for h in terminated_handles {
            let remaining_ms = wait_deadline
                .saturating_duration_since(Instant::now())
                .as_millis()
                .min(u128::from(TERMINATE_HANDLE_WAIT_MS)) as u32;
            if remaining_ms == 0 {
                break;
            }
            unsafe {
                WaitForSingleObject(h, remaining_ms);
            }
        }
        let _ = child.try_wait();
        boot_log_line(&format!(
            "supervisor_shutdown: escalation complete \
             (path={escalation_path}, launcher_pid={launcher_pid}, \
             forced={forced_count}, launcher_killed={}, handle_wait_ms={}, total_ms={})",
            !launcher_already_exited,
            wait_started.elapsed().as_millis(),
            shutdown_started.elapsed().as_millis()
        ));
        // `pinned` and `live_pinned`'s handles close here as they drop at
        // end of scope.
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
/// with `access` (which must include `PROCESS_QUERY_LIMITED_INFORMATION`)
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
    let tree = windows_owned_tree(
        pid,
        root_created_at,
        PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION,
    );
    for process in tree.iter().rev() {
        if pinned_is_spared_daemon_helper(process) {
            continue;
        }
        unsafe {
            TerminateProcess(process.handle, 1);
        }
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
/// Callers pass exactly the access bits they need: the pre-drain walk holds
/// `SYNCHRONIZE` too (for a possible future wait), the live walk at kill
/// time only needs `TERMINATE | QUERY_LIMITED_INFORMATION` since it reads
/// the creation time and terminates through this same handle and nothing
/// else — see the Windows kill block in `reap_child_tree_with_shutdown`.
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
        unsafe {
            WaitForSingleObject(process.handle, remaining_ms);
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
        windows_owned_tree(
            launcher_pid,
            launcher_created_at,
            PROCESS_QUERY_LIMITED_INFORMATION,
        )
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
        windows_owned_tree(
            launcher_pid,
            launcher_created_at,
            PROCESS_QUERY_LIMITED_INFORMATION,
        )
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

/// Whether a pinned handle's process is still running, via
/// `GetExitCodeProcess` rather than re-snapshotting — precise and does not
/// need `SYNCHRONIZE`/`WaitForSingleObject`.
#[cfg(windows)]
fn windows_handle_is_alive(handle: HANDLE) -> bool {
    let mut exit_code: u32 = 0;
    let ok = unsafe { GetExitCodeProcess(handle, &mut exit_code) };
    ok != 0 && exit_code == STILL_ACTIVE as u32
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
    windows_owned_tree(
        launcher_pid,
        launcher_created_at,
        PROCESS_QUERY_LIMITED_INFORMATION,
    )
    .iter()
    .all(|p| !windows_handle_is_alive(p.handle) || pinned_is_spared_daemon_helper(p))
}

#[cfg(windows)]
pub(crate) fn windows_terminate(pid: u32) {
    let process = unsafe { OpenProcess(PROCESS_TERMINATE, 0, pid) };
    if process.is_null() {
        return;
    }
    unsafe {
        TerminateProcess(process, 1);
        CloseHandle(process);
    }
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
}
