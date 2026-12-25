//! Best-effort OS media pause/mute during active dictation.
//!
//! - Windows: pauses only currently playing GSMTC media sessions and resumes
//!   only the exact sessions CLIO paused.
//! - Linux: pauses only currently playing MPRIS players over session D-Bus and
//!   resumes only those players.
//! - macOS: mutes the default CoreAudio output device only if currently
//!   unmuted, and unmutes it on restore only if CLIO muted it.

/// Tracks media sessions or output channels that CLIO paused or muted so only
/// those exact items are restored when dictation ends or the app exits.
#[derive(Debug, Default)]
pub struct MediaGuard {
    #[cfg(target_os = "windows")]
    paused_app_ids: Vec<String>,
    #[cfg(target_os = "linux")]
    paused_bus_names: Vec<String>,
    #[cfg(target_os = "macos")]
    muted_channels: Option<(u32, Vec<u32>)>,
}

impl MediaGuard {
    /// Pause playing media (Windows/Linux) or mute system output (macOS).
    /// Errors are intentionally swallowed because media control is best-effort
    /// and must never block dictation.
    pub fn pause_or_mute() -> Self {
        #[cfg(target_os = "windows")]
        {
            Self {
                paused_app_ids: windows_impl::pause_playing_sessions(),
            }
        }
        #[cfg(target_os = "linux")]
        {
            Self {
                paused_bus_names: linux_impl::pause_playing_mpris(),
            }
        }
        #[cfg(target_os = "macos")]
        {
            Self {
                muted_channels: macos_impl::mute_default_output_if_unmuted(),
            }
        }
        #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
        {
            Self::default()
        }
    }

    /// Restore only the media sessions or mute channels paused/muted by this guard.
    pub fn restore(&mut self) {
        #[cfg(target_os = "windows")]
        {
            let ids = std::mem::take(&mut self.paused_app_ids);
            if !ids.is_empty() {
                windows_impl::resume_sessions(&ids);
            }
        }
        #[cfg(target_os = "linux")]
        {
            let names = std::mem::take(&mut self.paused_bus_names);
            if !names.is_empty() {
                linux_impl::resume_mpris(&names);
            }
        }
        #[cfg(target_os = "macos")]
        {
            if let Some((device_id, channels)) = self.muted_channels.take() {
                macos_impl::unmute_channels(device_id, &channels);
            }
        }
    }
}

impl Drop for MediaGuard {
    fn drop(&mut self) {
        self.restore();
    }
}

#[cfg(target_os = "windows")]
mod windows_impl {
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSessionManager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus,
    };

    pub fn pause_playing_sessions() -> Vec<String> {
        let mut paused = Vec::new();
        let Ok(op) = GlobalSystemMediaTransportControlsSessionManager::RequestAsync() else {
            return paused;
        };
        let Ok(manager) = op.join() else {
            return paused;
        };
        let Ok(sessions) = manager.GetSessions() else {
            return paused;
        };
        let count = sessions.Size().unwrap_or(0);
        for idx in 0..count {
            let Ok(session) = sessions.GetAt(idx) else {
                continue;
            };
            let is_playing = session
                .GetPlaybackInfo()
                .and_then(|info| info.PlaybackStatus())
                .map(|s| s == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
                .unwrap_or(false);
            if !is_playing {
                continue;
            }
            let app_id = session
                .SourceAppUserModelId()
                .map(|s| s.to_string())
                .unwrap_or_default();
            if app_id.is_empty() {
                continue;
            }
            if let Ok(pause_op) = session.TryPauseAsync() {
                if pause_op.join().unwrap_or(false) {
                    paused.push(app_id);
                }
            }
        }
        paused
    }

    pub fn resume_sessions(app_ids: &[String]) {
        let Ok(op) = GlobalSystemMediaTransportControlsSessionManager::RequestAsync() else {
            return;
        };
        let Ok(manager) = op.join() else {
            return;
        };
        let Ok(sessions) = manager.GetSessions() else {
            return;
        };
        let count = sessions.Size().unwrap_or(0);
        for idx in 0..count {
            let Ok(session) = sessions.GetAt(idx) else {
                continue;
            };
            let Ok(app_id) = session.SourceAppUserModelId() else {
                continue;
            };
            let app_id_str = app_id.to_string();
            if !app_ids.iter().any(|target| target == &app_id_str) {
                continue;
            }
            let is_paused = session
                .GetPlaybackInfo()
                .and_then(|info| info.PlaybackStatus())
                .map(|s| s == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Paused)
                .unwrap_or(false);
            if is_paused {
                if let Ok(play_op) = session.TryPlayAsync() {
                    let _ = play_op.join();
                }
            }
        }
    }
}

