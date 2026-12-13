//! Install the backend's locked tool packages into managed storage, not the app payload.
//!
//! The installer must never outlive the desktop that started it. On Windows the
//! launcher's `--managed-package-command` wrapper ends it with this process. On
//! macOS and Linux every in-app installer runs in its own process group, and
//! [`stop_package_installs`] ends those groups when the desktop quits, relaunches
//! or moves itself to Applications, so a relaunched copy never runs a second
//! installer alongside an orphaned one.

#[cfg(windows)]
use std::os::windows::process::CommandExt;
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::{
    io::{BufRead, BufReader},
    sync::Mutex,
    thread,
};
#[cfg(unix)]
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};

use crate::package_stamp::{self, LaunchCheck};
use crate::supervisor_boot_log::boot_log_line;

pub(crate) fn bundled_python(runtime: &Path) -> Result<PathBuf, String> {
    let manifest = std::fs::read(runtime.join("runtime.json"))
        .map_err(|error| format!("read bundled runtime manifest: {error}"))?;
    let manifest: serde_json::Value = serde_json::from_slice(&manifest)
        .map_err(|error| format!("parse bundled runtime manifest: {error}"))?;
    if manifest["schema"].as_u64() != Some(1) {
        return Err("unsupported bundled runtime manifest schema".into());
    }
    let python = manifest["exec"][0]
        .as_str()
        .filter(|value| !value.is_empty())
        .ok_or("bundled runtime manifest has no interpreter")?;
    let relative = Path::new(python);
    if !relative
        .components()
        .all(|part| matches!(part, Component::Normal(_)))
    {
        return Err("bundled runtime interpreter must stay inside its runtime".into());
    }
    Ok(runtime.join(relative))
}

pub(crate) fn install_command(
    runtime: &Path,
    workspace: &Path,
    user: &Path,
) -> Result<Command, String> {
    let mut command = Command::new(bundled_python(runtime)?);
    command
        .args([
            "-I",
            "-B",
            "-X",
            "utf8",
            "-u",
            "-m",
            "clio_agent.runtime.document_install",
            "--workspace",
        ])
        .arg(workspace)
        .env("GACT_BUNDLED_RUNTIME_DIR", runtime)
        .stdin(Stdio::null());
    if std::env::var_os("CLIO_AGENT_HOME").is_none() && std::env::var_os("CLIO_USER_DIR").is_none()
    {
        let key = if user.ends_with("clio-user") {
            "CLIO_USER_DIR"
        } else {
            "CLIO_AGENT_HOME"
        };
        command.env(key, user);
    }
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    Ok(command)
}

/// What a launch did about the managed packages before starting the agent.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum PackageLaunch {
    /// Checked (and installed or repaired if needed) before the agent started.
    Checked,
    /// Unchanged since the last verified check: check again after the agent is ready.
    CheckAfterStart,
    /// Changed or never verified: installing or checking now, alongside the agent.
    CheckingAlongside,
}

/// On an unchanged warm launch (matching launch stamp), return immediately so the
/// agent starts without spawning blocking pre-boot Python checks; the post-start
/// background check re-verifies packages and protection and forgets the stamp on
/// failure. On first launch or after an install/runtime change, verify Windows
/// protection first, then prepare document packages alongside the agent.
pub(crate) fn prepare_packages(
    runtime: &Path,
    workspace: &Path,
    user: &Path,
) -> Result<PackageLaunch, String> {
    let reason = match package_stamp::launch_check(runtime, workspace, user) {
        LaunchCheck::Unchanged => {
            boot_log_line(
                "Managed packages and protected execution unchanged since their last check \
                 (reason=launch_stamp_unchanged); verifying in the background after the agent starts",
            );
            return Ok(PackageLaunch::CheckAfterStart);
        }
        LaunchCheck::Required(reason) => reason,
    };
    #[cfg(windows)]
    {
        let mut help = install_command(runtime, workspace, user)?;
        help.arg("--help");
        let mut fence = install_command(runtime, workspace, user)?;
        fence.arg("--protected-execution-only");
        let launcher = crate::supervisor_launcher::locate_launcher()?;
        let help = owned_package_command(help, &launcher);
        let fence = owned_package_command(fence, &launcher);
        if !check_fence(help, fence, &boot_log_line)? {
            boot_log_line("Runtime predates independent protected execution; checking managed packages before start");
            run_check(runtime, workspace, user, &boot_log_line)?;
            return Ok(PackageLaunch::Checked);
        }
    }
    boot_log_line(&format!(
        "Checking managed packages alongside the agent reason={reason}"
    ));
    check_packages_in_background(
        runtime.to_path_buf(),
        workspace.to_path_buf(),
        user.to_path_buf(),
    );
    Ok(PackageLaunch::CheckingAlongside)
}

/// A failed or unsupported fence is never replaced with an optimistic ready state.
#[cfg(any(windows, test))]
fn check_fence(
    probe: Command,
    check: Command,
    log: &(impl Fn(&str) + Sync),
) -> Result<bool, String> {
    if !supports_installer_argument(probe, "--protected-execution-only")? {
        return Ok(false);
    }
    run_install(check, log)?;
    Ok(true)
}

