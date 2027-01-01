//! Reads and prunes the clio-core shared-runtime HOST registry that
//! `clio_agent.arc.storage` (the Python GACT server) writes under
//! `~/.clio/hosts/<host>` (or `CLIO_RUNTIME_STATE_DIR` when overridden).
//!
//! There is exactly ONE clio-core daemon per machine; every
//! clio-agent process on it (this desktop's managed backend, a CLI, a dev
//! server) shares that daemon and registers itself as a client so the "last
//! one out" release knows when it is safe to stop it. The on-disk shapes
//! here are a CONTRACT with that Python writer — this module only reads and
//! prunes, it never registers this desktop process itself as a client (the
//! desktop never talks to clio-core directly; its managed Python backend
//! does that registration on its own).
//!
//! Format (Python is the writer; mirror `clio_agent.arc.storage` /
//! `clio_agent.arc.clio_core_config.runtime_state_dir` exactly, never drift
//! from it unilaterally on this side):
//!   * `<state_dir>/clio-runtime.pid` — one line, `"<pid> <create_time_or_empty>"`.
//!   * `<state_dir>/clio-runtime.clients/<pid>` — one file per attached
//!     client, named by decimal PID; content is `""` or `repr(create_time)`
//!     (a float epoch-seconds string).
//!
//! Liveness is verified by CREATION-TIME MATCH where a recorded time is
//! available (defeats PID reuse, mirrors `clio_agent.arc.storage._pid_alive`
//! within ~1s tolerance); bare existence is the fallback when no creation
//! time was recorded, exactly like the Python side.

use std::fs;
use std::path::{Path, PathBuf};

/// Filename of the daemon pidfile under the state directory.
pub(crate) const DAEMON_PIDFILE_NAME: &str = "clio-runtime.pid";
/// Directory name holding one file per registered client PID.
pub(crate) const CLIENT_REGISTRY_DIR_NAME: &str = "clio-runtime.clients";
/// Filename of the JSON daemon-version record written beside the pidfile by
/// `clio_agent.arc.clio_core_daemon_version`.
pub(crate) const DAEMON_VERSION_NAME: &str = "clio-runtime.version";

/// The shared daemon's recorded PID + (optional) creation time, as read from
/// the pidfile — liveness is NOT judged here, see [`pid_is_alive`].
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct DaemonPid {
    pub pid: u32,
    pub created_at: Option<f64>,
}

/// Resolve the clio-core host state directory: `CLIO_RUNTIME_STATE_DIR` when
/// set to a non-empty value (the same override clio-agent's own test harness
/// and sandboxed deployments use), else `<home>/.clio/hosts/<host>`. Mirrors
/// `clio_agent.arc.clio_core_config.runtime_state_dir`: the state is keyed by
/// machine because a home directory can be shared by several machines (a
/// cluster's NFS home), and each machine runs its own daemon. Returns `None`
/// only when neither the override nor a home directory can be resolved.
///
/// Read-only: unlike the Python writer, this never creates the directory —
/// there is nothing to prune in a directory that doesn't exist yet.
pub(crate) fn runtime_state_dir() -> Option<PathBuf> {
    runtime_state_dir_for_user(None)
}

/// Where a CLIO on Linux publishes its access token: `/var/tmp/clio-agent-<uid>`, outside
/// the home folder, since a sandbox there cannot close a folder inside a workspace. Mirrors
/// `clio_agent.runtime.clear_secrets.protected_folder`, which makes it. `None` where the
/// state folder is pinned, on other systems, and for a folder that is not this account's alone.
#[cfg(target_os = "linux")]
pub(crate) fn protected_state_dir() -> Option<PathBuf> {
    if std::env::var_os("CLIO_RUNTIME_STATE_DIR").is_some_and(|dir| !dir.is_empty()) {
        return None;
    }
    // SAFETY: getuid has no preconditions and cannot fail.
    let uid = unsafe { libc::getuid() };
    let dir = PathBuf::from(format!("/var/tmp/clio-agent-{uid}"));
    own_alone(&dir, uid).then_some(dir)
}

#[cfg(target_os = "linux")]
fn own_alone(dir: &Path, uid: u32) -> bool {
    use std::os::unix::fs::MetadataExt;
    fs::symlink_metadata(dir)
        .is_ok_and(|found| found.is_dir() && found.uid() == uid && found.mode() & 0o077 == 0)
}

