//! Closes this app's own processes to the commands the agent runs on Windows.
//!
//! Where Windows has no container for them, the agent's commands run under accounts that share
//! the person's logon session, and a program is open to that session by default: a command could
//! read the server's access key out of this app's memory, or end the app. CLIO's server does the
//! same for its own processes (`clio_agent/runtime/windows_own_memory.py`).
//!
//! The list goes on the running process and into its token, so that what the app starts, the web
//! view's processes among them, begins with it. The person's own programs still open the app.

use std::ffi::c_void;
use std::io;
use std::ptr;

use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, HANDLE};
use windows_sys::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
};
use windows_sys::Win32::Security::{
    GetSecurityDescriptorDacl, GetTokenInformation, SetKernelObjectSecurity, SetTokenInformation,
    TokenDefaultDacl, TokenUser, ACL, DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR,
    TOKEN_ADJUST_DEFAULT, TOKEN_DEFAULT_DACL, TOKEN_QUERY, TOKEN_USER,
};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

/// All rights for the person and the system, and nothing for the logon session.
fn access_list(person: &str, rights: &str) -> String {
    format!("D:P(A;;{rights};;;{person})(A;;{rights};;;SY)")
}

fn checked(done: i32, what: &str) -> io::Result<()> {
    if done != 0 {
        return Ok(());
    }
    let error = io::Error::last_os_error();
    Err(io::Error::new(error.kind(), format!("{what}: {error}")))
}

struct Token(HANDLE);

impl Drop for Token {
    fn drop(&mut self) {
        // SAFETY: the handle was opened by `own_token` and is closed once.
        unsafe { CloseHandle(self.0) };
    }
}

struct Descriptor(PSECURITY_DESCRIPTOR);

impl Drop for Descriptor {
    fn drop(&mut self) {
        // SAFETY: Windows allocated it with LocalAlloc for `descriptor`.
        unsafe { LocalFree(self.0.cast::<c_void>()) };
    }
}

fn own_token() -> io::Result<Token> {
    let mut token: HANDLE = ptr::null_mut();
    // SAFETY: the out pointer is valid, and the process handle is the current process's.
    let done = unsafe {
        OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_QUERY | TOKEN_ADJUST_DEFAULT,
            &mut token,
        )
    };
    checked(done, "this process's token")?;
    Ok(Token(token))
}

fn person(token: &Token) -> io::Result<String> {
    // Of u64, so that the structure at its start is aligned. A SID has at most 68 bytes.
    let mut buffer = [0_u64; 32];
    let mut needed = 0_u32;
    // SAFETY: the length given is the buffer's.
    let done = unsafe {
        GetTokenInformation(
            token.0,
            TokenUser,
            buffer.as_mut_ptr().cast(),
            std::mem::size_of_val(&buffer) as u32,
            &mut needed,
        )
    };
    checked(done, "the person's SID")?;
    let mut text: *mut u16 = ptr::null_mut();
    // SAFETY: Windows filled the buffer with a TOKEN_USER whose SID lies in the same buffer,
    // and gives back a string that ends with a zero and is freed here.
    unsafe {
        let user = &*buffer.as_ptr().cast::<TOKEN_USER>();
        checked(
            ConvertSidToStringSidW(user.User.Sid, &mut text),
            "the SID's text",
        )?;
        let length = (0..).take_while(|&at| *text.add(at) != 0).count();
        let found = String::from_utf16_lossy(std::slice::from_raw_parts(text, length));
        LocalFree(text.cast::<c_void>());
        Ok(found)
    }
}

fn descriptor(sddl: &str) -> io::Result<Descriptor> {
    let wide: Vec<u16> = sddl.encode_utf16().chain(std::iter::once(0)).collect();
    let mut found: PSECURITY_DESCRIPTOR = ptr::null_mut();
    // SAFETY: the text ends with a zero and the out pointer is valid.
    let done = unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            wide.as_ptr(),
            SDDL_REVISION_1,
            &mut found,
            ptr::null_mut(),
        )
    };
    checked(done, "the access list")?;
    Ok(Descriptor(found))
}