/// The full check for a launch that did not wait for it. It installs a first or
/// changed installation and repairs a damaged one (the Python step reinstalls
/// whatever no longer matches its receipt); every outcome is a typed boot-log line.
/// A failure, or a check stopped because the desktop quit, forgets the stamp so the
/// next launch checks again.
pub(crate) fn check_packages_in_background(runtime: PathBuf, workspace: PathBuf, user: PathBuf) {
    thread::spawn(move || {
        let started = std::time::Instant::now();
        let reused = std::sync::atomic::AtomicBool::new(false);
        let log = |line: &str| {
            if line.contains("Verified installation unchanged") {
                reused.store(true, std::sync::atomic::Ordering::Relaxed);
            }
            boot_log_line(line);
        };
        match run_check(&runtime, &workspace, &user, &log) {
            Ok(true) => {
                let reason = if reused.load(std::sync::atomic::Ordering::Relaxed) {
                    "managed_packages_unchanged"
                } else {
                    "managed_packages_installed"
                };
                boot_log_line(&format!(
                    "Managed packages checked reason={reason} {:.3}s",
                    started.elapsed().as_secs_f64()
                ));
            }
            Ok(false) => {}
            Err(error) => {
                let (outcome, reason) = if package_installs_stopped() {
                    ("stopped", "managed_packages_check_stopped")
                } else {
                    ("failed", "managed_packages_check_failed")
                };
                boot_log_line(&format!(
                    "Managed package check {outcome} reason={reason}: {error}"
                ));
                if let Err(error) = package_stamp::forget(&user) {
                    boot_log_line(&format!("reason=launch_stamp_not_removed: {error}"));
                }
            }
        }
    });
}

/// Run `document_install --reuse-installed` after a `--help` probe, and record the
/// launch stamp when it verified. The probe finds runtimes that predate reuse, and
/// runtimes whose agent prepares its optional packages itself.
fn run_check(
    runtime: &Path,
    workspace: &Path,
    user: &Path,
    log: &(impl Fn(&str) + Sync),
) -> Result<bool, String> {
    let startup = startup_command(runtime, workspace, user)?;
    #[cfg(windows)]
    let startup = owned_package_command(startup, &crate::supervisor_launcher::locate_launcher()?);
    let mut help = install_command(runtime, workspace, user)?;
    help.arg("--help");
    #[cfg(windows)]
    let help = owned_package_command(help, &crate::supervisor_launcher::locate_launcher()?);
    let verified = prepare_startup(help, startup, log)?;
    if verified {
        record_stamp(runtime, workspace, user);
    }
    Ok(verified)
}

#[cfg(windows)]
fn owned_package_command(command: Command, launcher: &Path) -> Command {
    let mut owned = Command::new(launcher);
    owned
        .arg("--managed-package-command")
        .arg(command.get_program())
        .args(command.get_args());
    for (key, value) in command.get_envs() {
        if let Some(value) = value {
            owned.env(key, value);
        } else {
            owned.env_remove(key);
        }
    }
    if let Some(directory) = command.get_current_dir() {
        owned.current_dir(directory);
    }
    owned.env("CLIO_DESKTOP_PARENT_PID", std::process::id().to_string());
    owned.stdin(Stdio::null()).creation_flags(0x0800_0000);
    owned
}

fn record_stamp(runtime: &Path, workspace: &Path, user: &Path) {
    if let Err(error) = package_stamp::record_verified(runtime, workspace, user) {
        // Not fatal: the next launch checks before starting, as it did before stamps.
        boot_log_line(&format!("reason=launch_stamp_not_recorded: {error}"));
    }
}

/// Run the startup check; `Ok(true)` when it verified the packages, `Ok(false)` when
/// nothing was checked: the runtime predates package reuse, or its agent checks and
/// prepares the optional packages itself.
fn prepare_startup(
    probe: Command,
    startup: Command,
    log: &(impl Fn(&str) + Sync),
) -> Result<bool, String> {
    let help = installer_help(probe)?;
    if offers_argument(&help, DEFER_OPTIONAL) {
        // Its agent starts the same check at every start (one owner), and runs the
        // optional setup in its own background worker. A second check here would
        // install the same packages alongside that worker.
        log("Managed packages are checked by the agent, which prepares them in the background reason=managed_packages_prepared_by_agent");
        return Ok(false);
    }
    if !offers_argument(&help, "--reuse-installed") {
        log("This CLIO runtime predates package reuse. Keeping its installed packages; update CLIO from System version.");
        return Ok(false);
    }
    run_install(startup, log).map(|()| true)
}

fn installer_help(mut probe: Command) -> Result<String, String> {
    let help = probe
        .output()
        .map_err(|error| format!("inspect managed package setup: {error}"))?;
    if !help.status.success() {
        return Err(format!(
            "inspect managed package setup failed ({}): {}",
            help.status,
            String::from_utf8_lossy(&help.stderr)
        ));
    }
    Ok(String::from_utf8_lossy(&help.stdout).into_owned())
}

fn offers_argument(help: &str, argument: &str) -> bool {
    help.split_whitespace()
        .any(|arg| arg.trim_matches(|c: char| matches!(c, '[' | ']' | ',')) == argument)
}

#[cfg(any(windows, test))]
fn supports_installer_argument(probe: Command, argument: &str) -> Result<bool, String> {
    installer_help(probe).map(|help| offers_argument(&help, argument))
}

fn startup_command(runtime: &Path, workspace: &Path, user: &Path) -> Result<Command, String> {
    let mut command = install_command(runtime, workspace, user)?;
    command.arg("--reuse-installed");
    Ok(command)
}