#[cfg(not(target_os = "linux"))]
pub(crate) fn protected_state_dir() -> Option<PathBuf> {
    None
}

/// Resolve this home's own clio-core daemon bookkeeping directory:
/// `<user_dir>/data/core-runtime/<host>`. Mirrors
/// `clio_agent.arc.home_runtime.home_runtime_dir` so Desktop's quit-time
/// release finds per-home daemons that moved off the shared `core-hosts` dir.
pub(crate) fn home_runtime_state_dir(user_dir: &Path) -> PathBuf {
    user_dir
        .join("data")
        .join("core-runtime")
        .join(host_key(&system_hostname()))
}

/// All candidate clio-core bookkeeping directories this Desktop instance's
/// managed backend could have registered its daemon in: this home's own
/// `data/core-runtime/<host>` first, then the host `core-hosts/<host>` dir.
/// Deduplicated so each directory is checked at most once.
pub(crate) fn daemon_state_dirs_for_user(user_dir: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    let mut push_unique = |candidate: PathBuf| {
        if !dirs.iter().any(|existing| existing == &candidate) {
            dirs.push(candidate);
        }
    };
    if let Some(dir) = user_dir {
        push_unique(home_runtime_state_dir(dir));
    }
    if let Some(env_home) = std::env::var_os("CLIO_AGENT_HOME").filter(|v| !v.is_empty()) {
        push_unique(home_runtime_state_dir(Path::new(&env_home)));
    }
    if let Some(host_dir) = runtime_state_dir_for_user(user_dir) {
        push_unique(host_dir);
    }
    dirs
}

/// Read the recorded `config_path` from `<state_dir>/clio-runtime.version`,
/// if present and valid JSON. Passing this as `CLIO_SERVER_CONF` ensures a
/// clean `clio_run stop` targets ONLY this state directory's daemon port and
/// never touches an unrelated home's daemon on default port 9413.
pub(crate) fn read_daemon_config_path(state_dir: &Path) -> Option<PathBuf> {
    let raw = fs::read_to_string(state_dir.join(DAEMON_VERSION_NAME)).ok()?;
    let value: serde_json::Value = serde_json::from_str(&raw).ok()?;
    let config = value.get("config_path")?.as_str()?.trim();
    if config.is_empty() {
        return None;
    }
    Some(PathBuf::from(config))
}

/// Resolve the clio-core host state directory, accounting for a managed
/// desktop's `user_dir` (`CLIO_AGENT_HOME`) when it lives on another drive.
/// Mirrors `clio_agent.paths.host_state_dir` on Windows so a `D:` install
/// reads `<user_dir>\state\core-hosts\<host>` instead of `%LOCALAPPDATA%`.
pub(crate) fn runtime_state_dir_for_user(user_dir: Option<&Path>) -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("CLIO_RUNTIME_STATE_DIR") {
        if !dir.is_empty() {
            return Some(PathBuf::from(dir));
        }
    }
    if let Some(dir) = std::env::var_os("CLIO_HOST_STATE_DIR") {
        if !dir.is_empty() {
            return Some(
                PathBuf::from(dir)
                    .join("core-hosts")
                    .join(host_key(&system_hostname())),
            );
        }
    }
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(|home| machine_state_dir_for_user(Path::new(&home), user_dir))
}

fn machine_state_dir_for_user(home: &Path, user_dir: Option<&Path>) -> PathBuf {
    let current = agent_state_root_for_user(
        home,
        |name| std::env::var_os(name).map(PathBuf::from),
        user_dir,
    )
    .join("core-hosts")
    .join(host_key(&system_hostname()));
    let legacy = home.join(".clio/hosts").join(host_key(&system_hostname()));
    if legacy.exists() && !current.exists() {
        legacy
    } else {
        current
    }
}

