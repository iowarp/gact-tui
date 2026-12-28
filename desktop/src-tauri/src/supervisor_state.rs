//! Shared supervisor state threaded through the lifecycle.
//!
//! The `Arc<Mutex<_>>` holding the current backend handle/status and the
//! spawned child; reaps the prior child's process tree on replacement (racing
//! boots must not orphan the displaced launcher+clio tree) and recovers from
//! lock poisoning so one worker panic can't take the desktop down.

use std::{
    process::{Child, ChildStderr, ChildStdout, ExitStatus},
    sync::{Arc, Mutex, MutexGuard},
};

use crate::supervisor_boot_log::boot_log_line;
use crate::supervisor_client_lease::{self, ClientLease};
use crate::supervisor_shutdown::{reap_owned_child_tree, ShutdownOutcome};
use crate::supervisor_types::{BackendHandle, BackendStartupStage, BackendStatus};

/// Lock a `Mutex` while recovering from poisoning.
///
/// If a thread panics while holding the lock the mutex becomes poisoned and a
/// plain `.lock().unwrap()` would re-panic in EVERY later caller — one panic
/// would take the whole desktop down. The state guarded by these mutexes is a
/// small handle/child record that stays structurally valid across a panic, so
/// recovering the inner guard (`into_inner`) is correct and keeps the app
/// alive.
pub(crate) fn lock_recover<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub(crate) enum StartingChildPoll {
    Running,
    Cancelled,
    Exited(ExitStatus),
    InspectError(std::io::Error),
}

#[derive(Clone)]
pub struct SupervisorState {
    inner: Arc<Mutex<SupervisorInner>>,
}

struct StartingChild {
    generation: u64,
    handle: BackendHandle,
    child: Child,
}

struct SupervisorInner {
    handle: BackendHandle,
    child: Option<Child>,
    /// Launcher spawned by an in-flight `boot_sidecar` before `/v1/capabilities`
    /// answers. Tracking it here immediately on `command.spawn()` lets an
    /// immediate cold Quit (or `restart()`) cancel the boot and reap the live
    /// launcher+backend tree directly instead of returning `NoChild`.
    starting_child: Option<StartingChild>,
    /// Monotonically incremented by `begin_boot()` and `shutdown()`. Any
    /// in-flight boot whose generation no longer matches exits promptly without
    /// spawning another sidecar or mutating supervisor state.
    generation: u64,
    /// Set permanently when desktop quit starts tearing down owned services.
    /// Unlike a recoverable `shutdown()` (used by `Supervisor::restart()` and
    /// runtime updates), this refuses all subsequent `begin_boot()` attempts
    /// atomically under the supervisor lock so a late `after_reveal` or
    /// `retry_backend` thread can never spawn a sidecar after quit teardown.
    permanently_stopped: bool,
    /// This desktop's registration with an attached server's client count.
    lease: Option<ClientLease>,
}

impl SupervisorState {
    pub fn new_starting() -> Self {
        Self {
            inner: Arc::new(Mutex::new(SupervisorInner {
                handle: BackendHandle {
                    url: String::new(),
                    bearer_token: String::new(),
                    status: BackendStatus::Starting(BackendStartupStage::CheckingExisting),
                    progress: None,
                },
                child: None,
                starting_child: None,
                generation: 0,
                permanently_stopped: false,
                lease: None,
            })),
        }
    }

    pub fn is_permanently_stopped(&self) -> bool {
        lock_recover(&self.inner).permanently_stopped
    }

    pub fn begin_boot(&self) -> Option<u64> {
        let (generation, stale_starting) = {
            let mut guard = lock_recover(&self.inner);
            if guard.permanently_stopped {
                return None;
            }
            guard.generation = guard.generation.wrapping_add(1);
            (guard.generation, guard.starting_child.take())
        };
        if let Some(stale) = stale_starting {
            boot_log_line(&format!(
                "supervisor_state: reaping superseded starting sidecar (pid {}); \
                 reason=superseded_boot_start",
                stale.child.id()
            ));
            let _ = reap_owned_child_tree(stale.child, &stale.handle);
        }
        Some(generation)
    }

    pub fn is_boot_cancelled(&self, generation: u64) -> bool {
        let guard = lock_recover(&self.inner);
        guard.permanently_stopped || guard.generation != generation
    }

    pub fn snapshot(&self) -> BackendHandle {
        let mut guard = lock_recover(&self.inner);
        if let Some(child) = guard.child.as_mut() {
            match child.try_wait() {
                Ok(Some(status)) => {
                    let message = format!(
                        "The desktop-managed CLIO service exited unexpectedly (code {:?}).",
                        status.code()
                    );
                    boot_log_line(&format!(
                        "managed backend exited after readiness (code {:?})",
                        status.code()
                    ));
                    guard.child = None;
                    guard.handle.status = BackendStatus::Error(message);
                }
                Ok(None) => {}
                Err(error) => {
                    boot_log_line(&format!(
                        "warning: could not inspect managed backend process: {error}"
                    ));
                }
            }
        }
        guard.handle.clone()
    }