#[cfg(target_os = "linux")]
mod linux_impl {
    use gio::glib::{ToVariant, Variant, VariantTy};
    use gio::{BusType, Cancellable, DBusCallFlags};

    const MPRIS_PREFIX: &str = "org.mpris.MediaPlayer2.";
    const MPRIS_PATH: &str = "/org/mpris/MediaPlayer2";
    const MPRIS_PLAYER_IFACE: &str = "org.mpris.MediaPlayer2.Player";
    const DBUS_PROPS_IFACE: &str = "org.freedesktop.DBus.Properties";
    const TIMEOUT_MS: i32 = 1_500;

    pub fn pause_playing_mpris() -> Vec<String> {
        let mut paused = Vec::new();
        let Ok(bus) = gio::bus_get_sync(BusType::Session, Cancellable::NONE) else {
            return paused;
        };

        let Ok(names_reply) = bus.call_sync(
            Some("org.freedesktop.DBus"),
            "/org/freedesktop/DBus",
            "org.freedesktop.DBus",
            "ListNames",
            None,
            Some(VariantTy::new("(as)").unwrap()),
            DBusCallFlags::NONE,
            TIMEOUT_MS,
            Cancellable::NONE,
        ) else {
            return paused;
        };

        let Some(names_tuple) = names_reply.child_value(0).get::<Vec<String>>() else {
            return paused;
        };

        for bus_name in names_tuple {
            if !bus_name.starts_with(MPRIS_PREFIX) {
                continue;
            }
            let params = Variant::tuple_from_iter([
                MPRIS_PLAYER_IFACE.to_variant(),
                "PlaybackStatus".to_variant(),
            ]);
            let Ok(prop_reply) = bus.call_sync(
                Some(&bus_name),
                MPRIS_PATH,
                DBUS_PROPS_IFACE,
                "Get",
                Some(&params),
                Some(VariantTy::new("(v)").unwrap()),
                DBusCallFlags::NONE,
                TIMEOUT_MS,
                Cancellable::NONE,
            ) else {
                continue;
            };
            let status = prop_reply
                .child_value(0)
                .get::<Variant>()
                .and_then(|v| v.get::<String>())
                .unwrap_or_default();
            if status != "Playing" {
                continue;
            }
            if bus
                .call_sync(
                    Some(&bus_name),
                    MPRIS_PATH,
                    MPRIS_PLAYER_IFACE,
                    "Pause",
                    None,
                    None,
                    DBusCallFlags::NONE,
                    TIMEOUT_MS,
                    Cancellable::NONE,
                )
                .is_ok()
            {
                paused.push(bus_name);
            }
        }
        paused
    }

    pub fn resume_mpris(bus_names: &[String]) {
        let Ok(bus) = gio::bus_get_sync(BusType::Session, Cancellable::NONE) else {
            return;
        };
        for bus_name in bus_names {
            let _ = bus.call_sync(
                Some(bus_name),
                MPRIS_PATH,
                MPRIS_PLAYER_IFACE,
                "Play",
                None,
                None,
                DBusCallFlags::NONE,
                TIMEOUT_MS,
                Cancellable::NONE,
            );
        }
    }
}

#[cfg(target_os = "macos")]
mod macos_impl {
    use std::ffi::c_void;
    use std::mem::size_of;
    use std::ptr;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct AudioObjectPropertyAddress {
        selector: u32,
        scope: u32,
        element: u32,
    }

    const K_AUDIO_OBJECT_SYSTEM_OBJECT: u32 = 1;
    const K_AUDIO_HARDWARE_PROPERTY_DEFAULT_OUTPUT_DEVICE: u32 = u32::from_be_bytes(*b"dOut");
    const K_AUDIO_DEVICE_PROPERTY_MUTE: u32 = u32::from_be_bytes(*b"mute");
    const K_AUDIO_OBJECT_PROPERTY_SCOPE_GLOBAL: u32 = u32::from_be_bytes(*b"glob");
    const K_AUDIO_OBJECT_PROPERTY_SCOPE_OUTPUT: u32 = u32::from_be_bytes(*b"outp");
    const K_AUDIO_OBJECT_PROPERTY_ELEMENT_MAIN: u32 = 0;