/// Mirrors Python paths.host_state_dir, keeping cross-drive Windows homes self-contained.
fn agent_state_root_for_user(
    home: &Path,
    env: impl Fn(&str) -> Option<PathBuf>,
    user_dir: Option<&Path>,
) -> PathBuf {
    let nonempty = |name| env(name).filter(|p| !p.as_os_str().is_empty() && p.is_absolute());
    if let Some(root) = nonempty("CLIO_HOST_STATE_DIR") {
        return root;
    }
    if let Some(root) = nonempty("CLIO_AGENT_STATE_DIR") {
        return root;
    }
    #[cfg(windows)]
    {
        let default = nonempty("LOCALAPPDATA")
            .unwrap_or_else(|| home.join("AppData/Local"))
            .join("clio-agent/state");
        let home_override = user_dir
            .filter(|p| !p.as_os_str().is_empty() && p.is_absolute())
            .map(Path::to_path_buf)
            .or_else(|| nonempty("CLIO_AGENT_HOME"))
            .or_else(|| nonempty("CLIO_USER_DIR"))
            .or_else(|| nonempty("CLIO_AGENT_DATA_DIR"));
        if let Some(home_path) = home_override {
            let home_drive = windows_drive_prefix(&home_path);
            let default_drive = windows_drive_prefix(&default);
            if let (Some(hd), Some(dd)) = (home_drive, default_drive) {
                if !hd.eq_ignore_ascii_case(&dd) {
                    return home_path.join("state");
                }
            }
        }
        default
    }
    #[cfg(target_os = "macos")]
    {
        let _ = user_dir;
        home.join("Library/Application Support/clio-agent/state")
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = user_dir;
        nonempty("XDG_STATE_HOME")
            .unwrap_or_else(|| home.join(".local/state"))
            .join("clio-agent")
    }
}

#[cfg(windows)]
fn windows_drive_prefix(path: &Path) -> Option<String> {
    let raw = path.to_string_lossy();
    let trimmed = raw.strip_prefix(r"\\?\").unwrap_or(&raw);
    let bytes = trimmed.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        Some(trimmed[..2].to_ascii_lowercase())
    } else {
        None
    }
}

/// The directory name for a machine, from its host name. Mirrors
/// `clio_agent.arc.clio_core_config.host_key` exactly: the first DNS label,
/// lowercased, every run of characters outside `[a-z0-9_-]` replaced by one
/// `-`, leading/trailing `-` trimmed, and `localhost` when nothing is left.
pub(crate) fn host_key(hostname: &str) -> String {
    let label = hostname
        .split('.')
        .next()
        .unwrap_or("")
        .trim()
        .to_lowercase();
    let mut key = String::with_capacity(label.len());
    let mut in_unsafe_run = false;
    for ch in label.chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '_' || ch == '-' {
            key.push(ch);
            in_unsafe_run = false;
        } else if !in_unsafe_run {
            key.push('-');
            in_unsafe_run = true;
        }
    }
    let key = key.trim_matches('-');
    if key.is_empty() {
        "localhost".to_string()
    } else {
        key.to_string()
    }
}

/// This machine's host name, read the way Python's `socket.gethostname()`
/// reads it (`GetComputerNameExW(ComputerNamePhysicalDnsHostname)` on
/// Windows, `gethostname(2)` elsewhere), so both sides pick the same
/// directory. Empty when the OS does not answer.
fn system_hostname() -> String {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::SystemInformation::{
            ComputerNamePhysicalDnsHostname, GetComputerNameExW,
        };
        let mut buffer = [0u16; 256];
        let mut size = buffer.len() as u32;
        // SAFETY: `buffer` is writable for `size` UTF-16 units; on success the
        // call stores the name's length (without the terminator) in `size`.
        let ok = unsafe {
            GetComputerNameExW(
                ComputerNamePhysicalDnsHostname,
                buffer.as_mut_ptr(),
                &mut size,
            )
        };
        if ok == 0 {
            return String::new();
        }
        String::from_utf16_lossy(&buffer[..size as usize])
    }
    #[cfg(unix)]
    {
        let mut buffer = [0u8; 256];
        // SAFETY: `buffer` is writable for its full length; the name is
        // NUL-terminated within it on success.
        let ok = unsafe { libc::gethostname(buffer.as_mut_ptr().cast(), buffer.len()) };
        if ok != 0 {
            return String::new();
        }
        let end = buffer
            .iter()
            .position(|byte| *byte == 0)
            .unwrap_or(buffer.len());
        String::from_utf8_lossy(&buffer[..end]).into_owned()
    }
}