/// Close this process, and what it starts from now on, to the person's logon session.
pub fn close_own_processes() -> io::Result<()> {
    let token = own_token()?;
    let person = person(&token)?;
    let starts = descriptor(&access_list(&person, "GA"))?;
    let (mut present, mut default) = (0, 0);
    let mut acl: *mut ACL = ptr::null_mut();
    // SAFETY: the descriptor lives until the token has copied its list.
    unsafe {
        checked(
            GetSecurityDescriptorDacl(starts.0, &mut present, &mut acl, &mut default),
            "the access list",
        )?;
        let wanted = TOKEN_DEFAULT_DACL { DefaultDacl: acl };
        checked(
            SetTokenInformation(
                token.0,
                TokenDefaultDacl,
                (&raw const wanted).cast(),
                std::mem::size_of::<TOKEN_DEFAULT_DACL>() as u32,
            ),
            "the list of what this app starts",
        )?;
    }
    // PROCESS_ALL_ACCESS, spelled out.
    let own = descriptor(&access_list(&person, "0x1fffff"))?;
    // SAFETY: the descriptor is valid and the handle is the current process's.
    let done =
        unsafe { SetKernelObjectSecurity(GetCurrentProcess(), DACL_SECURITY_INFORMATION, own.0) };
    checked(done, "this process's list")
}

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::Security::Authorization::ConvertSecurityDescriptorToStringSecurityDescriptorW;
    use windows_sys::Win32::Security::{GetKernelObjectSecurity, TokenLogonSid, TOKEN_GROUPS};
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

    /// The access list of a process, as Windows has it.
    fn list_of(process: HANDLE) -> String {
        let mut buffer = [0_u64; 256];
        let mut needed = 0_u32;
        let mut text: *mut u16 = ptr::null_mut();
        // SAFETY: the length is the buffer's, and the text ends with a zero and is freed.
        unsafe {
            let size = std::mem::size_of_val(&buffer) as u32;
            let at = buffer.as_mut_ptr().cast::<c_void>();
            let done =
                GetKernelObjectSecurity(process, DACL_SECURITY_INFORMATION, at, size, &mut needed);
            checked(done, "reading the list").unwrap();
            let done = ConvertSecurityDescriptorToStringSecurityDescriptorW(
                at,
                SDDL_REVISION_1,
                DACL_SECURITY_INFORMATION,
                &mut text,
                ptr::null_mut(),
            );
            checked(done, "its text").unwrap();
            let length = (0..).take_while(|&at| *text.add(at) != 0).count();
            let found = String::from_utf16_lossy(std::slice::from_raw_parts(text, length));
            LocalFree(text.cast::<c_void>());
            found
        }
    }

    fn logon_session() -> String {
        let token = own_token().unwrap();
        let mut buffer = [0_u64; 32];
        let mut needed = 0_u32;
        let mut text: *mut u16 = ptr::null_mut();
        // SAFETY: as in `person`; this information is one group.
        unsafe {
            let size = std::mem::size_of_val(&buffer) as u32;
            let at = buffer.as_mut_ptr().cast::<c_void>();
            let done = GetTokenInformation(token.0, TokenLogonSid, at, size, &mut needed);
            checked(done, "the logon session").unwrap();
            let groups = &*buffer.as_ptr().cast::<TOKEN_GROUPS>();
            checked(
                ConvertSidToStringSidW(groups.Groups[0].Sid, &mut text),
                "its text",
            )
            .unwrap();
            let length = (0..).take_while(|&at| *text.add(at) != 0).count();
            let found = String::from_utf16_lossy(std::slice::from_raw_parts(text, length));
            LocalFree(text.cast::<c_void>());
            found
        }
    }

    #[test]
    fn the_app_and_what_it_starts_are_closed_to_the_logon_session() {
        use std::os::windows::io::AsRawHandle;

        close_own_processes().unwrap();
        let session = logon_session();
        // SAFETY: it is the current process's own handle.
        let own = list_of(unsafe { GetCurrentProcess() });
        assert!(!own.contains(&session), "{own}");
        let mut child = std::process::Command::new("cmd.exe")
            .args(["/d", "/c", "pause"])
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::null())
            .spawn()
            .unwrap();
        let started = list_of(child.as_raw_handle());
        // The person's own programs still open it.
        // SAFETY: plain calls with a live process id; the handle is closed.
        let opened = unsafe {
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, std::process::id());
            CloseHandle(handle) != 0
        };
        child.kill().unwrap();
        child.wait().unwrap();
        assert!(!started.contains(&session), "{started}");
        assert!(opened);
    }
}
