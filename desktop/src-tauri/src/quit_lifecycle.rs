//! Process-wide native Quit & Exit lifecycle coordinator.
//!
//! Coordinates every exit entry point — tray Quit, UI `quit_clio`, `restart_clio`,
//! native `WindowEvent::CloseRequested` / `Destroyed`, and Tauri
//! `RunEvent::ExitRequested` / `Exit` — through one explicit state machine
//! (`Idle -> InProgress -> Completed`) so:
//!
//! 1. Teardown (`shutdown_owned_services`) runs at most once per process.
//! 2. `RunEvent::ExitRequested` blocks premature event-loop teardown even when
//!    an external caller supplies `code: Some(...)`, until teardown has
//!    actually completed.
//! 3. `RunEvent::Exit` never returns mid-teardown and terminates the process
//!    while a background `request_quit` / `restart_keeping_relays` thread is
//!    still reaping the sidecar, runtime root, or idle `clio-core` daemon; it
//!    runs synchronous teardown if `Idle`, waits on the completion condvar if
//!    `InProgress`, or returns immediately if `Completed`.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Condvar, Mutex, MutexGuard,
};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum QuitPhase {
    Idle,
    InProgress,
    Completed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct ExitRequestedDecision {
    pub(crate) prevent_exit: bool,
    pub(crate) trigger_quit_exit_code: Option<i32>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum NativeExitAction {
    RanSyncTeardown,
    WaitedForInFlightTeardown,
    AlreadyCompleted,
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CloseRequestedDecision {
    PromptUser,
    IgnoreWhileQuitting,
    AllowClose,
}

pub(crate) struct QuitCoordinator {
    phase: Mutex<QuitPhase>,
    completed: Condvar,
    native_exit_entered: AtomicBool,
}

pub(crate) struct QuitCompletionGuard<'a> {
    coordinator: &'a QuitCoordinator,
}

impl Drop for QuitCompletionGuard<'_> {
    fn drop(&mut self) {
        self.coordinator.mark_completed();
    }
}

impl QuitCoordinator {
    pub(crate) const fn new() -> Self {
        Self {
            phase: Mutex::new(QuitPhase::Idle),
            completed: Condvar::new(),
            native_exit_entered: AtomicBool::new(false),
        }
    }

    fn lock_phase(&self) -> MutexGuard<'_, QuitPhase> {
        self.phase
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub(crate) fn phase(&self) -> QuitPhase {
        *self.lock_phase()
    }

    /// Atomically claims the single quit attempt for this coordinator.
    pub(crate) fn claim_quit(&self) -> bool {
        let mut phase = self.lock_phase();
        if *phase == QuitPhase::Idle {
            *phase = QuitPhase::InProgress;
            true
        } else {
            false
        }
    }

    pub(crate) fn is_quit_started(&self) -> bool {
        self.phase() != QuitPhase::Idle
    }

    pub(crate) fn is_quit_completed(&self) -> bool {
        self.phase() == QuitPhase::Completed
    }

    pub(crate) fn is_native_exit_entered(&self) -> bool {
        self.native_exit_entered.load(Ordering::SeqCst)
    }

    pub(crate) fn mark_completed(&self) {
        let mut phase = self.lock_phase();
        *phase = QuitPhase::Completed;
        drop(phase);
        self.completed.notify_all();
    }

    /// Returns a panic-safe guard that marks teardown complete and wakes any
    /// `RunEvent::Exit` waiter when dropped.
    pub(crate) fn complete_guard(&self) -> QuitCompletionGuard<'_> {
        QuitCompletionGuard { coordinator: self }
    }

    /// Decision for `tauri::RunEvent::ExitRequested { code, api, .. }`.
    pub(crate) fn handle_exit_requested(
        &self,
        code: Option<i32>,
        restart_exit_code: i32,
    ) -> ExitRequestedDecision {
        // `AppHandle::restart` (e.g. plugin-process `relaunch()`, updater)
        // is a restart, not a quit: Tauri ignores `prevent_exit` for this
        // exit code anyway, and `RunEvent::Exit` runs or awaits teardown
        // keeping relays open.
        if code == Some(restart_exit_code) {
            return ExitRequestedDecision {
                prevent_exit: false,
                trigger_quit_exit_code: None,
            };
        }
        if self.is_quit_completed() {
            return ExitRequestedDecision {
                prevent_exit: false,
                trigger_quit_exit_code: None,
            };
        }
        // Prevent premature event-loop teardown while quit has not finished
        // (both `code: None` from native last-window close AND `code: Some(c)`
        // from external callers like `plugin-process::exit`). Once teardown
        // completes, `request_quit_with_exit_code` re-invokes `app.exit(c)`,
        // which observes `is_quit_completed() == true` and exits cleanly.
        ExitRequestedDecision {
            prevent_exit: true,
            trigger_quit_exit_code: Some(code.unwrap_or(0)),
        }
    }

    /// Handler for `tauri::RunEvent::Exit`.
    ///
    /// - If no quit has started (`Idle`), claims quit and runs synchronous
    ///   teardown on the exit thread (e.g. Windows `WM_ENDSESSION` or
    ///   `relaunch()`).
    /// - If a background quit/restart teardown thread is currently running
    ///   (`InProgress`), blocks until it completes so the process is never
    ///   terminated mid-teardown.
    /// - If teardown already finished (`Completed`), returns immediately.
    pub(crate) fn handle_native_exit<F>(&self, run_sync_teardown: F) -> NativeExitAction
    where
        F: FnOnce(),
    {
        self.native_exit_entered.store(true, Ordering::SeqCst);
        let mut phase = self.lock_phase();
        match *phase {
            QuitPhase::Idle => {
                *phase = QuitPhase::InProgress;
                drop(phase);
                let _complete = self.complete_guard();
                run_sync_teardown();
                NativeExitAction::RanSyncTeardown
            }
            QuitPhase::InProgress => {
                while *phase == QuitPhase::InProgress {
                    phase = self
                        .completed
                        .wait(phase)
                        .unwrap_or_else(|poisoned| poisoned.into_inner());
                }
                NativeExitAction::WaitedForInFlightTeardown
            }
            QuitPhase::Completed => NativeExitAction::AlreadyCompleted,
        }
    }

    /// Decision for non-macOS `tauri::WindowEvent::CloseRequested`.
    #[cfg_attr(target_os = "macos", allow(dead_code))]
    pub(crate) fn handle_windows_close_requested(&self) -> CloseRequestedDecision {
        match self.phase() {
            QuitPhase::Idle => CloseRequestedDecision::PromptUser,
            QuitPhase::InProgress => CloseRequestedDecision::IgnoreWhileQuitting,
            QuitPhase::Completed => CloseRequestedDecision::AllowClose,
        }
    }

    /// Whether destroying `window_label` should initiate whole-app quit.
    pub(crate) fn should_quit_on_window_destroyed(
        &self,
        window_label: &str,
        main_label: &str,
    ) -> bool {
        window_label == main_label
    }
}