fn parse_daemon_pidfile_text(text: &str) -> Option<DaemonPid> {
    let mut parts = text.split_whitespace();
    let pid: u32 = parts.next()?.parse().ok()?;
    let created_at = parts.next().and_then(|token| token.parse::<f64>().ok());
    Some(DaemonPid { pid, created_at })
}

/// Read the daemon pidfile at an explicit path without judging liveness.
/// `None` when absent, empty, or the leading token isn't a valid PID.
pub(crate) fn read_daemon_pidfile_path(pidfile: &Path) -> Option<DaemonPid> {
    let text = fs::read_to_string(pidfile).ok()?;
    parse_daemon_pidfile_text(&text)
}

/// Read the daemon pidfile without judging liveness. `None` when absent,
/// empty, or the leading token isn't a valid PID — never panics.
pub(crate) fn read_daemon_pidfile(state_dir: &Path) -> Option<DaemonPid> {
    read_daemon_pidfile_path(&state_dir.join(DAEMON_PIDFILE_NAME))
}

/// Whether `image_name` is a Windows Python interpreter image that can host
/// `clio_agent`'s detached `runtime_log_pump.py` companion.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn is_python_image(image_name: &str) -> bool {
    image_name.eq_ignore_ascii_case("python.exe") || image_name.eq_ignore_ascii_case("pythonw.exe")
}

/// Split a Windows process command line into argv tokens, honoring double
/// quotes (and `\"` escapes) so paths with spaces stay intact.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn parse_windows_command_line(cmdline: &str) -> Vec<String> {
    let mut args = Vec::new();
    let mut chars = cmdline.chars().peekable();
    while let Some(&ch) = chars.peek() {
        if ch.is_whitespace() {
            chars.next();
            continue;
        }
        let mut arg = String::new();
        let mut in_quotes = false;
        while let Some(c) = chars.next() {
            if c == '\\' {
                let mut slashes = 1usize;
                while chars.peek() == Some(&'\\') {
                    chars.next();
                    slashes += 1;
                }
                if chars.peek() == Some(&'"') {
                    for _ in 0..(slashes / 2) {
                        arg.push('\\');
                    }
                    if slashes % 2 == 1 {
                        chars.next();
                        arg.push('"');
                    }
                } else {
                    for _ in 0..slashes {
                        arg.push('\\');
                    }
                }
            } else if c == '"' {
                if in_quotes && chars.peek() == Some(&'"') {
                    chars.next();
                    arg.push('"');
                } else {
                    in_quotes = !in_quotes;
                }
            } else if c.is_whitespace() && !in_quotes {
                break;
            } else {
                arg.push(c);
            }
        }
        args.push(arg);
    }
    args
}

fn path_file_name_ascii(path: &str) -> &str {
    path.rsplit(['\\', '/']).next().unwrap_or(path)
}

/// If `cmdline` invokes `clio_agent.arc.runtime_log_pump` (the detached stdout/
/// stderr log pump owned by a `clio-core` daemon), return its `--pidfile` path
/// (`.../clio-runtime.pid`). Returns `None` for every other Python process.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn daemon_log_pump_pidfile_from_cmdline(cmdline: &str) -> Option<PathBuf> {
    let args = parse_windows_command_line(cmdline);
    if args.len() < 2 {
        return None;
    }
    let has_pump_script = args[1..]
        .iter()
        .any(|arg| path_file_name_ascii(arg).eq_ignore_ascii_case("runtime_log_pump.py"));
    if !has_pump_script {
        return None;
    }
    let mut pidfile: Option<&str> = None;
    let mut i = 1usize;
    while i < args.len() {
        if args[i] == "--pidfile" {
            if let Some(value) = args.get(i + 1) {
                pidfile = Some(value.as_str());
                break;
            }
        } else if let Some(value) = args[i].strip_prefix("--pidfile=") {
            pidfile = Some(value);
            break;
        }
        i += 1;
    }
    let pidfile = pidfile?.trim();
    if pidfile.is_empty()
        || !path_file_name_ascii(pidfile).eq_ignore_ascii_case(DAEMON_PIDFILE_NAME)
    {
        return None;
    }
    Some(PathBuf::from(pidfile))
}