/// The installer argument that builds the agents' clio-kit tool servers during an install.
const PREPARE_TOOL_SERVERS: &str = "--prepare-tool-servers";

/// The environment variable that asks an install to build the tool servers too
/// (`install.ps1 -PrepareToolServers` sets it, for offline or air-gapped machines).
const PREPARE_TOOL_SERVERS_ENV: &str = "CLIO_INSTALL_PREPARE_TOOL_SERVERS";

/// The installer argument that finishes only the startup essentials during an install
/// and prepares Office, the document tools, gh, rg and Tectonic in a detached
/// background worker. That worker outlives the installer; the agent reports its
/// progress, and starts it again at launch if it did not finish.
const DEFER_OPTIONAL: &str = "--defer-optional";

/// The installer argument that installs the named providers' support (their SDK and
/// client) during the install, so a provider chosen in setup works on first launch.
const PROVIDER_SUPPORT: &str = "--provider-support";

/// The `--prepare-runtime` argument that carries the provider ids chosen in setup
/// (the installer's `provider_ids`, comma-separated).
#[cfg(any(windows, test))]
pub(crate) const PROVIDER_IDS_ARGUMENT: &str = "--provider-ids";

/// The provider ids after [`PROVIDER_IDS_ARGUMENT`] on a command line, or "".
#[cfg(any(windows, test))]
pub(crate) fn provider_ids_argument(args: impl IntoIterator<Item = std::ffi::OsString>) -> String {
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        if arg == PROVIDER_IDS_ARGUMENT {
            return args
                .next()
                .map(|value| value.to_string_lossy().into_owned())
                .unwrap_or_default();
        }
    }
    String::new()
}

/// The installable provider kinds among the chosen provider ids, comma-separated in
/// a stable order. These are clio-agent's `PROVIDER_SUPPORT` kinds
/// (providers/dependencies.py): every ALCF endpoint shares the `argonne` sign-in.
/// The other providers need nothing installed in the agent's environment.
fn provider_support_kinds(provider_ids: &str) -> String {
    let chosen: Vec<&str> = provider_ids
        .split(',')
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .collect();
    let wanted = |kind: &str| {
        chosen.iter().any(|id| match kind {
            "argonne" => *id == "argonne" || id.starts_with("argonne_"),
            _ => *id == kind,
        })
    };
    ["copilot", "claude_code", "argonne"]
        .into_iter()
        .filter(|kind| wanted(kind))
        .collect::<Vec<_>>()
        .join(",")
}

/// Whether this install was asked to build the agents' tool servers. By default it is
/// not: CLIO asks in the conversation when an agent needs a server that is not
/// enabled, and enabling it downloads it then (clio-agent ledger LZ-D1).
fn tool_servers_wanted(value: Option<std::ffi::OsString>) -> bool {
    value.is_some_and(|value| value == "1")
}

/// The install's optional arguments, each added only when the runtime's `--help`
/// lists it (older runtimes reject unknown arguments).
///
/// An install asked for the tool servers ([`tool_servers_wanted`], an offline or
/// air-gapped machine) prepares everything now. Otherwise it defers the optional
/// packages, so setup ends once CLIO can start; a runtime without that keeps the
/// full install. The support of the providers chosen in setup installs now in
/// either case, so the first conversation with them does not stop to install it.
fn with_install_options(
    mut install: Command,
    help: Command,
    tool_servers: bool,
    provider_ids: &str,
    log: &(impl Fn(&str) + Sync),
) -> Result<Command, String> {
    let help = installer_help(help)?;
    let kinds = provider_support_kinds(provider_ids);
    if !kinds.is_empty() {
        if offers_argument(&help, PROVIDER_SUPPORT) {
            install.arg(PROVIDER_SUPPORT).arg(&kinds);
        } else {
            log(&format!(
                "This CLIO runtime predates install-time provider support; CLIO installs it for {kinds} when first used"
            ));
        }
    }
    if tool_servers {
        if offers_argument(&help, PREPARE_TOOL_SERVERS) {
            install.arg(PREPARE_TOOL_SERVERS);
        } else {
            log(
                "This CLIO runtime predates install-time tool servers; their first use builds them",
            );
        }
    } else if offers_argument(&help, DEFER_OPTIONAL) {
        install.arg(DEFER_OPTIONAL);
    } else {
        log("This CLIO runtime prepares Office and the document tools during setup");
    }
    Ok(install)
}

/// The installer's explicit package setup (no reuse of earlier checks).
/// `provider_ids` are the providers chosen in setup ("" when none were asked).
pub(crate) fn prepare_packages_for_install(
    runtime: &Path,
    workspace: &Path,
    user: &Path,
    #[cfg_attr(not(windows), allow(unused_variables))] provider_ids: &str,
) -> Result<(), String> {
    // The `--prepare-runtime` step runs without a window, from a terminal or an
    // install script: keep it in their process group so Ctrl+C still reaches it.
    #[allow(unused_mut)]
    let mut command = explicit_install_command(runtime, workspace, user)?;
    #[cfg(windows)]
    {
        let mut help = install_command(runtime, workspace, user)?;
        help.arg("--help");
        command = with_install_options(
            command,
            help,
            tool_servers_wanted(std::env::var_os(PREPARE_TOOL_SERVERS_ENV)),
            provider_ids,
            &boot_log_line,
        )?;
    }
    run_foreground_install(command, &boot_log_line)?;
    // The first launch after this install starts the agent without re-checking.
    record_stamp(runtime, workspace, user);
    Ok(())
}

