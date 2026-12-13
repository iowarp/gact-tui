//! Brand-driven construction of the upstream installer command line.
//!
//! Only relevant for managed brands (those with a `backend.install` block);
//! the neutral connect-mode default ships no installer and never reaches here.

use crate::brand_backend::{brand_backend, BrandInstall};

/// A UI-supplied version or ref, trimmed and validated to a conservative charset
/// (alphanumerics plus `.`, `_`, `-`, `/`) so it can never inject extra shell.
fn safe_value(value: &str) -> Option<String> {
    let trimmed = value.trim();
    let safe = !trimmed.is_empty()
        && trimmed
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/'));
    safe.then(|| trimmed.to_string())
}

/// The installer's own options for this install, the ones its documentation shows.
///
/// A target version (from the version-badge update panel, a release tag like
/// `v0.5.2`) installs that release: `--version <tag>`. Otherwise a brand that pins
/// a source ref (`install.ref`) builds that ref: `--source --ref <ref>`; a brand
/// without one installs the latest stable release (no options). A value outside
/// the safe charset is ignored.
pub(crate) fn installer_args(install: &BrandInstall, target_version: Option<&str>) -> Vec<String> {
    if let Some(version) = target_version.and_then(safe_value) {
        return vec!["--version".to_string(), version];
    }
    match safe_value(&install.r#ref) {
        Some(git_ref) => vec!["--source".to_string(), "--ref".to_string(), git_ref],
        None => Vec::new(),
    }
}

/// The shell program + argument vector that runs the brand's UPSTREAM
/// installer for the current OS. This is the SAME script the manual error
/// card tells the user to copy-paste; the one-swoop flow just runs it for them
/// and streams the output. Pure (no spawn, no I/O) so the exact command line is
/// unit-testable per-OS.
///
/// Repair and install run the same command: running the installer again over a
/// release installation always rebuilds its environment (keeping the previous one
/// until the new one is in place), so no separate force switch is needed.
pub(crate) fn build_install_command(
    install: &BrandInstall,
    args: &[String],
) -> (String, Vec<String>) {
    let options = args.join(" ");
    if cfg!(windows) {
        let url = &install.windows_url;
        let script = if options.is_empty() {
            format!("irm {url} | iex")
        } else {
            format!("& ([scriptblock]::Create((irm {url}))) {options}")
        };
        (
            "powershell".to_string(),
            vec![
                "-NoProfile".to_string(),
                "-ExecutionPolicy".to_string(),
                "Bypass".to_string(),
                "-Command".to_string(),
                script,
            ],
        )
    } else {
        let url = &install.unix_url;
        // pipefail: a failed download must fail the install, not hand bash an empty
        // script that "succeeds" (the lite AppImage's first run then waited out its
        // readiness window instead of showing curl's error).
        let script = if options.is_empty() {
            format!("set -o pipefail; curl -fsSL {url} | bash")
        } else {
            format!("set -o pipefail; curl -fsSL {url} | bash -s -- {options}")
        };
        ("bash".to_string(), vec!["-c".to_string(), script])
    }
}

/// Convenience over [`build_install_command`] that pulls the active brand's
/// installer descriptor. Only valid for managed brands; a connect-mode brand (no
/// `install`) yields a harmless no-op command rather than panicking -- the install
/// flow is never invoked for it. `force` (Repair) runs the same command; see
/// [`build_install_command`].
pub(crate) fn install_command_versioned(
    force: bool,
    target_version: Option<&str>,
) -> (String, Vec<String>) {
    let _ = force;
    let brand = brand_backend();
    install_command_for(brand.install.as_ref(), &brand.mode, target_version)
}

fn install_command_for(
    install: Option<&BrandInstall>,
    mode: &str,
    target_version: Option<&str>,
) -> (String, Vec<String>) {
    match install {
        Some(install) => build_install_command(install, &installer_args(install, target_version)),
        None => (
            "true".to_string(),
            vec![format!("connect-mode brand has no installer (mode={mode})")],
        ),
    }
}