/// Whether `pidfile` currently records a live `clio-core` daemon process
/// (verified by creation time and, on Windows, by daemon executable image name).
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn daemon_pidfile_is_alive(pidfile: &Path) -> bool {
    let Some(daemon) = read_daemon_pidfile_path(pidfile) else {
        return false;
    };
    if !pid_is_alive(daemon.pid, daemon.created_at) {
        return false;
    }
    #[cfg(windows)]
    {
        if let Some(image_path) = crate::installer_runtime_stop::windows_full_image_path(daemon.pid)
        {
            return crate::clio_core_daemon::is_any_daemon_image(path_file_name_ascii(
                &image_path,
            ));
        }
    }
    true
}

/// Read another process's command line via `NtQueryInformationProcess`
/// (`ProcessCommandLineInformation = 60`), which requires only
/// `PROCESS_QUERY_LIMITED_INFORMATION` (no `PROCESS_VM_READ` or PEB offsets).
#[cfg(windows)]
pub(crate) fn windows_process_command_line_from_handle(
    handle: windows_sys::Win32::Foundation::HANDLE,
) -> Option<String> {
    #[repr(C)]
    struct UnicodeString {
        length: u16,
        maximum_length: u16,
        buffer: *mut u16,
    }

    #[link(name = "ntdll")]
    extern "system" {
        fn NtQueryInformationProcess(
            process_handle: windows_sys::Win32::Foundation::HANDLE,
            process_information_class: u32,
            process_information: *mut core::ffi::c_void,
            process_information_length: u32,
            return_length: *mut u32,
        ) -> i32;
    }

    const PROCESS_COMMAND_LINE_INFORMATION: u32 = 60;
    const STATUS_SUCCESS: i32 = 0;
    const STATUS_BUFFER_OVERFLOW: i32 = 0x8000_0005_u32 as i32;
    const STATUS_INFO_LENGTH_MISMATCH: i32 = 0xC000_0004_u32 as i32;
    const STATUS_BUFFER_TOO_SMALL: i32 = 0xC000_0023_u32 as i32;
    const MAX_CMDLINE_BYTES: usize = 64 * 1024;

    let mut words: Vec<u64> = vec![0; 512]; // 4 KiB, 8-byte aligned
    for attempt in 0..2 {
        let byte_cap = words.len() * std::mem::size_of::<u64>();
        let mut returned: u32 = 0;
        let status = unsafe {
            NtQueryInformationProcess(
                handle,
                PROCESS_COMMAND_LINE_INFORMATION,
                words.as_mut_ptr().cast(),
                byte_cap as u32,
                &mut returned,
            )
        };
        if status == STATUS_SUCCESS {
            if byte_cap < std::mem::size_of::<UnicodeString>() {
                return None;
            }
            let us = unsafe { &*(words.as_ptr() as *const UnicodeString) };
            let byte_len = us.length as usize;
            if byte_len == 0 {
                return Some(String::new());
            }
            if byte_len % 2 != 0 || us.buffer.is_null() {
                return None;
            }
            let buf_start = words.as_ptr() as usize;
            let buf_end = buf_start + byte_cap;
            let str_start = us.buffer as usize;
            if str_start % std::mem::align_of::<u16>() != 0
                || str_start < buf_start
                || !str_start.checked_add(byte_len).is_some_and(|e| e <= buf_end)
            {
                return None;
            }
            let slice = unsafe { std::slice::from_raw_parts(us.buffer, byte_len / 2) };
            return Some(String::from_utf16_lossy(slice));
        }
        let needs_grow = matches!(
            status,
            STATUS_INFO_LENGTH_MISMATCH | STATUS_BUFFER_OVERFLOW | STATUS_BUFFER_TOO_SMALL
        );
        if attempt == 0
            && needs_grow
            && (returned as usize) > byte_cap
            && (returned as usize) <= MAX_CMDLINE_BYTES
        {
            let needed_words = (returned as usize).div_ceil(std::mem::size_of::<u64>());
            words.resize(needed_words, 0);
            continue;
        }
        return None;
    }
    None
}

#[cfg(windows)]
pub(crate) fn windows_process_command_line(pid: u32) -> Option<String> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if handle.is_null() {
        return None;
    }
    let cmdline = windows_process_command_line_from_handle(handle);
    unsafe {
        CloseHandle(handle);
    }
    cmdline
}

