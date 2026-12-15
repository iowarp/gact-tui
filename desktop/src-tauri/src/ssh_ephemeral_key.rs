//! Ephemeral owner-only SSH private key files materialized from the OS keyring.
//!
//! Pasted SSH private keys are stored only in the OS keyring
//! (`ai.iowarp.gact.desktop.ssh_key`). System OpenSSH still expects a file path
//! for `-i`, so when a session opens we write a short-lived temporary file with
//! strict owner-only permissions (`0600` on POSIX, a protected current-user-only
//! NTFS DACL on Windows) and wipe + unlink it as soon as the session closes,
//! exits, or fails to spawn.

use crate::credentials;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

/// An ephemeral private key file on disk that is zeroed and deleted on drop.
pub struct EphemeralSshKey {
    path: PathBuf,
    len: usize,
}

impl EphemeralSshKey {
    /// If `identity_file` is a CLIO keyring reference, load the private key from
    /// the OS keyring and materialize an owner-only temporary key file.
    /// Returns `Ok(None)` for ordinary file paths or empty strings.
    pub fn materialize_if_keyring(identity_file: &str) -> Result<Option<Self>, String> {
        if !credentials::is_ssh_keyring_ref(identity_file) {
            return Ok(None);
        }
        let secret = credentials::ssh_identity_read_ref(identity_file)?.ok_or_else(|| {
            "The saved SSH private key could not be found in your system credential store. Paste it again in the host settings."
                .to_string()
        })?;
        Ok(Some(Self::materialize_secret(&secret)?))
    }

    /// Write `private_key` to a fresh temporary file restricted to the current
    /// user only.
    pub fn materialize_secret(private_key: &str) -> Result<Self, String> {
        let payload = if private_key.ends_with('\n') {
            private_key.to_string()
        } else {
            format!("{private_key}\n")
        };
        let bytes = payload.as_bytes();
        let path = std::env::temp_dir().join(format!("clio-ssh-key-{:032x}.pem", rand::random::<u128>()));
        write_owner_only_file(&path, bytes)?;
        Ok(Self {
            path,
            len: bytes.len(),
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for EphemeralSshKey {
    fn drop(&mut self) {
        if self.len > 0 {
            if let Ok(mut file) = OpenOptions::new().write(true).open(&self.path) {
                let zeros = vec![0_u8; self.len];
                let _ = file.write_all(&zeros);
                let _ = file.flush();
            }
        }
        let _ = fs::remove_file(&self.path);
    }
}

#[cfg(unix)]
fn write_owner_only_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)
        .map_err(|error| format!("Could not create temporary SSH key file: {error}"))?;
    file.write_all(bytes)
        .and_then(|()| file.flush())
        .map_err(|error| {
            let _ = fs::remove_file(path);
            format!("Could not write temporary SSH key file: {error}")
        })
}

#[cfg(windows)]
fn write_owner_only_file(path: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::os::windows::io::FromRawHandle;
    use std::ptr;
    use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::Security::Authorization::{
        ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
        SDDL_REVISION_1,
    };
    use windows_sys::Win32::Security::{
        GetTokenInformation, TokenUser, PSECURITY_DESCRIPTOR, SECURITY_ATTRIBUTES, TOKEN_QUERY,
        TOKEN_USER,
    };
    use windows_sys::Win32::Storage::FileSystem::{
        CreateFileW, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, FILE_ATTRIBUTE_TEMPORARY,
        FILE_GENERIC_READ, FILE_GENERIC_WRITE,
    };
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    fn to_wide(value: &OsStr) -> Vec<u16> {
        value.encode_wide().chain(std::iter::once(0)).collect()
    }

    fn current_user_sid_string() -> Result<String, String> {
        unsafe {
            let mut token: HANDLE = ptr::null_mut();
            if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
                return Err(format!(
                    "Could not inspect Windows process token: {}",
                    std::io::Error::last_os_error()
                ));
            }
            let mut needed: u32 = 0;
            GetTokenInformation(token, TokenUser, ptr::null_mut(), 0, &mut needed);
            if needed == 0 {
                CloseHandle(token);
                return Err(format!(
                    "Could not size Windows user token: {}",
                    std::io::Error::last_os_error()
                ));
            }
            let mut buffer = vec![0_u8; needed as usize];
            let ok = GetTokenInformation(
                token,
                TokenUser,
                buffer.as_mut_ptr().cast(),
                needed,
                &mut needed,
            );
            CloseHandle(token);
            if ok == 0 {
                return Err(format!(
                    "Could not read Windows user SID: {}",
                    std::io::Error::last_os_error()
                ));
            }
            let token_user = &*(buffer.as_ptr() as *const TOKEN_USER);
            let mut sid_ptr: *mut u16 = ptr::null_mut();
            if ConvertSidToStringSidW(token_user.User.Sid, &mut sid_ptr) == 0 || sid_ptr.is_null() {
                return Err(format!(
                    "Could not format Windows user SID: {}",
                    std::io::Error::last_os_error()
                ));
            }
            let mut len = 0usize;
            while *sid_ptr.add(len) != 0 {
                len += 1;
            }
            let slice = std::slice::from_raw_parts(sid_ptr, len);
            let sid = String::from_utf16_lossy(slice);
            LocalFree(sid_ptr.cast());
            Ok(sid)
        }
    }

    let user_sid = current_user_sid_string()?;
    // Protected DACL with a single ACE granting Full Access solely to the current user.
    // OpenSSH for Windows requires private key files to be readable only by their owner.
    let sddl = format!("D:P(A;;FA;;;{user_sid})");
    let wide_sddl = to_wide(OsStr::new(&sddl));
    let wide_path = to_wide(path.as_os_str());

    let handle = unsafe {
        let mut sd: PSECURITY_DESCRIPTOR = ptr::null_mut();
        if ConvertStringSecurityDescriptorToSecurityDescriptorW(
            wide_sddl.as_ptr(),
            SDDL_REVISION_1,
            &mut sd,
            ptr::null_mut(),
        ) == 0
            || sd.is_null()
        {
            return Err(format!(
                "Could not build Windows owner-only key permissions: {}",
                std::io::Error::last_os_error()
            ));
        }
        let sa = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: sd,
            bInheritHandle: 0,
        };
        let handle = CreateFileW(
            wide_path.as_ptr(),
            FILE_GENERIC_READ | FILE_GENERIC_WRITE,
            0,
            &sa,
            CREATE_NEW,
            FILE_ATTRIBUTE_TEMPORARY | FILE_ATTRIBUTE_NORMAL,
            ptr::null_mut(),
        );
        LocalFree(sd.cast());
        if handle == INVALID_HANDLE_VALUE {
            return Err(format!(
                "Could not create temporary SSH key file: {}",
                std::io::Error::last_os_error()
            ));
        }
        handle
    };

    let mut file = unsafe { fs::File::from_raw_handle(handle as _) };
    file.write_all(bytes)
        .and_then(|()| file.flush())
        .map_err(|error| {
            let _ = fs::remove_file(path);
            format!("Could not write temporary SSH key file: {error}")
        })
}
