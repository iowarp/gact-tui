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
use crate::supervisor_shutdown::reap_owned_child_tree;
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
            reap_owned_child_tree(stale, &previous_handle);
        }
    }

    pub fn shutdown(&self) {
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
            reap_owned_child_tree(child, &handle);
        }
    }
}

impl Default for SupervisorState {
    fn default() -> Self {
        Self::new_starting()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_state_starts_with_empty_starting_handle() {
        let state = SupervisorState::new_starting();
        let handle = state.snapshot();
        assert!(handle.url.is_empty());
        assert!(handle.bearer_token.is_empty());
        assert!(matches!(
            handle.status,
            BackendStatus::Starting(BackendStartupStage::CheckingExisting)
        ));
    }

    #[test]
    fn status_and_handle_updates_are_reflected_in_snapshot() {
        let state = SupervisorState::new_starting();
        state.set_error("boom".into());
        assert!(matches!(
            state.snapshot().status,
            BackendStatus::Error(ref detail) if detail == "boom"
        ));

        state.set_handle(BackendHandle {
            url: "http://127.0.0.1:17800".into(),
            bearer_token: "token".into(),
            status: BackendStatus::Ready,
            progress: None,
        });
        let handle = state.snapshot();
        assert_eq!(handle.url, "http://127.0.0.1:17800");
        assert_eq!(handle.bearer_token, "token");
        assert!(matches!(handle.status, BackendStatus::Ready));
    }

    #[test]
    fn shutdown_does_not_mutate_an_attached_backend_handle() {
        let state = SupervisorState::new_starting();
        state.set_handle(BackendHandle {
            url: "http://127.0.0.1:17800".into(),
            bearer_token: String::new(),
            status: BackendStatus::Ready,
            progress: None,
        });

        state.shutdown();

        let handle = state.snapshot();
        assert_eq!(handle.url, "http://127.0.0.1:17800");
        assert!(matches!(handle.status, BackendStatus::Ready));
    }

    #[test]
    fn snapshot_turns_an_exited_owned_child_into_a_recoverable_error() {
        use std::thread;
        use std::time::Duration;

        #[cfg(windows)]
        let child = std::process::Command::new("cmd")
            .args(["/C", "exit", "23"])
            .spawn()
            .expect("spawn exiting child");
        #[cfg(not(windows))]
        let child = std::process::Command::new("sh")
            .args(["-c", "exit 23"])
            .spawn()
            .expect("spawn exiting child");

        let state = SupervisorState::new_starting();
        state.set_handle_and_child(
            BackendHandle {
                url: "http://127.0.0.1:17800".into(),
                bearer_token: "token".into(),
                status: BackendStatus::Ready,
                progress: None,
            },
            child,
        );
        // Wait for the child's real exit to surface rather than guessing how
        // long process start-up takes; the deadline only backstops a hang.
        let deadline = std::time::Instant::now() + Duration::from_secs(30);
        let mut handle = state.snapshot();
        while matches!(handle.status, BackendStatus::Ready) && std::time::Instant::now() < deadline
        {
            thread::sleep(Duration::from_millis(25));
            handle = state.snapshot();
        }
        assert!(matches!(
            handle.status,
            BackendStatus::Error(ref detail)
                if detail.contains("exited unexpectedly") && detail.contains("23")
        ));
    }

    /// Spawn a quiet long-running child the test can use as a stand-in for
    /// the launcher process.
    fn spawn_sleeper() -> Child {
        use std::process::{Command, Stdio};
        #[cfg(windows)]
        let mut cmd = {
            let mut c = Command::new("cmd");
            c.args(["/C", "ping -n 300 127.0.0.1 >NUL"]);
            c
        };
        #[cfg(unix)]
        let mut cmd = {
            let mut c = Command::new("sleep");
            c.arg("300");
            c
        };
        cmd.stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn sleeper child")
    }

    /// Liveness probe pinned to the exact process a test spawned.
    ///
    /// Windows opens its own handle while the `Child` still holds one, so
    /// the PID cannot have been reused, and keeps it for the probe's
    /// lifetime. Liveness is then `GetExitCodeProcess` on that handle. The
    /// previous probe spawned `tasklist /FI "PID eq N"` and searched its
    /// stdout. It reported a live sleeper as dead on a loaded Windows
    /// runner even though no reap path can reach a process that is not a
    /// descendant of the displaced child.
    struct ProcessProbe {
        pid: u32,
        #[cfg(windows)]
        handle: windows_sys::Win32::Foundation::HANDLE,
    }

    impl ProcessProbe {
        fn of(child: &Child) -> Self {
            let pid = child.id();
            #[cfg(windows)]
            {
                use windows_sys::Win32::System::Threading::{
                    OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION,
                };
                let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
                assert!(!handle.is_null(), "open a probe handle for pid {pid}");
                Self { pid, handle }
            }
            #[cfg(unix)]
            {
                Self { pid }
            }
        }

        /// `None` while the process runs; its exit code once it has exited.
        /// Unix reports a reaped or missing process as `Some(-1)`.
        fn exit_code(&self) -> Option<i64> {
            #[cfg(windows)]
            {
                use windows_sys::Win32::{
                    Foundation::STILL_ACTIVE, System::Threading::GetExitCodeProcess,
                };
                let mut code: u32 = 0;
                let ok = unsafe { GetExitCodeProcess(self.handle, &mut code) };
                assert!(ok != 0, "read the exit code of pid {}", self.pid);
                (code != STILL_ACTIVE as u32).then_some(code as i64)
            }
            #[cfg(unix)]
            {
                let alive = unsafe { libc::kill(self.pid as i32, 0) == 0 };
                (!alive).then_some(-1)
            }
        }

        fn alive(&self) -> bool {
            self.exit_code().is_none()
        }
    }

    #[cfg(windows)]
    impl Drop for ProcessProbe {
        fn drop(&mut self) {
            unsafe {
                windows_sys::Win32::Foundation::CloseHandle(self.handle);
            }
        }
    }

    /// Issue #228: replacing the recorded child (racing boots — a `restart()`
    /// from install/repair/update completing while an earlier boot is still
    /// inside `spawn_and_probe`) must REAP the child being displaced, not
    /// silently drop the `Child` handle (dropping does not kill the process
    /// — the old launcher+clio tree would run unsupervised until app exit).
    #[test]
    fn replacing_the_child_reaps_the_previous_one() {
        use std::time::{Duration, Instant};

        let handle = BackendHandle {
            url: "http://127.0.0.1:17800".into(),
            bearer_token: "tok".into(),
            status: BackendStatus::Ready,
            progress: None,
        };

        let state = SupervisorState::new_starting();
        let first = spawn_sleeper();
        let first_probe = ProcessProbe::of(&first);
        state.set_handle_and_child(handle.clone(), first);
        assert!(first_probe.alive(), "sanity: first child should be alive");

        let second = spawn_sleeper();
        let second_probe = ProcessProbe::of(&second);
        state.set_handle_and_child(handle, second);

        // The displaced child must die. Allow generous time: the unix reap
        // path grants a 3 s SIGTERM grace before the direct SIGKILL.
        let deadline = Instant::now() + Duration::from_secs(10);
        while first_probe.alive() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(100));
        }
        let first_alive = first_probe.alive();
        // The replacement child must stay recorded and alive.
        let second_exit = second_probe.exit_code();