    #[link(name = "CoreAudio", kind = "framework")]
    extern "C" {
        fn AudioObjectHasProperty(object_id: u32, address: *const AudioObjectPropertyAddress)
            -> u8;
        fn AudioObjectIsPropertySettable(
            object_id: u32,
            address: *const AudioObjectPropertyAddress,
            out_is_settable: *mut u8,
        ) -> i32;
        fn AudioObjectGetPropertyData(
            object_id: u32,
            address: *const AudioObjectPropertyAddress,
            qualifier_data_size: u32,
            qualifier_data: *const c_void,
            io_data_size: *mut u32,
            out_data: *mut c_void,
        ) -> i32;
        fn AudioObjectSetPropertyData(
            object_id: u32,
            address: *const AudioObjectPropertyAddress,
            qualifier_data_size: u32,
            qualifier_data: *const c_void,
            in_data_size: u32,
            in_data: *const c_void,
        ) -> i32;
    }

    fn default_output_device() -> Option<u32> {
        let addr = AudioObjectPropertyAddress {
            selector: K_AUDIO_HARDWARE_PROPERTY_DEFAULT_OUTPUT_DEVICE,
            scope: K_AUDIO_OBJECT_PROPERTY_SCOPE_GLOBAL,
            element: K_AUDIO_OBJECT_PROPERTY_ELEMENT_MAIN,
        };
        let mut device_id: u32 = 0;
        let mut size = size_of::<u32>() as u32;
        let status = unsafe {
            AudioObjectGetPropertyData(
                K_AUDIO_OBJECT_SYSTEM_OBJECT,
                &addr,
                0,
                ptr::null(),
                &mut size,
                (&mut device_id as *mut u32).cast::<c_void>(),
            )
        };
        if status == 0 && device_id != 0 {
            Some(device_id)
        } else {
            None
        }
    }

    fn mute_channel_if_unmuted(device_id: u32, element: u32) -> bool {
        let addr = AudioObjectPropertyAddress {
            selector: K_AUDIO_DEVICE_PROPERTY_MUTE,
            scope: K_AUDIO_OBJECT_PROPERTY_SCOPE_OUTPUT,
            element,
        };
        if unsafe { AudioObjectHasProperty(device_id, &addr) } == 0 {
            return false;
        }
        let mut settable: u8 = 0;
        if unsafe { AudioObjectIsPropertySettable(device_id, &addr, &mut settable) } != 0
            || settable == 0
        {
            return false;
        }
        let mut muted: u32 = 0;
        let mut size = size_of::<u32>() as u32;
        if unsafe {
            AudioObjectGetPropertyData(
                device_id,
                &addr,
                0,
                ptr::null(),
                &mut size,
                (&mut muted as *mut u32).cast::<c_void>(),
            )
        } != 0
        {
            return false;
        }
        if muted != 0 {
            return false;
        }
        let one: u32 = 1;
        unsafe {
            AudioObjectSetPropertyData(
                device_id,
                &addr,
                0,
                ptr::null(),
                size_of::<u32>() as u32,
                (&one as *const u32).cast::<c_void>(),
            ) == 0
        }
    }

    pub fn mute_default_output_if_unmuted() -> Option<(u32, Vec<u32>)> {
        let device_id = default_output_device()?;
        // Try main/master channel first; some USB/HDMI devices only expose channels 1 and 2.
        if mute_channel_if_unmuted(device_id, K_AUDIO_OBJECT_PROPERTY_ELEMENT_MAIN) {
            return Some((device_id, vec![K_AUDIO_OBJECT_PROPERTY_ELEMENT_MAIN]));
        }
        let mut muted = Vec::new();
        for ch in [1u32, 2u32] {
            if mute_channel_if_unmuted(device_id, ch) {
                muted.push(ch);
            }
        }
        if muted.is_empty() {
            None
        } else {
            Some((device_id, muted))
        }
    }

    pub fn unmute_channels(device_id: u32, channels: &[u32]) {
        let zero: u32 = 0;
        for &element in channels {
            let addr = AudioObjectPropertyAddress {
                selector: K_AUDIO_DEVICE_PROPERTY_MUTE,
                scope: K_AUDIO_OBJECT_PROPERTY_SCOPE_OUTPUT,
                element,
            };
            unsafe {
                let _ = AudioObjectSetPropertyData(
                    device_id,
                    &addr,
                    0,
                    ptr::null(),
                    size_of::<u32>() as u32,
                    (&zero as *const u32).cast::<c_void>(),
                );
            }
        }
    }
}