/// If `handle` (`image_name`) is a `clio-core` daemon log pump
/// (`runtime_log_pump.py`), return its `--pidfile` path.
#[cfg(windows)]
pub(crate) fn daemon_log_pump_pidfile_for_handle(
    handle: windows_sys::Win32::Foundation::HANDLE,
    image_name: &str,
) -> Option<PathBuf> {
    if !is_python_image(image_name) {
        return None;
    }
    let cmdline = windows_process_command_line_from_handle(handle)?;
    daemon_log_pump_pidfile_from_cmdline(&cmdline)
}

/// If `pid` (`image_name`) is a `clio-core` daemon log pump whose owning
/// daemon is still alive, return `true`.
#[cfg(windows)]
pub(crate) fn is_live_daemon_log_pump(pid: u32, image_name: &str) -> bool {
    if !is_python_image(image_name) {
        return false;
    }
    windows_process_command_line(pid)
        .and_then(|cmdline| daemon_log_pump_pidfile_from_cmdline(&cmdline))
        .as_deref()
        .is_some_and(daemon_pidfile_is_alive)
}

/// Remove the daemon pidfile (best-effort; a missing file is not an error).
pub(crate) fn remove_daemon_pidfile(state_dir: &Path) {
    let _ = fs::remove_file(state_dir.join(DAEMON_PIDFILE_NAME));
}

fn daemon_pids_match(left: &DaemonPid, right: &DaemonPid) -> bool {
    left.pid == right.pid
        && match (left.created_at, right.created_at) {
            (None, None) => true,
            (Some(a), Some(b)) => a.to_bits() == b.to_bits(),
            _ => false,
        }
}

/// Remove the daemon pidfile only if the current on-disk record still matches
/// `expected` (same PID and recorded creation timestamp). Prevents deleting a
/// replacement daemon's pidfile after a concurrent restart or recovery.
///
/// On Windows, opens the pidfile once with `GENERIC_READ | DELETE` and
/// `FILE_SHARE_READ` (denying concurrent write and delete/rename sharing),
/// parses and compares from that handle, and marks the same handle for
/// deletion via `SetFileInformationByHandle(FileDispositionInfo)` so no
/// replacement can slip in between compare and remove; any sharing conflict
/// fails safely and returns `false`.
///
/// Returns `true` if a matching pidfile was removed.
#[cfg(windows)]
pub(crate) fn remove_daemon_pidfile_if_matches(state_dir: &Path, expected: &DaemonPid) -> bool {
    use std::io::Read;
    use std::os::windows::fs::OpenOptionsExt;
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Foundation::GENERIC_READ;
    use windows_sys::Win32::Storage::FileSystem::{
        FileDispositionInfo, SetFileInformationByHandle, DELETE, FILE_DISPOSITION_INFO,
        FILE_SHARE_READ,
    };

    let pidfile = state_dir.join(DAEMON_PIDFILE_NAME);
    let mut file = match fs::OpenOptions::new()
        .access_mode(GENERIC_READ | DELETE)
        .share_mode(FILE_SHARE_READ)
        .open(&pidfile)
    {
        Ok(file) => file,
        Err(_) => return false,
    };
    let mut text = String::new();
    if file.read_to_string(&mut text).is_err() {
        return false;
    }
    let Some(current) = parse_daemon_pidfile_text(&text) else {
        return false;
    };
    if !daemon_pids_match(&current, expected) {
        return false;
    }
    let info = FILE_DISPOSITION_INFO { DeleteFile: 1 };
    let ok = unsafe {
        SetFileInformationByHandle(
            file.as_raw_handle(),
            FileDispositionInfo,
            (&info as *const FILE_DISPOSITION_INFO).cast(),
            std::mem::size_of::<FILE_DISPOSITION_INFO>() as u32,
        )
    };
    ok != 0
}

#[cfg(not(windows))]
pub(crate) fn remove_daemon_pidfile_if_matches(state_dir: &Path, expected: &DaemonPid) -> bool {
    let Some(current) = read_daemon_pidfile(state_dir) else {
        return false;
    };
    if !daemon_pids_match(&current, expected) {
        return false;
    }
    fs::remove_file(state_dir.join(DAEMON_PIDFILE_NAME)).is_ok()
}

