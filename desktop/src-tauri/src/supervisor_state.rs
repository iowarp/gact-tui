//! Shared supervisor state threaded through the lifecycle.
//!
//! The `Arc<Mutex<_>>` holding the current backend handle/status and the
//! spawned child; reaps the prior child's process tree on replacement (racing
//! boots must not orphan the displaced launcher+clio tree) and recovers from
//! lock poisoning so one worker panic can't take the desktop down.

use std::{
    process::Child,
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

#[derive(Clone)]
pub struct SupervisorState {
    inner: Arc<Mutex<SupervisorInner>>,
}

struct SupervisorInner {
    handle: BackendHandle,
    child: Option<Child>,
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
                lease: None,
            })),
        }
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
        lock_recover(&self.inner).child.is_some()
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

    /// Record the runtime preparation's latest progress line for the startup page.
    pub fn set_progress(&self, line: &str) {
        let mut guard = lock_recover(&self.inner);
        if matches!(
            guard.handle.status,
            BackendStatus::Starting(BackendStartupStage::InstallingRuntime)
        ) {
            guard.handle.progress = Some(line.to_owned());
        }
    }

    pub fn set_handle(&self, handle: BackendHandle) {
        lock_recover(&self.inner).handle = handle;
    }

    /// Record a server this desktop attached to and register with its client count,
    /// so a server a script started keeps running while the desktop uses it.
    pub fn set_attached_handle(&self, handle: BackendHandle) {
        let lease = matches!(handle.status, BackendStatus::Ready)
            .then(|| supervisor_client_lease::register(&handle.url, &handle.bearer_token))
            .flatten();
        let displaced = {
            let mut guard = lock_recover(&self.inner);
            guard.handle = handle;
            std::mem::replace(&mut guard.lease, lease)
        };
        if let Some(stale) = displaced {
            supervisor_client_lease::release(&stale);
        }
    }

    /// Record the booted backend handle and its child, reaping any child the
    /// new one displaces.
    ///
    /// Racing boots (a `restart()` from an install/repair/update completion
    /// while an earlier boot is still inside `spawn_and_probe`) both land
    /// here; dropping the displaced `Child` would NOT kill it — the old
    /// launcher+clio tree would run unsupervised until app exit. The reap
    /// happens after the lock is released so `get_backend` polls aren't
    /// blocked for the kill's grace period.
    pub fn set_handle_and_child(&self, handle: BackendHandle, child: Child) {
        let displaced = {
            let mut guard = lock_recover(&self.inner);
            let previous_handle = guard.handle.clone();
            guard.handle = handle;
            guard
                .child
                .replace(child)
                .map(|stale| (stale, previous_handle))
        };
        if let Some((stale, previous_handle)) = displaced {
            boot_log_line(&format!(
                "warning: reaping displaced sidecar child (pid {}); reason=superseded_boot — \
                 a newer boot registered its child while this one was still recorded",
                stale.id()
            ));
            let _ = reap_owned_child_tree(stale, &previous_handle);
        }
    }

    pub fn shutdown(&self) -> ShutdownOutcome {
        let (owned, lease) = {
            let mut guard = lock_recover(&self.inner);
            let owned = guard
                .child
                .take()
                .map(|child| (child, guard.handle.clone()));
            (owned, guard.lease.take())
        };
        if let Some(lease) = lease {
            supervisor_client_lease::release(&lease);
        }
        if let Some((child, handle)) = owned {
            reap_owned_child_tree(child, &handle)
        } else {
            ShutdownOutcome::NoChild
        }
    }
}

impl Default for SupervisorState {
    fn default() -> Self {
        Self::new_starting()
    }
}
