//! Public release tags and Python package versions use different beta spellings.

use std::sync::OnceLock;

static APP_VERSION: OnceLock<String> = OnceLock::new();

/// Record this desktop's app version once at setup, for code without an app handle.
pub(crate) fn remember_app_version(version: &str) {
    let _ = APP_VERSION.set(version.to_string());
}

/// This desktop's app version, once setup has recorded it.
pub(crate) fn app_version() -> Option<&'static str> {
    APP_VERSION.get().map(String::as_str)
}

/// Resolve a release tag to the exact version published in Python metadata.
pub(crate) fn python_package_version(target: &str) -> Result<String, String> {
    let target = target.trim().trim_start_matches('v');
    let numeric = |value: &str| !value.is_empty() && value.bytes().all(|c| c.is_ascii_digit());
    if let Some((release, beta)) = target.split_once("-beta.") {
        if release.split('.').count() != 3 || !release.split('.').all(numeric) {
            return Err("The requested CLIO version is invalid.".into());
        }
        let parts: Vec<_> = beta.split('.').collect();
        return match parts.as_slice() {
            [number] if numeric(number) => Ok(format!("{release}b{number}")),
            [number, post] if numeric(number) && numeric(post) => {
                Ok(format!("{release}b{number}.post{post}"))
            }
            _ => Err("The requested CLIO beta version is invalid.".into()),
        };
    }
    let normalized = target.replace('+', ".");
    if (3..=4).contains(&normalized.split('.').count()) && normalized.split('.').all(numeric) {
        return Ok(normalized);
    }
    Err("The requested CLIO version is invalid.".into())
}

/// The public release tag of a beta desktop build, from its app version.
///
/// Release builds spell `vX.Y.Z-beta.N` as `X.Y.Z-N` and `vX.Y.Z-beta.N.P` as
/// `X.Y.Z-N+P` (clio-agent's clio-bundles.yml). Stable and development versions
/// have no beta tag.
pub(crate) fn beta_release_tag(app_version: &str) -> Option<String> {
    let numeric = |value: &str| !value.is_empty() && value.bytes().all(|c| c.is_ascii_digit());
    let (core, build) = match app_version.trim().split_once('+') {
        Some((core, build)) => (core, Some(build)),
        None => (app_version.trim(), None),
    };
    let (release, beta) = core.split_once('-')?;
    if release.split('.').count() != 3 || !release.split('.').all(numeric) || !numeric(beta) {
        return None;
    }
    match build {
        None => Some(format!("v{release}-beta.{beta}")),
        Some(post) if numeric(post) => Some(format!("v{release}-beta.{beta}.{post}")),
        Some(_) => None,
    }
}