/// List every LIVE client PID registered under
/// `<state_dir>/clio-runtime.clients/`, deleting dead entries as a side
/// effect — mirrors `clio_agent.arc.storage._live_client_pids` exactly so
/// every other reader of the registry (a CLI, a dev server, this desktop's
/// own next boot) also sees a pruned list, not just this call's return value.
///
/// A missing registry directory (no client ever registered, or none left)
/// yields an empty list, never an error. A non-numeric filename is a
/// malformed/foreign entry and is skipped WITHOUT being touched — same as
/// the Python side's `if not entry.name.isdigit(): continue`.
pub(crate) fn prune_and_list_live_clients(state_dir: &Path) -> Vec<u32> {
    let registry_dir = state_dir.join(CLIENT_REGISTRY_DIR_NAME);
    let Ok(entries) = fs::read_dir(&registry_dir) else {
        return Vec::new();
    };
    let mut live = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        if name.is_empty() || !name.bytes().all(|b| b.is_ascii_digit()) {
            continue;
        }
        let Ok(pid) = name.parse::<u32>() else {
            continue;
        };
        // A garbled/non-numeric CONTENT (as opposed to filename) falls back
        // to `None` here, exactly like the Python reader's `except
        // (OSError, ValueError): recorded = None` — it does NOT make the
        // entry malformed-and-skipped, it just loses the creation-time
        // cross-check and falls back to bare existence.
        let recorded = fs::read_to_string(entry.path())
            .ok()
            .map(|content| content.trim().to_string())
            .filter(|content| !content.is_empty())
            .and_then(|content| content.parse::<f64>().ok());
        if pid_is_alive(pid, recorded) {
            live.push(pid);
        } else {
            let _ = fs::remove_file(entry.path());
        }
    }
    live
}

/// Whether `pid` is alive AND (when `recorded_create_time` is known) its
/// creation time still matches within ~1s tolerance — defeats PID reuse,
/// mirroring `clio_agent.arc.storage._pid_alive`. Bare existence is enough
/// when no creation time was recorded.
#[cfg(windows)]
pub(crate) fn pid_is_alive(pid: u32, recorded_create_time: Option<f64>) -> bool {
    match windows_process_created_at(pid) {
        None => false,
        Some(WindowsCreationTime::Unknown) => true,
        Some(WindowsCreationTime::At(current)) => match recorded_create_time {
            None => true,
            Some(recorded) => (current - recorded).abs() < 1.0,
        },
    }
}

/// Unix has no creation-time source in this crate's dependency set (that
/// would need `/proc` parsing on Linux or a `sysctl` FFI on macOS, neither of
/// which anything else here pulls in) — a scoped simplification of the same
/// KIND `supervisor_shutdown.rs` already documents for its own Windows-only
/// PID-reuse defense. Existence via `kill(pid, 0)` is the fallback signal;
/// `EPERM` (exists, owned by someone else) still counts as alive, only
/// `ESRCH` (no such process) counts as dead.
#[cfg(unix)]
pub(crate) fn pid_is_alive(pid: u32, _recorded_create_time: Option<f64>) -> bool {
    let result = unsafe { libc::kill(pid as libc::pid_t, 0) };
    if result == 0 {
        return true;
    }
    std::io::Error::last_os_error().raw_os_error() != Some(libc::ESRCH)
}

#[cfg(not(any(windows, unix)))]
pub(crate) fn pid_is_alive(_pid: u32, _recorded_create_time: Option<f64>) -> bool {
    false
}

/// A Windows process creation-time probe outcome: known, or exists-but-
/// unreadable (an access-denied handle open still proves existence).
#[cfg(windows)]
enum WindowsCreationTime {
    At(f64),
    Unknown,
}