    pub fn set_error(&self, msg: String) {
        self.set_status(BackendStatus::Error(msg));
    }

    /// An adopted external listener is never an installation owned by Desktop.
    pub fn owns_child(&self) -> bool {
        let guard = lock_recover(&self.inner);
        guard.child.is_some() || guard.starting_child.is_some()
    }

    pub fn set_status(&self, status: BackendStatus) {
        let mut guard = lock_recover(&self.inner);
        if !matches!(
            status,
            BackendStatus::Starting(BackendStartupStage::InstallingRuntime)
        ) {
            guard.handle.progress = None;
        }
        guard.handle.status = status;
    }

    pub fn set_status_for_boot(&self, generation: u64, status: BackendStatus) -> bool {
        let is_terminal = matches!(
            status,
            BackendStatus::Error(_) | BackendStatus::NeedsInstall
        );
        let stale_starting = {
            let mut guard = lock_recover(&self.inner);
            if guard.permanently_stopped || guard.generation != generation {
                return false;
            }
            if !matches!(
                status,
                BackendStatus::Starting(BackendStartupStage::InstallingRuntime)
            ) {
                guard.handle.progress = None;
            }
            guard.handle.status = status;
            if is_terminal {
                guard.starting_child.take()
            } else {
                None
            }
        };
        if let Some(stale) = stale_starting {
            boot_log_line(&format!(
                "supervisor_state: reaping starting sidecar (pid {}); reason=boot_failed",
                stale.child.id()
            ));
            let _ = reap_owned_child_tree(stale.child, &stale.handle);
        }
        true
    }

    /// Record the runtime preparation's latest progress line for the startup page.
    pub fn set_progress_for_boot(&self, generation: u64, line: &str) {
        let mut guard = lock_recover(&self.inner);
        if guard.permanently_stopped || guard.generation != generation {
            return;
        }
        if matches!(
            guard.handle.status,
            BackendStatus::Starting(BackendStartupStage::InstallingRuntime)
        ) {
            guard.handle.progress = Some(line.to_owned());
        }
    }

    /// Record a server this desktop attached to and register with its client count,
    /// so a server a script started keeps running while the desktop uses it.
    pub fn set_attached_handle_for_boot(&self, generation: u64, handle: BackendHandle) -> bool {
        if self.is_boot_cancelled(generation) {
            return false;
        }
        let lease = matches!(handle.status, BackendStatus::Ready)
            .then(|| supervisor_client_lease::register(&handle.url, &handle.bearer_token))
            .flatten();
        let (accepted, displaced_lease, displaced_child, displaced_starting) = {
            let mut guard = lock_recover(&self.inner);
            if guard.permanently_stopped || guard.generation != generation {
                (false, lease, None, None)
            } else {
                let previous_handle = guard.handle.clone();
                guard.handle = handle;
                let displaced_lease = std::mem::replace(&mut guard.lease, lease);
                let displaced_child = guard.child.take().map(|child| (child, previous_handle));
                let displaced_starting = guard.starting_child.take();
                (true, displaced_lease, displaced_child, displaced_starting)
            }
        };
        if let Some(stale) = displaced_lease {
            supervisor_client_lease::release(&stale);
        }
        if let Some((stale, previous_handle)) = displaced_child {
            boot_log_line(&format!(
                "supervisor_state: reaping previous managed sidecar (pid {}); \
                 reason=attached_to_existing_backend",
                stale.id()
            ));
            let _ = reap_owned_child_tree(stale, &previous_handle);
        }
        if let Some(stale) = displaced_starting {
            boot_log_line(&format!(
                "supervisor_state: reaping superseded starting sidecar (pid {}); \
                 reason=attached_to_existing_backend",
                stale.child.id()
            ));
            let _ = reap_owned_child_tree(stale.child, &stale.handle);
        }
        accepted
    }

    /// Atomically verify this boot generation is still active, spawn the
    /// launcher child, extract its stdio pipes, and transfer `Child` ownership
    /// into `starting_child` under the supervisor lock.
    ///
    /// Performing the final cancellation check, `spawn()`, and ownership
    /// transfer under the same lock closes the race where `shutdown()` returns
    /// `NoChild` after the last cancellation check while a detached boot thread
    /// is mid-spawn. Probes, log-tee threads, and any displaced-child
    /// termination all execute outside the lock.
    pub fn spawn_starting_child<F>(
        &self,
        generation: u64,
        url: String,
        token: String,
        spawn: F,
    ) -> Result<Option<(Option<ChildStdout>, Option<ChildStderr>)>, std::io::Error>
    where
        F: FnOnce() -> std::io::Result<Child>,
    {
        let starting_handle = BackendHandle {
            url,
            bearer_token: token,
            status: BackendStatus::Starting(BackendStartupStage::StartingService),
            progress: None,
        };
        let (pipes, displaced) = {
            let mut guard = lock_recover(&self.inner);
            if guard.permanently_stopped || guard.generation != generation {
                return Ok(None);
            }
            let mut child = spawn()?;
            let stdout = child.stdout.take();
            let stderr = child.stderr.take();
            let displaced = guard.starting_child.replace(StartingChild {
                generation,
                handle: starting_handle,
                child,
            });
            ((stdout, stderr), displaced)
        };
        if let Some(stale) = displaced {
            boot_log_line(&format!(
                "supervisor_state: reaping displaced starting sidecar (pid {}); \
                 reason=superseded_starting_boot",
                stale.child.id()
            ));
            let _ = reap_owned_child_tree(stale.child, &stale.handle);
        }
        Ok(Some(pipes))
    }

