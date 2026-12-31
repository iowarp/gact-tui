//! Keeping the app's page alive where the computer cannot play sound.
//!
//! WebKitGTK plays sound and video with GStreamer. Without the element `autoaudiosink`, of
//! GStreamer's "good" plugins, it ends its web process the moment any page plays something, and
//! the app's own page is in that process. The packages of the app ask for those plugins. On a
//! computer that lacks them all the same, this turns media off for the webview: a page that plays
//! something reads the error a browser gives for media it cannot play, and the app says once that
//! this computer has no sound (`view_media_missing`).

use tauri::plugin::TauriPlugin;

/// What a page meets in place of media. With media off a `<video>` or `<audio>` is a plain
/// element; `new Audio()` still makes a real one, which is what ends the process.
#[cfg(target_os = "linux")]
const WITHOUT_MEDIA: &str = r#"(() => {
  const refuse = () => Promise.reject(new DOMException(
    'This computer cannot play sound or video: GStreamer has no autoaudiosink.',
    'NotSupportedError'));
  const plain = HTMLElement.prototype;
  plain.play = refuse;
  plain.pause = () => undefined;
  plain.load = () => undefined;
  plain.canPlayType = () => '';
  window.Audio = function Audio(src) {
    const element = document.createElement('audio');
    if (src !== undefined) element.setAttribute('src', src);
    return element;
  };
})()"#;

/// Turn media off for every webview of a computer that cannot play it.
pub(crate) fn plugin() -> TauriPlugin<tauri::Wry> {
    let plugin = tauri::plugin::Builder::new("view-media");
    #[cfg(target_os = "linux")]
    let plugin = if gstreamer::cannot_play_sound() {
        eprintln!("GStreamer has no autoaudiosink, so pages play no sound or video.");
        plugin
            .js_init_script_on_all_frames(WITHOUT_MEDIA)
            .on_webview_ready(|webview| {
                if let Err(error) = webview.with_webview(|platform| {
                    use gtk::glib::translate::ToGlibPtr;
                    let widget: *mut gtk::ffi::GtkWidget =
                        gtk::prelude::Cast::upcast_ref::<gtk::Widget>(&platform.inner())
                            .to_glib_none()
                            .0;
                    // SAFETY: Tauri runs this on the GTK thread, with the live WebKitWebView.
                    if unsafe { gstreamer::turn_media_off(widget.cast()) }.is_none() {
                        eprintln!("This WebKitGTK cannot turn media off.");
                    }
                }) {
                    eprintln!("Could not reach the webview's settings: {error}");
                }
            })
    } else {
        plugin
    };
    plugin.build()
}

/// Whether media is off here because GStreamer lacks what plays sound.
#[tauri::command]
pub(crate) fn view_media_missing() -> bool {
    #[cfg(target_os = "linux")]
    return gstreamer::cannot_play_sound();
    #[cfg(not(target_os = "linux"))]
    false
}

#[cfg(target_os = "linux")]
mod gstreamer {
    use std::ffi::{c_char, c_int, c_void, CStr};
    use std::ptr::null_mut;
    use std::sync::LazyLock;

    use crate::view_containment::webkit::function;

    static MISSING: LazyLock<bool> = LazyLock::new(|| {
        // SAFETY: the types are those of GStreamer 1.0's functions, and null asks for no
        // arguments and no error.
        unsafe { has(c"autoaudiosink") == Some(false) }
    });

    /// Known by asking GStreamer itself, which WebKit has loaded into this process. It takes a
    /// few milliseconds, once.
    pub(super) fn cannot_play_sound() -> bool {
        *MISSING
    }

    /// SAFETY: `webview` must be a live WebKitWebView, on the GTK thread.
    pub(super) unsafe fn turn_media_off(webview: *mut c_void) -> Option<()> {
        unsafe {
            let settings_of: unsafe extern "C" fn(*mut c_void) -> *mut c_void =
                function(c"webkit_web_view_get_settings")?;
            let enable: unsafe extern "C" fn(*mut c_void, c_int) =
                function(c"webkit_settings_set_enable_media")?;
            enable(settings_of(webview), 0);
        }
        Some(())
    }

    unsafe fn has(element: &CStr) -> Option<bool> {
        unsafe {
            let init: unsafe extern "C" fn(*mut c_int, *mut c_void, *mut c_void) -> c_int =
                function(c"gst_init_check")?;
            let find: unsafe extern "C" fn(*const c_char) -> *mut c_void =
                function(c"gst_element_factory_find")?;
            let unref: unsafe extern "C" fn(*mut c_void) = function(c"gst_object_unref")?;
            if init(null_mut(), null_mut(), null_mut()) == 0 {
                return None;
            }
            let factory = find(element.as_ptr());
            if !factory.is_null() {
                unref(factory);
            }
            Some(!factory.is_null())
        }
    }
}