/// Probe `pid`'s creation time via `OpenProcess` + `GetProcessTimes`.
/// `None` means the process does not exist; `Some(Unknown)` means it exists
/// but this process could not query it (e.g. a protected/foreign-session
/// process — `ERROR_ACCESS_DENIED`).
#[cfg(windows)]
fn windows_process_created_at(pid: u32) -> Option<WindowsCreationTime> {
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
    };

    // ERROR_ACCESS_DENIED: the process exists but this caller cannot query
    // it (protected process, different session/user). Every other failure
    // (most commonly ERROR_INVALID_PARAMETER for a PID with no process) is
    // treated as "does not exist".
    const ERROR_ACCESS_DENIED: i32 = 5;
    let synchronize = crate::supervisor_shutdown::SYNCHRONIZE;

    let (handle, has_synchronize) = {
        let with_sync =
            unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | synchronize, 0, pid) };
        if !with_sync.is_null() {
            (with_sync, true)
        } else if std::io::Error::last_os_error().raw_os_error() == Some(ERROR_ACCESS_DENIED) {
            let query_only = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
            if !query_only.is_null() {
                (query_only, false)
            } else if std::io::Error::last_os_error().raw_os_error() == Some(ERROR_ACCESS_DENIED) {
                return Some(WindowsCreationTime::Unknown);
            } else {
                return None;
            }
        } else {
            return None;
        }
    };
    if has_synchronize {
        // Only treat the process as gone when kernel handle completion
        // explicitly returns WAIT_OBJECT_0; WAIT_TIMEOUT and WAIT_FAILED both
        // fail closed so an exiting or unwaitable process is never miscounted
        // as exited.
        if unsafe { WaitForSingleObject(handle, 0) } == WAIT_OBJECT_0 {
            unsafe {
                CloseHandle(handle);
            }
            return None;
        }
    }
    let mut creation = FILETIME {
        dwLowDateTime: 0,
        dwHighDateTime: 0,
    };
    let mut exit = creation;
    let mut kernel = creation;
    let mut user = creation;
    let ok = unsafe { GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user) };
    unsafe {
        CloseHandle(handle);
    }
    if ok == 0 {
        return Some(WindowsCreationTime::Unknown);
    }
    if exit.dwLowDateTime != 0 || exit.dwHighDateTime != 0 {
        return None;
    }
    let ticks = ((creation.dwHighDateTime as u64) << 32) | creation.dwLowDateTime as u64;
    Some(WindowsCreationTime::At(filetime_ticks_to_unix_seconds(
        ticks,
    )))
}

/// Convert Windows FILETIME ticks (100ns intervals since 1601-01-01) to Unix
/// epoch seconds, matching what `psutil.Process.create_time()` (the Python
/// writer's source of recorded creation times) reports on Windows.
#[cfg(windows)]
fn filetime_ticks_to_unix_seconds(ticks: u64) -> f64 {
    const FILETIME_UNIX_EPOCH_DIFF_TICKS: u64 = 116_444_736_000_000_000;
    (ticks as f64 - FILETIME_UNIX_EPOCH_DIFF_TICKS as f64) / 10_000_000.0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn daemon_log_pump_cmdline_extracts_pidfile_with_spaces_and_flags() {
        let cmdline = r#""C:\Program Files\CLIO Desktop\resources\gact-runtime\python\python.exe" -I -B "C:\Program Files\CLIO Desktop\resources\gact-runtime\venv\Lib\site-packages\clio_agent\arc\runtime_log_pump.py" --log "D:\My Data\clio home\state\clio-runtime.log" --max-bytes 16777216 --pidfile "D:\My Data\clio home\state\clio-runtime.pid" --flood-lines-per-s 1000"#;
        assert_eq!(
            daemon_log_pump_pidfile_from_cmdline(cmdline),
            Some(PathBuf::from(r"D:\My Data\clio home\state\clio-runtime.pid"))
        );

        let eq_cmdline = r#"python.exe C:\site-packages\clio_agent\arc\runtime_log_pump.py --pidfile=D:\clio\clio-runtime.pid"#;
        assert_eq!(
            daemon_log_pump_pidfile_from_cmdline(eq_cmdline),
            Some(PathBuf::from(r"D:\clio\clio-runtime.pid"))
        );
    }

    #[test]
    fn daemon_log_pump_cmdline_ignores_other_python_and_non_daemon_pidfiles() {
        assert_eq!(
            daemon_log_pump_pidfile_from_cmdline(
                r#"python.exe -m clio_agent.cli serve --pidfile D:\clio\clio-runtime.pid"#
            ),
            None
        );
        assert_eq!(
            daemon_log_pump_pidfile_from_cmdline(
                r#"python.exe runtime_log_pump.py --pidfile D:\clio\other.pid"#
            ),
            None
        );
        assert_eq!(
            daemon_log_pump_pidfile_from_cmdline(r#"python.exe runtime_log_pump.py --log foo.log"#),
            None
        );
    }
}

