//! Platform microphone permission queries, requests, and system settings links.

use crate::voice::types::{VoiceMediaControlMode, VoiceMicPermission, VoicePlatform};

pub fn current_platform() -> VoicePlatform {
    #[cfg(target_os = "windows")]
    {
        VoicePlatform::Windows
    }
    #[cfg(target_os = "macos")]
    {
        VoicePlatform::Macos
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        VoicePlatform::Linux
    }
}

pub fn media_control_mode() -> VoiceMediaControlMode {
    #[cfg(target_os = "macos")]
    {
        VoiceMediaControlMode::Mute
    }
    #[cfg(not(target_os = "macos"))]
    {
        VoiceMediaControlMode::Pause
    }
}

/// Query current microphone authorization without prompting the user.
pub fn microphone_permission_status() -> VoiceMicPermission {
    #[cfg(target_os = "macos")]
    {
        macos::permission_status()
    }
    #[cfg(target_os = "windows")]
    {
        windows_impl::permission_status()
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        VoiceMicPermission::Unsupported
    }
}

/// Ensure microphone permission before starting capture.
///
/// On macOS, a denied microphone otherwise delivers silent buffers without an
/// audio error, so we check `AVCaptureDevice` first and prompt once when the
/// status is `NotDetermined`.
pub fn ensure_microphone_permission() -> VoiceMicPermission {
    #[cfg(target_os = "macos")]
    {
        macos::ensure_permission()
    }
    #[cfg(target_os = "windows")]
    {
        windows_impl::permission_status()
    }
    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        VoiceMicPermission::Unsupported
    }
}

/// Open the operating system's microphone privacy settings page.
///
/// Linux has no universal microphone permission settings page, so it is a no-op.
pub fn open_microphone_settings() -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("explorer.exe")
            .arg("ms-settings:privacy-microphone")
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|err| format!("Could not open Windows microphone settings: {err}"))?;
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/usr/bin/open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone")
            .spawn()
            .map_err(|err| format!("Could not open macOS microphone settings: {err}"))?;
        Ok(())
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        Ok(())
    }
}

#[cfg(target_os = "windows")]
mod windows_impl {
    use crate::voice::types::VoiceMicPermission;
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    pub fn permission_status() -> VoiceMicPermission {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let paths = [
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone",
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone\NonPackaged",
        ];
        for path in paths {
            if let Ok(key) = hkcu.open_subkey(path) {
                if let Ok(val) = key.get_value::<String, _>("Value") {
                    if val.eq_ignore_ascii_case("Deny") {
                        return VoiceMicPermission::Denied;
                    }
                }
            }
        }
        VoiceMicPermission::Granted
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use crate::voice::types::VoiceMicPermission;
    use block2::RcBlock;
    use objc2::runtime::{AnyClass, Bool};
    use objc2::{class, msg_send};
    use objc2_foundation::NSString;
    use std::sync::mpsc;
    use std::time::Duration;

    #[link(name = "AVFoundation", kind = "framework")]
    extern "C" {
        static AVMediaTypeAudio: &'static NSString;
    }

    const AV_AUTH_NOT_DETERMINED: isize = 0;
    const AV_AUTH_RESTRICTED: isize = 1;
    const AV_AUTH_DENIED: isize = 2;
    const AV_AUTH_AUTHORIZED: isize = 3;

    pub fn permission_status() -> VoiceMicPermission {
        let cls: &AnyClass = class!(AVCaptureDevice);
        // SAFETY: `authorizationStatusForMediaType:` is a class method on
        // AVCaptureDevice taking `AVMediaType` (`NSString*`) and returning `NSInteger`.
        let status: isize = unsafe {
            let media_type = AVMediaTypeAudio;
            msg_send![cls, authorizationStatusForMediaType: media_type]
        };
        match status {
            AV_AUTH_AUTHORIZED => VoiceMicPermission::Granted,
            AV_AUTH_DENIED | AV_AUTH_RESTRICTED => VoiceMicPermission::Denied,
            AV_AUTH_NOT_DETERMINED => VoiceMicPermission::Undetermined,
            _ => VoiceMicPermission::Undetermined,
        }
    }

    pub fn ensure_permission() -> VoiceMicPermission {
        match permission_status() {
            VoiceMicPermission::Granted => VoiceMicPermission::Granted,
            VoiceMicPermission::Denied => VoiceMicPermission::Denied,
            VoiceMicPermission::Undetermined | VoiceMicPermission::Unsupported => {
                let (tx, rx) = mpsc::channel();
                let block = RcBlock::new(move |granted: Bool| {
                    let _ = tx.send(granted.as_bool());
                });
                let cls: &AnyClass = class!(AVCaptureDevice);
                // SAFETY: `requestAccessForMediaType:completionHandler:` takes
                // `AVMediaType` and an Objective-C `void (^)(BOOL)` block.
                unsafe {
                    let media_type = AVMediaTypeAudio;
                    let _: () = msg_send![
                        cls,
                        requestAccessForMediaType: media_type,
                        completionHandler: &*block
                    ];
                }
                match rx.recv_timeout(Duration::from_secs(60)) {
                    Ok(true) => VoiceMicPermission::Granted,
                    Ok(false) => VoiceMicPermission::Denied,
                    Err(_) => permission_status(),
                }
            }
        }
    }
}
