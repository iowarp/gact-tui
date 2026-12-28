//! The main window opens hidden on a dark background and is revealed once the page has
//! committed its first frame, so launch never flashes an unpainted white WebView (#739).

use std::{
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};
use tauri::{window::Color, Manager, Runtime, WebviewWindow, WebviewWindowBuilder};

/// The window that is held back until the page reports its first frame.
pub(crate) const STARTUP_WINDOW: &str = "main";

/// The default Dark theme's page background (`#1e1c19` in themes.css).
const STARTUP_BACKGROUND: Color = Color(0x1e, 0x1c, 0x19, 255);

/// Skip Edge browser-only consumer features when launching the embedded WebView2
/// host on Windows so startup does not spin up onboarding, translation, cloud
/// optimization hints, or Cast discovery before the first frame commits.
#[cfg(target_os = "windows")]
const WINDOWS_BROWSER_ARGS: &str =
    "--no-first-run --disable-features=msEdgeOnRamp,Translate,OptimizationHints,MediaRouter";

/// Reveal the window anyway when the page never reports its first frame.
const REVEAL_FALLBACK: Duration = Duration::from_millis(2_500);

static LAUNCH_START: OnceLock<Instant> = OnceLock::new();
static SETUP_ENTERED: OnceLock<Instant> = OnceLock::new();
static WEBVIEW_CREATED: OnceLock<Instant> = OnceLock::new();

pub(crate) fn record_launch_start() {
    let _ = LAUNCH_START.set(Instant::now());
}

pub(crate) fn record_setup_entered() {
    let _ = SETUP_ENTERED.set(Instant::now());
}

pub(crate) fn record_webview_created() {
    let _ = WEBVIEW_CREATED.set(Instant::now());
}

fn elapsed_since_launch(at: Option<&Instant>) -> String {
    match (LAUNCH_START.get(), at) {
        (Some(start), Some(instant)) => {
            format!("{:.3}s", instant.saturating_duration_since(*start).as_secs_f64())
        }
        _ => "n/a".to_owned(),
    }
}

type AfterReveal = Box<dyn FnOnce() + Send>;

/// Reveal state plus the work held back until the window is on screen.
struct RevealState {
    revealed: bool,
    cancelled: bool,
    pending: Vec<AfterReveal>,
}

impl RevealState {
    const fn new() -> Self {
        Self {
            revealed: false,
            cancelled: false,
            pending: Vec::new(),
        }
    }

    /// Queue `task` until the reveal, hand it back when already shown, or drop
    /// it once desktop quit has cancelled any pending reveal.
    fn defer(&mut self, task: AfterReveal) -> Option<AfterReveal> {
        if self.cancelled {
            None
        } else if self.revealed {
            Some(task)
        } else {
            self.pending.push(task);
            None
        }
    }

    /// Mark the window revealed and return the queued work, or `None` if it
    /// was already revealed or cancelled by desktop quit.
    fn reveal(&mut self) -> Option<Vec<AfterReveal>> {
        if self.cancelled || std::mem::replace(&mut self.revealed, true) {
            None
        } else {
            Some(std::mem::take(&mut self.pending))
        }
    }

    /// Cancel any pending reveal and drop queued startup work on desktop quit.
    fn cancel(&mut self) {
        self.cancelled = true;
        self.pending.clear();
    }
}

static REVEAL: Mutex<RevealState> = Mutex::new(RevealState::new());

fn reveal_state() -> std::sync::MutexGuard<'static, RevealState> {
    REVEAL.lock().unwrap_or_else(|e| e.into_inner())
}

/// Prevent any deferred startup reveal (`reveal_after_fallback` or late
/// `reveal_startup_window`) from re-showing the window or launching backend
/// boot once desktop quit has begun.
pub(crate) fn cancel_pending_reveal() {
    reveal_state().cancel();
}

/// Run `task` once the startup window is visible, or now if it already is.
/// AppKit does not present an alert raised while the app has no visible
/// window, so prompts shown at launch must wait for the reveal (#739 C3).
pub(crate) fn after_reveal(task: impl FnOnce() + Send + 'static) {
    let ready = reveal_state().defer(Box::new(task));
    if let Some(task) = ready {
        task();
    }
}

/// Marks the page as hosted by this desktop app, as opposed to any Tauri WebView, and
/// reports the agent address the desktop resolved from the agent's config (#739 B7).
pub(crate) fn desktop_marker_script(version: &str) -> String {
    marker_script(version, &crate::agent_port::agent_endpoint())
}

fn marker_script(version: &str, agent_endpoint: &str) -> String {
    let quote = |value: &str| serde_json::to_string(value).unwrap_or_else(|_| "\"\"".to_owned());
    let (version, agent_endpoint) = (quote(version), quote(agent_endpoint));
    format!(
        "Object.defineProperty(window,'__CLIO_DESKTOP__',\
         {{value:Object.freeze({{version:{version},agentEndpoint:{agent_endpoint}}}),\
         configurable:false,enumerable:false}});"
    )
}

/// Hold the startup window back until [`reveal_startup_window`] or the fallback shows it.
pub(crate) fn prepare<'a, R: Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    version: &str,
) -> WebviewWindowBuilder<'a, R, M> {
    let builder = builder
        .visible(false)
        .background_color(STARTUP_BACKGROUND)
        .initialization_script(desktop_marker_script(version));
    #[cfg(target_os = "windows")]
    let builder = builder.additional_browser_args(WINDOWS_BROWSER_ARGS);
    builder
}

pub(crate) fn reveal_after_fallback<R: Runtime>(window: WebviewWindow<R>) {
    std::thread::spawn(move || {
        std::thread::sleep(REVEAL_FALLBACK);
        reveal(&window, "fallback");
    });
}

fn reveal<R: Runtime>(window: &WebviewWindow<R>, source: &str) {
    if crate::quit_lifecycle::is_quit_started() {
        cancel_pending_reveal();
        return;
    }
    let Some(pending) = reveal_state().reveal() else {
        return;
    };
    if crate::quit_lifecycle::is_quit_started() {
        return;
    }
    let now = Instant::now();
    eprintln!(
        "Startup window checkpoint: setup={} webview_created={} revealed={} source={source}",
        elapsed_since_launch(SETUP_ENTERED.get()),
        elapsed_since_launch(WEBVIEW_CREATED.get()),
        elapsed_since_launch(Some(&now)),
    );
    let _ = window.show();
    let _ = window.set_focus();
    for task in pending {
        if crate::quit_lifecycle::is_quit_started() {
            break;
        }
        task();
    }
}

/// Called by the page after its first committed frame.
#[tauri::command]
pub(crate) fn reveal_startup_window<R: Runtime>(window: WebviewWindow<R>) {
    if window.label() == STARTUP_WINDOW {
        reveal(&window, "page");
    }
}