static PROCESS_QUIT: QuitCoordinator = QuitCoordinator::new();

pub(crate) fn claim_quit() -> bool {
    PROCESS_QUIT.claim_quit()
}

pub(crate) fn is_quit_started() -> bool {
    PROCESS_QUIT.is_quit_started()
}

pub(crate) fn is_native_exit_entered() -> bool {
    PROCESS_QUIT.is_native_exit_entered()
}

pub(crate) fn complete_guard() -> QuitCompletionGuard<'static> {
    PROCESS_QUIT.complete_guard()
}

pub(crate) fn handle_exit_requested(
    code: Option<i32>,
    restart_exit_code: i32,
) -> ExitRequestedDecision {
    PROCESS_QUIT.handle_exit_requested(code, restart_exit_code)
}

pub(crate) fn handle_native_exit<F>(run_sync_teardown: F) -> NativeExitAction
where
    F: FnOnce(),
{
    PROCESS_QUIT.handle_native_exit(run_sync_teardown)
}

#[cfg_attr(target_os = "macos", allow(dead_code))]
pub(crate) fn handle_windows_close_requested() -> CloseRequestedDecision {
    PROCESS_QUIT.handle_windows_close_requested()
}

pub(crate) fn should_quit_on_window_destroyed(window_label: &str, main_label: &str) -> bool {
    PROCESS_QUIT.should_quit_on_window_destroyed(window_label, main_label)
}
