//! Keeping a plugin's page in its frame, where the content policy cannot.
//!
//! A page's headers stop its requests and its navigation. They say nothing of a connection
//! the engine opens ahead of a request, which carries out the name it looks up. WebKitGTK
//! does that for `<link rel="preconnect">` and for a link that wants a new window, so this
//! turns the two features off for the whole webview. CLIO's own interface uses neither.
//!
//! The app names its engine when it opens a page (`view_engine`), and the service answers
//! how well that engine keeps the page in (clio-agent `gact/views/containment.py`).

use serde::Serialize;

/// The engine as clio-agent's `EngineName` has it, with its version or an empty string.
#[derive(Clone, Debug, Serialize)]
pub(crate) struct ViewEngine {
    name: &'static str,
    version: String,
}

/// Close what the engine opens on a page's behalf, for every webview.
pub(crate) fn plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("view-containment")
        .on_webview_ready(|_webview| {
            #[cfg(target_os = "linux")]
            if let Err(error) = _webview.with_webview(|platform| {
                use gtk::glib::translate::ToGlibPtr;
                let widget: *mut gtk::ffi::GtkWidget =
                    gtk::prelude::Cast::upcast_ref::<gtk::Widget>(&platform.inner())
                        .to_glib_none()
                        .0;
                // SAFETY: Tauri runs this on the GTK thread, with the live WebKitWebView.
                unsafe { webkit::turn_off_early_connections(widget.cast()) };
            }) {
                eprintln!("Could not reach the webview's settings: {error}");
            }
        })
        .build()
}

/// The engine this app shows a plugin's page in.
#[tauri::command]
pub(crate) fn view_engine() -> ViewEngine {
    let version = tauri::webview_version().unwrap_or_default();
    #[cfg(target_os = "windows")]
    let name = "webview2";
    #[cfg(target_os = "macos")]
    let name = "wkwebview";
    #[cfg(target_os = "linux")]
    let name = if webkit::early_connections_are_off() {
        "webkitgtk"
    } else {
        "other"
    };
    ViewEngine {
        name,
        version: numbers(&version),
    }
}

/// `version` when it is numbers and dots, else empty: the service takes nothing else.
fn numbers(version: &str) -> String {
    let fits = version.len() <= 40
        && version
            .split('.')
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()));
    if fits {
        version.to_owned()
    } else {
        String::new()
    }
}

#[cfg(target_os = "linux")]
pub(crate) mod webkit {
    use std::ffi::{c_char, c_int, c_void, CStr};
    use std::sync::atomic::{AtomicBool, Ordering};

    const EARLY_CONNECTIONS: [&str; 2] = ["LinkPreconnect", "LinkDNSPrefetch"];
    static OFF: AtomicBool = AtomicBool::new(false);

    pub(super) fn early_connections_are_off() -> bool {
        OFF.load(Ordering::Acquire)
    }

    /// WebKitGTK 2.42 brought these functions; an older library lacks them, and the app must
    /// still start there, so they are looked up and not linked.
    ///
    /// SAFETY: `F` must be the type of the C function of that name.
    pub(crate) unsafe fn function<F: Copy>(name: &CStr) -> Option<F> {
        const { assert!(size_of::<F>() == size_of::<*mut c_void>()) };
        let address = unsafe { libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr()) };
        (!address.is_null()).then(|| unsafe { std::mem::transmute_copy(&address) })
    }

    /// Turn the features off for one webview, and note whether that worked.
    ///
    /// SAFETY: `webview` must be a live WebKitWebView, on the GTK thread.
    pub(super) unsafe fn turn_off_early_connections(webview: *mut c_void) {
        let off = unsafe { turn_off(webview) }.is_some();
        OFF.store(off, Ordering::Release);
        if !off {
            eprintln!(
                "This WebKitGTK cannot turn off {}; a plugin's page is less contained.",
                EARLY_CONNECTIONS.join(" and ")
            );
        }
    }

    unsafe fn turn_off(webview: *mut c_void) -> Option<()> {
        type Pointer = unsafe extern "C" fn(*mut c_void) -> *mut c_void;
        unsafe {
            let settings_of: Pointer = function(c"webkit_web_view_get_settings")?;
            let all: unsafe extern "C" fn() -> *mut c_void =
                function(c"webkit_settings_get_all_features")?;
            let length: unsafe extern "C" fn(*mut c_void) -> usize =
                function(c"webkit_feature_list_get_length")?;
            let get: unsafe extern "C" fn(*mut c_void, usize) -> *mut c_void =
                function(c"webkit_feature_list_get")?;
            let unref: unsafe extern "C" fn(*mut c_void) = function(c"webkit_feature_list_unref")?;
            let identifier: unsafe extern "C" fn(*mut c_void) -> *const c_char =
                function(c"webkit_feature_get_identifier")?;
            let enable: unsafe extern "C" fn(*mut c_void, *mut c_void, c_int) =
                function(c"webkit_settings_set_feature_enabled")?;
            let enabled: unsafe extern "C" fn(*mut c_void, *mut c_void) -> c_int =
                function(c"webkit_settings_get_feature_enabled")?;

            let settings = settings_of(webview);
            let features = all();
            let mut closed = 0;
            for index in 0..length(features) {
                let feature = get(features, index);
                let name = CStr::from_ptr(identifier(feature)).to_string_lossy();
                if EARLY_CONNECTIONS.contains(&name.as_ref()) {
                    enable(settings, feature, 0);
                    closed += usize::from(enabled(settings, feature) == 0);
                }
            }
            unref(features);
            (closed == EARLY_CONNECTIONS.len()).then_some(())
        }
    }
}