    pub(crate) fn poll_starting_child(&self, generation: u64) -> StartingChildPoll {
        let mut guard = lock_recover(&self.inner);
        if guard.permanently_stopped || guard.generation != generation {
            return StartingChildPoll::Cancelled;
        }
        let Some(starting) = guard.starting_child.as_mut() else {
            return StartingChildPoll::Cancelled;
        };
        if starting.generation != generation {
            return StartingChildPoll::Cancelled;
        }
        let poll = starting.child.try_wait();
        match poll {
            Ok(Some(status)) => {
                guard.starting_child = None;
                StartingChildPoll::Exited(status)
            }
            Ok(None) => StartingChildPoll::Running,
            Err(error) => StartingChildPoll::InspectError(error),
        }
    }

    /// Promote the verified starting child to the active Ready backend handle,
    /// reaping any displaced child outside the lock.
    pub fn promote_starting_child(&self, generation: u64) -> bool {
        let (promoted, to_reap) = {
            let mut guard = lock_recover(&self.inner);
            if guard.permanently_stopped || guard.generation != generation {
                let stale = if guard
                    .starting_child
                    .as_ref()
                    .is_some_and(|s| s.generation == generation)
                {
                    guard
                        .starting_child
                        .take()
                        .map(|s| (s.child, s.handle, "boot_cancelled"))
                } else {
                    None
                };
                (false, stale)
            } else if let Some(starting) =
                guard.starting_child.take_if(|s| s.generation == generation)
            {
                let previous_handle = guard.handle.clone();
                let mut ready_handle = starting.handle;
                ready_handle.status = BackendStatus::Ready;
                guard.handle = ready_handle;
                let displaced = guard
                    .child
                    .replace(starting.child)
                    .map(|stale| (stale, previous_handle, "superseded_boot"));
                (true, displaced)
            } else {
                (false, None)
            }
        };
        if let Some((stale, stale_handle, reason)) = to_reap {
            boot_log_line(&format!(
                "warning: reaping displaced sidecar child (pid {}); reason={reason}",
                stale.id()
            ));
            let _ = reap_owned_child_tree(stale, &stale_handle);
        }
        promoted
    }

    /// Reap an in-flight starting child that failed or stalled during readiness
    /// probing, only if this boot generation still owns it.
    pub fn abort_starting_child(&self, generation: u64) {
        let stale = {
            let mut guard = lock_recover(&self.inner);
            guard.starting_child.take_if(|s| s.generation == generation)
        };
        if let Some(starting) = stale {
            let _ = reap_owned_child_tree(starting.child, &starting.handle);
        }
    }

    pub fn shutdown(&self) -> ShutdownOutcome {
        self.shutdown_inner(false)
    }

    /// Permanent shutdown for desktop quit: cancels any in-flight boot, reaps
    /// any active or starting sidecar, and refuses all future `begin_boot()`
    /// attempts atomically under the supervisor lock.
    pub fn shutdown_for_quit(&self) -> ShutdownOutcome {
        self.shutdown_inner(true)
    }

    fn shutdown_inner(&self, permanent: bool) -> ShutdownOutcome {
        let (owned, starting, lease) = {
            let mut guard = lock_recover(&self.inner);
            if permanent {
                guard.permanently_stopped = true;
            }
            guard.generation = guard.generation.wrapping_add(1);
            let owned = guard
                .child
                .take()
                .map(|child| (child, guard.handle.clone()));
            let starting = guard.starting_child.take();
            (owned, starting, guard.lease.take())
        };
        if let Some(lease) = lease {
            supervisor_client_lease::release(&lease);
        }
        match (owned, starting) {
            (Some((child, handle)), starting_opt) => {
                let outcome = reap_owned_child_tree(child, &handle);
                if let Some(starting) = starting_opt {
                    boot_log_line(&format!(
                        "supervisor_shutdown: reaping additional in-flight starting sidecar (pid {})",
                        starting.child.id()
                    ));
                    let _ = reap_owned_child_tree(starting.child, &starting.handle);
                }
                outcome
            }
            (None, Some(starting)) => {
                boot_log_line(&format!(
                    "supervisor_shutdown: reaping in-flight starting sidecar on cold quit (pid {})",
                    starting.child.id()
                ));
                reap_owned_child_tree(starting.child, &starting.handle)
            }
            (None, None) => ShutdownOutcome::NoChild,
        }
    }
}

impl Default for SupervisorState {
    fn default() -> Self {
        Self::new_starting()
    }
}