/// Whether the first launch after a setup prepares the runtime before the agent
/// starts. Windows always does: its setup no longer runs the protected-execution
/// setup and the startup essentials itself. macOS and Linux do only when the setup
/// chose a provider whose support installs into the agent's environment; otherwise
/// [`prepare_packages`] already checks the packages alongside the agent.
pub(crate) fn setup_step_wanted(provider_ids: &str) -> bool {
    cfg!(windows) || !provider_support_kinds(provider_ids).is_empty()
}

/// The setup's runtime preparation, run by the first launch behind the open window:
/// `document_install` with the one-time protected execution on Windows, the support
/// of the providers chosen in setup, and `--defer-optional` when the runtime offers it
/// (each option probed through `--help`). The desktop owns the process, so quitting
/// stops it. On success the launch stamp is recorded, so the agent starts without a
/// second check.
pub(crate) fn prepare_packages_after_setup(
    runtime: &Path,
    workspace: &Path,
    user: &Path,
    provider_ids: &str,
) -> Result<(), String> {
    let mut help = install_command(runtime, workspace, user)?;
    help.arg("--help");
    #[cfg(windows)]
    let launcher = crate::supervisor_launcher::locate_launcher()?;
    #[cfg(windows)]
    let help = owned_package_command(help, &launcher);
    let command = with_install_options(
        explicit_install_command(runtime, workspace, user)?,
        help,
        tool_servers_wanted(std::env::var_os(PREPARE_TOOL_SERVERS_ENV)),
        provider_ids,
        &boot_log_line,
    )?;
    #[cfg(windows)]
    let command = owned_package_command(command, &launcher);
    run_install(command, &boot_log_line)?;
    record_stamp(runtime, workspace, user);
    Ok(())
}

fn explicit_install_command(
    runtime: &Path,
    workspace: &Path,
    user: &Path,
) -> Result<Command, String> {
    #[allow(unused_mut)]
    let mut command = install_command(runtime, workspace, user)?;
    // The one-time sandbox setup with administrator approval exists only on Windows.
    #[cfg(windows)]
    command.arg("--setup-protected-execution");
    Ok(command)
}

/// Run an installer the desktop owns: on macOS and Linux [`stop_package_installs`]
/// ends it on quit.
#[cfg(unix)]
fn run_install(command: Command, log: &(impl Fn(&str) + Sync)) -> Result<(), String> {
    PACKAGE_INSTALLS.run(command, log)
}

#[cfg(not(unix))]
fn run_install(command: Command, log: &(impl Fn(&str) + Sync)) -> Result<(), String> {
    run_foreground_install(command, log)
}

fn run_foreground_install(command: Command, log: &(impl Fn(&str) + Sync)) -> Result<(), String> {
    monitor_install(spawn_install(command)?, log)
}

fn spawn_install(mut command: Command) -> Result<Child, String> {
    command
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("start managed package installation: {error}"))
}

/// How long an interrupted installer may take to remove its staging folders and
/// release its locks before it is terminated.
#[cfg(unix)]
const INSTALL_INTERRUPT_GRACE: Duration = Duration::from_secs(8);
#[cfg(unix)]
const INSTALL_TERMINATE_GRACE: Duration = Duration::from_secs(2);
#[cfg(unix)]
const INSTALL_KILL_GRACE: Duration = Duration::from_secs(1);
#[cfg(unix)]
const INSTALL_STOPPED: &str = "managed package installation stopped: the desktop is quitting";

#[cfg(unix)]
static PACKAGE_INSTALLS: InstallerGroups = InstallerGroups::new();

/// Stop every managed-package installer this desktop started, before it exits.
///
/// On macOS and Linux nothing else ends them: an installer left running reparents
/// to launchd/init, keeps extracting (possibly from an ejectable disk image) and
/// overlaps the next launch's own check. Installers started after this are refused.
/// Windows installers end with the desktop through the launcher's
/// `--managed-package-command` wrapper, so this does nothing there.
pub(crate) fn stop_package_installs() {
    #[cfg(unix)]
    {
        let started = Instant::now();
        let stopped = PACKAGE_INSTALLS.stop(INSTALL_INTERRUPT_GRACE);
        if stopped > 0 {
            boot_log_line(&format!(
                "Managed package check stopped reason=desktop_quit installers={stopped} {:.3}s",
                started.elapsed().as_secs_f64()
            ));
        }
    }
}

#[cfg(unix)]
fn package_installs_stopped() -> bool {
    PACKAGE_INSTALLS.stopped.load(Ordering::SeqCst)
}

#[cfg(not(unix))]
fn package_installs_stopped() -> bool {
    false
}

/// The process groups of the running installers (each led by the installer itself).
#[cfg(unix)]
struct InstallerGroups {
    running: Mutex<Vec<u32>>,
    stopped: AtomicBool,
}

#[cfg(unix)]
impl InstallerGroups {
    const fn new() -> Self {
        Self {
            running: Mutex::new(Vec::new()),
            stopped: AtomicBool::new(false),
        }
    }