        // Clean up the survivor through the normal shutdown path before
        // asserting, so a failure doesn't leak sleepers on the test box.
        state.shutdown();

        assert!(
            !first_alive,
            "old child (pid {}) still running after replacement — leaked process tree",
            first_probe.pid
        );
        assert!(
            second_exit.is_none(),
            "new child (pid {}) must not be reaped by its own registration (exit code {second_exit:?})",
            second_probe.pid
        );
    }

    #[test]
    fn shutdown_reaps_the_recorded_owned_child() {
        use std::time::{Duration, Instant};

        let state = SupervisorState::new_starting();
        let child = spawn_sleeper();
        let probe = ProcessProbe::of(&child);
        state.set_handle_and_child(
            BackendHandle {
                url: "http://127.0.0.1:52341".into(),
                bearer_token: "owned-token".into(),
                status: BackendStatus::Ready,
                progress: None,
            },
            child,
        );
        assert!(probe.alive(), "sanity: owned child should be alive");

        state.shutdown();

        let deadline = Instant::now() + Duration::from_secs(10);
        while probe.alive() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(100));
        }
        assert!(
            !probe.alive(),
            "owned child (pid {}) survived supervisor shutdown",
            probe.pid
        );
    }

    /// A thread panicking while holding the state lock poisons the mutex.
    /// `lock_recover` must still hand back the (structurally intact) inner
    /// state so later commands keep working instead of cascading panics that
    /// would take the whole desktop down.
    #[test]
    fn state_survives_a_poisoning_panic() {
        let state = SupervisorState::new_starting();
        state.set_handle(BackendHandle {
            url: "http://127.0.0.1:17800".into(),
            bearer_token: "tok".into(),
            status: BackendStatus::Ready,
            progress: None,
        });

        // Poison the mutex: panic inside a thread while holding the lock.
        let poisoner = state.clone();
        let _ = std::thread::spawn(move || {
            let _guard = lock_recover(&poisoner.inner);
            panic!("simulated panic while holding the state lock");
        })
        .join();

        // The mutex is now poisoned, but reads/writes still recover.
        let handle = state.snapshot();
        assert_eq!(handle.url, "http://127.0.0.1:17800");
        assert!(matches!(handle.status, BackendStatus::Ready));

        state.set_error("after-poison".into());
        assert!(matches!(
            state.snapshot().status,
            BackendStatus::Error(ref d) if d == "after-poison"
        ));
    }
}
