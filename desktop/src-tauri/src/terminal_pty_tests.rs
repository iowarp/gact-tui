//! Live pty tests for the embedded workspace terminal. These spawn a real
//! shell (or a real sleeping/forking child) rather than mocking
//! `portable_pty` — the whole point is proving the ConPTY/native-pty bridge
//! and the process teardown actually work, the same reasoning
//! `ssh_tests.rs` gives for spawning a real `ssh` child instead of mocking
//! it.

use super::*;
use std::sync::mpsc;
use std::time::{Duration, Instant};

/// Liveness of the exact process a test found, held for the probe's lifetime.
///
/// Windows opens a handle while the process is known to be alive, so its PID
/// cannot be reused while the probe exists, and reads liveness with
/// `GetExitCodeProcess` on that handle. Polling `tasklist /FI "PID eq N"` by
/// PID instead could, once the process had exited, find an unrelated process
/// that had been given the freed PID, including the probe's own `tasklist`.
/// `supervisor_state.rs`'s tests pin their children the same way.
struct ProcessProbe {
    pid: u32,
    #[cfg(windows)]
    handle: windows_sys::Win32::Foundation::HANDLE,
}

impl ProcessProbe {
    /// Pins `pid`, which the caller has just seen running.
    fn pin(pid: u32) -> Self {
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

    fn alive(&self) -> bool {
        #[cfg(windows)]
        {
            use windows_sys::Win32::{
                Foundation::STILL_ACTIVE, System::Threading::GetExitCodeProcess,
            };
            let mut code: u32 = 0;
            let ok = unsafe { GetExitCodeProcess(self.handle, &mut code) };
            assert!(ok != 0, "read the exit code of pid {}", self.pid);
            code == STILL_ACTIVE as u32
        }
        #[cfg(unix)]
        {
            // A killed direct child stays a zombie, which `kill(pid, 0)` still
            // reports as alive, until its parent reaps it. Production registers a
            // waiter thread that reaps; these tests register without one.
            let pid = self.pid as i32;
            let mut status = 0;
            if unsafe { libc::waitpid(pid, &mut status, libc::WNOHANG) } == pid {
                return false;
            }
            unsafe { libc::kill(pid, 0) == 0 }
        }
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

/// portable-pty opens ConPTY with `PSEUDOCONSOLE_INHERIT_CURSOR`, so conhost
/// asks the host for the cursor position (`ESC[6n`) and holds the child until
/// it is answered. In the app, xterm.js answers; these tests have no terminal
/// emulator, so they answer up front. Conhost reads the reply from its input
/// while it waits for it.
fn answer_inherited_cursor_query(writer: &mut dyn Write) {
    if cfg!(windows) {
        writer
            .write_all(b"\x1b[1;1R")
            .expect("answer the ConPTY cursor position query");
        writer.flush().expect("flush the cursor position reply");
    }
}

/// A `CommandBuilder` for a child that just sits there until killed, so
/// resize/shutdown tests have something to reap instead of racing a
/// fast-exiting process.
fn sleeper_command() -> CommandBuilder {
    #[cfg(windows)]
    {
        let mut cmd = CommandBuilder::new("cmd.exe");
        cmd.args(["/C", "ping -n 300 127.0.0.1 >NUL"]);
        cmd
    }
    #[cfg(not(windows))]
    {
        let mut cmd = CommandBuilder::new("/bin/sh");
        cmd.args(["-c", "sleep 300"]);
        cmd
    }
}

/// A `CommandBuilder` whose child spawns a genuine, CONSOLE-ATTACHED
/// grandchild that sleeps for 30s — a normal child process (not a detached
/// one, which would sidestep the ConPTY-attached-process-tree teardown
/// this test exists to prove), so it is reachable by walking the OS
/// process tree from the outer tracked pid (see [`discover_child_pid`]).
/// Unix: `sleep 30 &` inside a subshell forces a real `fork`, so `sleep`
/// is a genuine child of `sh` even if the shell would otherwise exec-
/// replace itself for a single trailing command. Windows: `ping` invoked
/// directly from a `-Command` script is a normal (non-detached) child of
/// `powershell.exe`.
fn grandchild_command() -> CommandBuilder {
    #[cfg(windows)]
    {
        let mut cmd = CommandBuilder::new("powershell.exe");
        cmd.args(["-NoLogo", "-NoProfile", "-Command", "ping -n 30 127.0.0.1"]);
        cmd
    }
    #[cfg(not(windows))]
    {
        let mut cmd = CommandBuilder::new("/bin/sh");
        cmd.args(["-c", "sleep 30 & wait"]);
        cmd
    }
}

/// Finds a direct child of `parent_pid` by walking the OS process table —
/// `pgrep -P` on Unix, a CIM/WMI parent-pid filter on Windows (the same
/// class of query `supervisor_shutdown.rs` uses its own snapshot-walking
/// for, done here via an external command instead since this is test-only
/// code with no need to share that production machinery).
fn discover_child_pid(parent_pid: u32) -> Option<u32> {
    #[cfg(windows)]
    {
        let output = std::process::Command::new("powershell.exe")
            .args([
                "-NoLogo",
                "-NoProfile",
                "-Command",
                &format!(
                    "(Get-CimInstance Win32_Process -Filter \"ParentProcessId={parent_pid}\").ProcessId"
                ),
            ])
            .output()
            .ok()?;
        String::from_utf8_lossy(&output.stdout)
            .lines()
            .find_map(|line| line.trim().parse().ok())
    }
    #[cfg(unix)]
    {
        let output = std::process::Command::new("pgrep")
            .args(["-P", &parent_pid.to_string()])
            .output()
            .ok()?;
        String::from_utf8_lossy(&output.stdout)
            .lines()
            .find_map(|line| line.trim().parse().ok())
    }
}

/// A `CommandBuilder` for a child that prints something and exits
/// immediately — used to prove exit detection does not depend on the pty
/// pipe closing (which, on Windows ConPTY, it never does on its own).
fn immediate_exit_command() -> CommandBuilder {
    #[cfg(windows)]
    {
        let mut cmd = CommandBuilder::new("cmd.exe");
        cmd.args(["/C", "echo hi"]);
        cmd
    }
    #[cfg(not(windows))]
    {
        // Silent on purpose: macOS blocks a tty's last close until unread
        // output drains, and this test deliberately never reads.
        let mut cmd = CommandBuilder::new("/bin/sh");
        cmd.args(["-c", "exit 0"]);
        cmd
    }
}

/// A pty's line discipline echoes bytes written to it back out on the read
/// side by itself (this is how a real terminal shows you what you typed) —
/// true independent of whatever child is attached, on both ConPTY and a
/// native Unix pty. That makes it a deterministic way to prove `write` (and
/// the read/emit loop) actually round-trip through a REAL pty without
/// depending on a specific shell's prompt or startup banner.
#[test]
fn pty_open_write_read_roundtrip() {
    let cwd = std::env::temp_dir();
    let spawned = spawn_shell(&cwd, 80, 24, None).expect("spawn default shell");
    let SpawnedPty {
        mut writer,
        reader,
        mut child,
        ..
    } = spawned;
    answer_inherited_cursor_query(&mut *writer);

    let marker = "CLIO_PTY_ROUNDTRIP_MARKER";
    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    thread::spawn(move || {
        let mut reader = reader;
        let mut buf = [0u8; 4096];
        while let Ok(n) = reader.read(&mut buf) {
            if n == 0 || tx.send(buf[..n].to_vec()).is_err() {
                break;
            }
        }
    });

    // A cold shell (pwsh on a loaded Windows runner) can take well over 10s
    // to produce anything. Wait for its first output before writing, then
    // give the echo a generous deadline; a broken bridge still fails.
    let mut collected = Vec::new();
    match rx.recv_timeout(Duration::from_secs(60)) {
        Ok(chunk) => collected.extend_from_slice(&chunk),
        Err(_) => {
            let _ = child.kill();
            let _ = child.wait();
            panic!("the pty produced no output within 60s of spawning the shell");
        }
    }

    writer
        .write_all(format!("echo {marker}\r\n").as_bytes())
        .expect("write command line");
    writer.flush().expect("flush command line");

    let deadline = Instant::now() + Duration::from_secs(60);
    while !String::from_utf8_lossy(&collected).contains(marker) {
        let remaining = deadline.saturating_duration_since(Instant::now());
        match rx.recv_timeout(remaining) {
            Ok(chunk) => collected.extend_from_slice(&chunk),
            Err(_) => break,
        }
    }
    let observed = String::from_utf8_lossy(&collected).into_owned();
    let _ = child.kill();
    let _ = child.wait();

    assert!(
        observed.contains(marker),
        "expected the pty to echo back the written marker, got: {observed:?}"
    );
}

#[test]
fn resize_updates_size() {
    let registry = TerminalRegistry::new();
    let cwd = std::env::temp_dir();
    let spawned = spawn_command(&cwd, 80, 24, sleeper_command()).expect("spawn pty");
    registry
        .register(
            "resize-test".to_string(),
            spawned.writer,
            spawned.master,
            spawned.child,
        )
        .expect("register");

    registry.resize("resize-test", 120, 40).expect("resize");

    let (cols, rows) = registry.size("resize-test").expect("read size back");
    assert_eq!((cols, rows), (120, 40));

    registry.close("resize-test");
}

#[test]
fn registry_shutdown_kills_children_and_their_descendants() {
    let registry = TerminalRegistry::new();
    let cwd = std::env::temp_dir();

    let mut spawned = spawn_command(&cwd, 80, 24, grandchild_command()).expect("spawn pty");
    answer_inherited_cursor_query(&mut *spawned.writer);
    registry
        .register(
            "shutdown-test".to_string(),
            spawned.writer,
            spawned.master,
            spawned.child,
        )
        .expect("register");
    let pid = registry
        .pid("shutdown-test")
        .expect("spawned child has a pid");
    // The registry still holds the child, so this PID is the outer child's.
    let outer = ProcessProbe::pin(pid);
    assert!(
        outer.alive(),
        "outer child should be alive right after spawn"
    );

    // Wait for the grandchild to appear in the process table.
    let discover_deadline = Instant::now() + Duration::from_secs(10);
    let mut grandchild_pid = None;
    while Instant::now() < discover_deadline {
        if let Some(found) = discover_child_pid(pid) {
            grandchild_pid = Some(found);
            break;
        }
        thread::sleep(Duration::from_millis(200));
    }
    let grandchild_pid = grandchild_pid.expect("grandchild never appeared in the process table");
    let grandchild = ProcessProbe::pin(grandchild_pid);
    assert!(
        grandchild.alive(),
        "grandchild pid {grandchild_pid} should be alive before shutdown"
    );

    registry.shutdown_all();

    let reap_deadline = Instant::now() + Duration::from_secs(10);
    let mut outer_gone = false;
    let mut grandchild_gone = false;
    while Instant::now() < reap_deadline && !(outer_gone && grandchild_gone) {
        outer_gone = !outer.alive();
        grandchild_gone = !grandchild.alive();
        if !(outer_gone && grandchild_gone) {
            thread::sleep(Duration::from_millis(100));
        }
    }

    assert!(outer_gone, "outer pid {pid} still alive after shutdown_all");
    assert!(
        grandchild_gone,
        "grandchild pid {grandchild_pid} still alive after shutdown_all"
    );
}

/// The core fix for #2: exit detection must come from `child.wait()` (the
/// real process), never from the pty pipe closing. On Windows, ConPTY keeps
/// its output pipe open until the master is explicitly closed, so a reader
/// relying on EOF would hang forever even for a child that exited
/// instantly — this test never even creates a reader for `spawned.reader`
/// (drops it unread) to prove `wait_for_exit` alone, driven purely by
/// `child.wait()`, still detects the exit within a few seconds.
#[test]
fn waiter_detects_a_shell_that_exits_on_its_own_within_a_few_seconds() {
    let cwd = std::env::temp_dir();
    let spawned = spawn_command(&cwd, 80, 24, immediate_exit_command()).expect("spawn pty");
    let SpawnedPty {
        master,
        mut writer,
        reader,
        child,
    } = spawned;
    drop(reader); // deliberately never read — see doc comment above.
    answer_inherited_cursor_query(&mut *writer);

    let registry = TerminalRegistry::new();
    let handle = registry
        .register("exit-test".to_string(), writer, master, child)
        .expect("register");

    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let code = wait_for_exit(&handle);
        let _ = tx.send(code);
    });

    let code = rx
        .recv_timeout(Duration::from_secs(5))
        .expect("wait_for_exit must detect the shell exiting within a few seconds");
    assert_eq!(code, Some(0));
}

/// Rejects the same class of `cwd` `open_workspace_terminal` would reject —
/// the embedded terminal's `terminal_open` command validates `cwd` through
/// this exact same helper (`workspace_terminal::resolve_workspace_dir`)
/// before ever touching `portable_pty`, so a path outside what the desktop
/// already knows about (today: "canonicalizes to an existing directory")
/// can never reach a pty spawn.
#[test]
fn rejects_cwd_outside_workspace() {
    let bogus = std::env::temp_dir().join("clio-terminal-does-not-exist-3f9c1a");
    let result = crate::workspace_terminal::resolve_workspace_dir(bogus.to_str().unwrap());
    assert!(result.is_err(), "a nonexistent cwd must be rejected");
}

#[test]
fn unix_shells_start_as_login_shells() {
    let expected: &[&str] = if cfg!(windows) { &[] } else { &["-l"] };
    for shell in ["/bin/zsh", "/bin/bash", "/opt/homebrew/bin/fish", "sh"] {
        assert_eq!(login_shell_args(shell), expected, "{shell}");
    }
    for shell in ["pwsh.exe", "cmd.exe", "/usr/bin/python3", "/bin/zsh-wrapper"] {
        assert!(login_shell_args(shell).is_empty(), "{shell}");
    }
}