    fn running(&self) -> std::sync::MutexGuard<'_, Vec<u32>> {
        self.running
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn run(&self, mut command: Command, log: &(impl Fn(&str) + Sync)) -> Result<(), String> {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
        // Spawn and register under the lock so `stop` either sees this installer
        // or has already refused it.
        let child = {
            let mut running = self.running();
            if self.stopped.load(Ordering::SeqCst) {
                return Err(INSTALL_STOPPED.into());
            }
            let child = spawn_install(command)?;
            running.push(child.id());
            child
        };
        let group = child.id();
        let result = monitor_install(child, log);
        self.running().retain(|running| *running != group);
        result
    }

    /// Interrupt every installer group, then terminate and finally kill what is
    /// left. Returns how many installers were running.
    ///
    /// SIGINT comes first because the Python installer turns it into
    /// `KeyboardInterrupt`: its temporary staging folders (such as an Office
    /// extraction) and file locks are cleaned up, and the extraction tools in its
    /// group stop with it.
    fn stop(&self, interrupt_grace: Duration) -> usize {
        use crate::supervisor_shutdown::{terminate_process_group, unix_process_group_is_empty};

        let groups = {
            let running = self.running();
            self.stopped.store(true, Ordering::SeqCst);
            running.clone()
        };
        if groups.is_empty() {
            return 0;
        }
        let wait = |grace: Duration| {
            let deadline = Instant::now() + grace;
            loop {
                let remaining: Vec<u32> = groups
                    .iter()
                    .copied()
                    .filter(|group| !unix_process_group_is_empty(*group))
                    .collect();
                if remaining.is_empty() || Instant::now() >= deadline {
                    return remaining;
                }
                thread::sleep(Duration::from_millis(50));
            }
        };
        for group in &groups {
            terminate_process_group(*group, libc::SIGINT);
        }
        for (signal, grace) in [
            (libc::SIGTERM, interrupt_grace),
            (libc::SIGKILL, INSTALL_TERMINATE_GRACE),
        ] {
            for group in wait(grace) {
                terminate_process_group(group, signal);
            }
        }
        wait(INSTALL_KILL_GRACE);
        groups.len()
    }
}

fn monitor_install(mut child: Child, log: &(impl Fn(&str) + Sync)) -> Result<(), String> {
    let stdout = child.stdout.take().expect("piped installer stdout");
    let stderr = child.stderr.take().expect("piped installer stderr");
    let tail = Mutex::new(String::new());
    let status = thread::scope(|scope| {
        scope.spawn(|| {
            for line in BufReader::new(stdout).lines() {
                let Ok(line) = line else { break };
                log(&line);
                // Retain installer-command progress as well as Desktop's log.
                crate::install_log::line(&line);
            }
        });
        scope.spawn(|| {
            for line in BufReader::new(stderr).lines() {
                let Ok(line) = line else { break };
                log(&line);
                crate::install_log::record(&line);
                if let Ok(mut detail) = tail.lock() {
                    detail.push_str(&line);
                    detail.push('\n');
                    if detail.len() > 8000 {
                        *detail = detail
                            .chars()
                            .rev()
                            .take(4000)
                            .collect::<String>()
                            .chars()
                            .rev()
                            .collect();
                    }
                }
            }
        });
        child.wait()
    })
    .map_err(|error| format!("wait for managed package installation: {error}"))?;
    if !status.success() {
        let detail = tail.into_inner().unwrap_or_default();
        return Err(format!(
            "managed Python/Node/Office package installation failed ({status}): {detail}"
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn package_owner_preserves_command_and_environment_without_attaching_the_gui() {
        let mut python = Command::new("private/python.exe");
        python.args([
            "-B",
            "-m",
            "clio_agent.runtime.document_install",
            "--reuse-installed",
        ]);
        python
            .env("GACT_BUNDLED_RUNTIME_DIR", "private")
            .env_remove("UNUSED_INSTALLER_INPUT");
        python.current_dir("workspace");
        let owned = owned_package_command(python, Path::new("private/launcher.exe"));
        assert_eq!(owned.get_program(), "private/launcher.exe");
        assert_eq!(
            owned.get_args().collect::<Vec<_>>(),
            [
                "--managed-package-command",
                "private/python.exe",
                "-B",
                "-m",
                "clio_agent.runtime.document_install",
                "--reuse-installed"
            ]
        );
        assert_eq!(owned.get_current_dir(), Some(Path::new("workspace")));
        assert!(owned
            .get_envs()
            .any(|(key, value)| key == "CLIO_DESKTOP_PARENT_PID"
                && value == Some(std::ffi::OsStr::new(&std::process::id().to_string()))));
        assert!(owned
            .get_envs()
            .any(|(key, value)| key == "GACT_BUNDLED_RUNTIME_DIR"
                && value == Some(std::ffi::OsStr::new("private"))));
        assert!(owned
            .get_envs()
            .any(|(key, value)| key == "UNUSED_INSTALLER_INPUT" && value.is_none()));
    }

    struct RuntimeFixture(PathBuf);

    impl RuntimeFixture {
        fn new() -> Self {
            static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
            let id = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
            let path = std::env::temp_dir()
                .join(format!("clio-install-command-{}-{id}", std::process::id()));
            std::fs::create_dir(&path).unwrap();
            let fixture = Self(path);
            fixture.manifest(r#"{"schema":1,"exec":["python/bin/python3.14","-I"]}"#);
            fixture
        }

        fn manifest(&self, content: &str) {
            std::fs::write(self.0.join("runtime.json"), content).unwrap();
        }
    }

    impl Drop for RuntimeFixture {
        fn drop(&mut self) {
            std::fs::remove_dir_all(&self.0).unwrap();
        }
    }

    #[test]
    fn validates_the_runtime_interpreter_before_launching() {
        let fixture = RuntimeFixture::new();
        for manifest in [
            r#"{"schema":2,"exec":["python/bin/python3.14"]}"#,
            r#"{"schema":1,"exec":[]}"#,
            r#"{"schema":1,"exec":[""]}"#,
            r#"{"schema":1,"exec":["../outside"]}"#,
            r#"{"schema":1,"exec":["/outside"]}"#,
            "invalid json",
        ] {
            fixture.manifest(manifest);
            assert!(bundled_python(&fixture.0).is_err(), "{manifest}");
        }
    }

    #[test]
    fn routine_startup_requests_reuse_without_creating_sandbox_accounts() {
        let fixture = RuntimeFixture::new();
        let path = fixture.0.as_path();
        let startup = startup_command(path, path, path).unwrap();
        assert!(startup.get_args().any(|arg| arg == "--reuse-installed"));
        assert!(!startup
            .get_args()
            .any(|arg| arg == "--setup-protected-execution"));
    }

    #[test]
    fn startup_help_fixture() {
        match std::env::var("CLIO_SETUP_HELP_FIXTURE").as_deref() {
            Ok("legacy") => {
                println!("usage: document_install.py [-h] [--workspace WORKSPACE]");
                std::process::exit(0);
            }
            Ok("modern") => {
                println!("usage: document_install.py [--reuse-installed]");
                std::process::exit(0);
            }
            Ok("fence") => {
                println!("usage: document_install.py [--protected-execution-only]");
                std::process::exit(0);
            }
            Ok("tool_servers") => {
                println!("usage: document_install.py [--reuse-installed] [--prepare-tool-servers]");
                std::process::exit(0);
            }
            Ok("defer") => {
                println!(
                    "usage: document_install.py [--reuse-installed] [--prepare-tool-servers] [--defer-optional]"
                );
                std::process::exit(0);
            }
            Ok("providers") => {
                println!(
                    "usage: document_install.py [--reuse-installed] [--provider-support KINDS] [--defer-optional]"
                );
                std::process::exit(0);
            }
            Ok("failed") => {
                eprintln!("ImportError: package setup could not load");
                std::process::exit(2);
            }
            _ => {}
        }
    }

    fn help_fixture(mode: &str) -> Command {
        let mut command = Command::new(std::env::current_exe().unwrap());
        command
            .args([
                "--exact",
                "execution_install::tests::startup_help_fixture",
                "--nocapture",
            ])
            .env("CLIO_SETUP_HELP_FIXTURE", mode);
        command
    }

    #[test]
    fn legacy_startup_keeps_existing_packages_without_running_unsupported_arguments() {
        let lines = Mutex::new(Vec::new());
        prepare_startup(
            help_fixture("legacy"),
            Command::new("must-not-run-old-installer"),
            &|line| lines.lock().unwrap().push(line.to_string()),
        )
        .unwrap();
        assert!(lines
            .into_inner()
            .unwrap()
            .iter()
            .any(|line| line.contains("Keeping its installed packages")));
    }

    #[test]
    fn modern_startup_runs_setup_and_preserves_its_failure() {
        let mut startup = Command::new(std::env::current_exe().unwrap());
        startup
            .args([
                "--exact",
                "execution_install::tests::installer_output_fixture",
                "--nocapture",
            ])
            .env("CLIO_INSTALL_OUTPUT_FIXTURE", "1");
        let error = prepare_startup(help_fixture("modern"), startup, &|_| {}).unwrap_err();
        assert!(error.contains("permission preparation failed"));
    }

    #[test]
    fn old_runtimes_require_the_full_check_instead_of_skipping_the_fence() {
        assert!(!check_fence(
            help_fixture("modern"),
            Command::new("must-not-run-unsupported-argument"),
            &|_| {},
        )
        .unwrap());
    }

    #[test]
    fn independent_fence_verification_preserves_a_real_setup_failure() {
        let mut check = Command::new(std::env::current_exe().unwrap());
        check
            .args([
                "--exact",
                "execution_install::tests::installer_output_fixture",
                "--nocapture",
            ])
            .env("CLIO_INSTALL_OUTPUT_FIXTURE", "1");
        let error = check_fence(help_fixture("fence"), check, &|_| {}).unwrap_err();
        assert!(error.contains("permission preparation failed"));
    }

    #[test]
    fn independent_fence_verification_requires_success_before_packages_may_defer() {
        assert!(check_fence(help_fixture("fence"), help_fixture("legacy"), &|_| {}).unwrap());
    }

    #[test]
    fn installs_build_no_tool_servers_unless_asked() {
        assert!(!tool_servers_wanted(None));
        assert!(!tool_servers_wanted(Some("0".into())));
        assert!(!tool_servers_wanted(Some("yes".into())));
        assert!(tool_servers_wanted(Some("1".into())));
        assert_eq!(
            PREPARE_TOOL_SERVERS_ENV,
            "CLIO_INSTALL_PREPARE_TOOL_SERVERS"
        );
    }

    #[test]
    fn installs_build_tool_servers_only_when_the_runtime_offers_it() {
        let offered = with_install_options(
            Command::new("installer"),
            help_fixture("defer"),
            true,
            "",
            &|_| {},
        )
        .unwrap();
        assert!(offered.get_args().any(|arg| arg == PREPARE_TOOL_SERVERS));
        assert!(!offered.get_args().any(|arg| arg == DEFER_OPTIONAL));

        let lines = Mutex::new(Vec::new());
        let older = with_install_options(
            Command::new("installer"),
            help_fixture("modern"),
            true,
            "",
            &|line| lines.lock().unwrap().push(line.to_string()),
        )
        .unwrap();
        assert!(!older.get_args().any(|arg| arg == PREPARE_TOOL_SERVERS));
        assert!(lines
            .into_inner()
            .unwrap()
            .iter()
            .any(|line| line.contains("predates install-time tool servers")));

        let error = with_install_options(
            Command::new("installer"),
            help_fixture("failed"),
            false,
            "",
            &|_| {},
        )
        .unwrap_err();
        assert!(error.contains("ImportError: package setup could not load"));
    }

    #[test]
    fn installs_defer_optional_packages_only_when_the_runtime_offers_it() {
        let deferred = with_install_options(
            Command::new("installer"),
            help_fixture("defer"),
            false,
            "",
            &|_| {},
        )
        .unwrap();
        assert!(deferred.get_args().any(|arg| arg == DEFER_OPTIONAL));
        assert!(!deferred.get_args().any(|arg| arg == PREPARE_TOOL_SERVERS));

        let full = with_install_options(
            Command::new("installer"),
            help_fixture("tool_servers"),
            false,
            "",
            &|_| {},
        )
        .unwrap();
        assert_eq!(full.get_args().count(), 0);
    }

    #[test]
    fn chosen_providers_map_to_the_support_clio_agent_installs() {
        assert_eq!(provider_support_kinds(""), "");
        assert_eq!(provider_support_kinds("codex,openai,ollama,llama_cpp"), "");
        assert_eq!(
            provider_support_kinds("argonne_tara,claude_code, copilot,argonne_sophia"),
            "copilot,claude_code,argonne"
        );
        let args = [
            "clio-desktop.exe",
            "--prepare-runtime",
            "--provider-ids",
            "copilot,codex",
        ]
        .map(std::ffi::OsString::from);
        assert_eq!(provider_ids_argument(args), "copilot,codex");
        assert_eq!(
            provider_ids_argument(["clio-desktop.exe", "--prepare-runtime"].map(Into::into)),
            ""
        );
    }

    #[test]
    fn installs_chosen_provider_support_only_when_the_runtime_offers_it() {
        let offered = with_install_options(
            Command::new("installer"),
            help_fixture("providers"),
            false,
            "codex,copilot,argonne_metis",
            &|_| {},
        )
        .unwrap();
        let args: Vec<_> = offered.get_args().collect();
        assert_eq!(
            args,
            [PROVIDER_SUPPORT, "copilot,argonne", DEFER_OPTIONAL].map(std::ffi::OsStr::new)
        );

        let none_chosen = with_install_options(
            Command::new("installer"),
            help_fixture("providers"),
            false,
            "codex",
            &|_| {},
        )
        .unwrap();
        assert!(!none_chosen.get_args().any(|arg| arg == PROVIDER_SUPPORT));

        let lines = Mutex::new(Vec::new());
        let older = with_install_options(
            Command::new("installer"),
            help_fixture("defer"),
            false,
            "copilot",
            &|line| lines.lock().unwrap().push(line.to_string()),
        )
        .unwrap();
        assert!(!older.get_args().any(|arg| arg == PROVIDER_SUPPORT));
        assert!(lines
            .into_inner()
            .unwrap()
            .iter()
            .any(|line| line.contains("predates install-time provider support")));
    }

    #[test]
    fn startup_leaves_packages_to_an_agent_that_prepares_them_itself() {
        let lines = Mutex::new(Vec::new());
        let verified = prepare_startup(
            help_fixture("defer"),
            Command::new("must-not-run-a-second-installer"),
            &|line| lines.lock().unwrap().push(line.to_string()),
        )
        .unwrap();
        assert!(!verified);
        assert!(lines
            .into_inner()
            .unwrap()
            .iter()
            .any(|line| line.contains("reason=managed_packages_prepared_by_agent")));
    }

    #[test]
    fn a_broken_help_probe_does_not_silently_skip_setup() {
        let error = prepare_startup(
            help_fixture("failed"),
            Command::new("must-not-run-installer"),
            &|_| {},
        )
        .unwrap_err();
        assert!(error.contains("ImportError: package setup could not load"));
    }

    #[cfg(windows)]
    #[test]
    fn only_explicit_installation_requests_sandbox_creation() {
        let fixture = RuntimeFixture::new();
        let path = fixture.0.as_path();
        let ordinary = startup_command(path, path, path).unwrap();
        let installation = explicit_install_command(path, path, path).unwrap();
        assert!(!ordinary
            .get_args()
            .any(|arg| arg == "--setup-protected-execution"));
        assert!(ordinary.get_args().any(|arg| arg == "--reuse-installed"));
        assert!(!installation
            .get_args()
            .any(|arg| arg == "--reuse-installed"));
        assert!(installation
            .get_args()
            .any(|arg| arg == "--setup-protected-execution"));
    }

    #[test]
    fn installer_output_fixture() {
        if std::env::var("CLIO_INSTALL_OUTPUT_FIXTURE").as_deref() != Ok("1") {
            return;
        }
        println!("Preparing sandbox read/execute access: bundled_runtime...");
        eprintln!("permission preparation failed");
        std::process::exit(7);
    }

    #[test]
    fn streams_progress_and_retains_failure_output() {
        let mut command = Command::new(std::env::current_exe().unwrap());
        command
            .args([
                "--exact",
                "execution_install::tests::installer_output_fixture",
                "--nocapture",
            ])
            .env("CLIO_INSTALL_OUTPUT_FIXTURE", "1");
        let lines = Mutex::new(Vec::new());
        let error = run_install(command, &|line| {
            lines.lock().unwrap().push(line.to_string())
        })
        .unwrap_err();
        assert!(error.contains("permission preparation failed"));
        let lines = lines.into_inner().unwrap();
        assert!(lines.iter().any(|line| line.contains("bundled_runtime")));
        assert!(lines
            .iter()
            .any(|line| line.contains("permission preparation failed")));
    }

    #[test]
    fn installer_uses_bundled_python_and_managed_workspace() {
        let fixture = RuntimeFixture::new();
        let runtime = fixture.0.as_path();
        let workspace = Path::new("managed workspace");
        let command = install_command(runtime, workspace, Path::new("user")).unwrap();
        assert_eq!(command.get_program(), runtime.join("python/bin/python3.14"));
        let args: Vec<_> = command.get_args().collect();
        assert_eq!(
            args,
            [
                "-I",
                "-B",
                "-X",
                "utf8",
                "-u",
                "-m",
                "clio_agent.runtime.document_install",
                "--workspace",
                "managed workspace"
            ]
        );
        assert!(command
            .get_envs()
            .any(|(key, value)| key == "GACT_BUNDLED_RUNTIME_DIR"
                && value == Some(runtime.as_os_str())));
    }
}

#[cfg(all(test, unix))]
mod stop_tests {
    use super::*;
    use crate::supervisor_shutdown::unix_process_group_is_empty;
    use std::sync::atomic::AtomicU32;

    fn wait_until(ready: impl Fn() -> bool) {
        let deadline = Instant::now() + Duration::from_secs(10);
        while !ready() {
            assert!(
                Instant::now() < deadline,
                "the fake installer never started"
            );
            thread::sleep(Duration::from_millis(20));
        }
    }

    fn fake_installer(script: &str) -> Command {
        let mut command = Command::new("/bin/sh");
        command.args(["-c", script]);
        command
    }

    #[test]
    fn stopping_ends_the_whole_installer_group_and_refuses_new_installs() {
        let installs = InstallerGroups::new();
        let grandchild = AtomicU32::new(0);
        // The backgrounded `sleep` ignores SIGINT, like a tool that does not
        // handle it, so stopping has to escalate for the group to empty.
        let command = fake_installer("sleep 60 & echo \"$!\"; sleep 60; wait");
        thread::scope(|scope| {
            let install = scope.spawn(|| {
                installs.run(command, &|line| {
                    if let Ok(pid) = line.trim().parse() {
                        grandchild.store(pid, Ordering::SeqCst);
                    }
                })
            });
            wait_until(|| grandchild.load(Ordering::SeqCst) != 0);
            let group = installs.running()[0];
            let started = Instant::now();
            assert_eq!(installs.stop(Duration::from_millis(300)), 1);
            assert!(
                started.elapsed() < Duration::from_secs(5),
                "stopping took {:?}",
                started.elapsed()
            );
            assert!(unix_process_group_is_empty(group));
            let grandchild = grandchild.load(Ordering::SeqCst) as libc::pid_t;
            assert_ne!(unsafe { libc::kill(grandchild, 0) }, 0);
            assert!(install.join().unwrap().is_err());
        });
        assert!(installs.running().is_empty());
        assert!(installs.stopped.load(Ordering::SeqCst));
        assert_eq!(
            installs.run(fake_installer("exit 0"), &|_| {}),
            Err(INSTALL_STOPPED.to_string())
        );
    }

    #[test]
    fn stopping_interrupts_the_installer_before_terminating_it() {
        let installs = InstallerGroups::new();
        let ready = AtomicBool::new(false);
        let command = fake_installer("trap 'exit 7' INT; sleep 60 & echo ready; wait");
        thread::scope(|scope| {
            let install = scope.spawn(|| {
                installs.run(command, &|line| {
                    if line == "ready" {
                        ready.store(true, Ordering::SeqCst);
                    }
                })
            });
            wait_until(|| ready.load(Ordering::SeqCst));
            assert_eq!(installs.stop(Duration::from_millis(500)), 1);
            let error = install.join().unwrap().unwrap_err();
            // Exit 7 comes from the SIGINT trap; SIGTERM would end it by signal.
            assert!(error.contains("exit status: 7"), "{error}");
        });
        assert!(installs.running().is_empty());
    }

    #[test]
    fn stopping_with_no_installer_running_returns_at_once() {
        let installs = InstallerGroups::new();
        let started = Instant::now();
        assert_eq!(installs.stop(INSTALL_INTERRUPT_GRACE), 0);
        assert!(started.elapsed() < Duration::from_secs(1));
    }
}
