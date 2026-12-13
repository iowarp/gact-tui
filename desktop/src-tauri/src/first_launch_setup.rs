//! The first launch after a setup finishes the runtime preparation the setup used
//! to block on before its Finish page.
//!
//! The Windows setup now lays down the shell and opens CLIO at once. Behind the
//! window, the boot unpacks the runtime and then runs this step once per setup:
//! the one-time protected execution (with its administrator approval), the
//! startup essentials, and the support of the providers chosen in setup. A
//! runtime that can defer its optional packages hands them to the agent's
//! background worker. The person can type meanwhile; the composer queues the
//! first message until the agent answers.
//!
//! A marker records which setup was prepared, keyed on the runtime manifest,
//! the setup's `installed_at` and its provider choices. A new setup or update
//! writes a new `installed_at`, so it prepares again, as the setup step did on
//! every install. A failed step writes no marker, so Retry runs it again.

use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

const MARKER_FILE: &str = "setup-prepared.json";
const MARKER_FORMAT: u64 = 1;

/// The choices the setup recorded in `installer-options.json`.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct SetupChoices {
    pub provider_ids: String,
    pub installed_at: Option<String>,
}

impl SetupChoices {
    pub(crate) fn from_options(options: &crate::installer_options::InstallerOptions) -> Self {
        Self {
            provider_ids: options.provider_ids.clone().unwrap_or_default(),
            installed_at: options.installed_at.clone(),
        }
    }
}

fn marker_path(storage: &Path) -> PathBuf {
    storage.join(MARKER_FILE)
}

fn identity(runtime: &Path, choices: &SetupChoices) -> Result<String, &'static str> {
    let manifest = std::fs::read(runtime.join("runtime.json"))
        .map_err(|_| "setup_marker_runtime_manifest_unreadable")?;
    let context = serde_json::json!({
        "format": MARKER_FORMAT,
        "runtime_manifest": hex::encode(Sha256::digest(&manifest)),
        "installed_at": choices.installed_at,
        "provider_ids": choices.provider_ids,
    });
    Ok(hex::encode(Sha256::digest(context.to_string().as_bytes())))
}

/// Why this launch still has to prepare the setup's runtime, or `None` when this
/// setup was already prepared.
pub(crate) fn pending_reason(
    storage: &Path,
    runtime: &Path,
    choices: &SetupChoices,
) -> Option<&'static str> {
    let current = match identity(runtime, choices) {
        Ok(current) => current,
        Err(reason) => return Some(reason),
    };
    let Ok(bytes) = std::fs::read(marker_path(storage)) else {
        return Some("setup_not_prepared");
    };
    let Ok(recorded) = serde_json::from_slice::<serde_json::Value>(&bytes) else {
        return Some("setup_marker_unreadable");
    };
    if recorded["format"].as_u64() != Some(MARKER_FORMAT)
        || recorded["identity"].as_str() != Some(current.as_str())
    {
        return Some("setup_changed");
    }
    None
}

/// Record that this setup's runtime is prepared.
pub(crate) fn record(storage: &Path, runtime: &Path, choices: &SetupChoices) -> Result<(), String> {
    let identity =
        identity(runtime, choices).map_err(|reason| format!("record setup marker: {reason}"))?;
    let payload = serde_json::json!({ "format": MARKER_FORMAT, "identity": identity });
    let path = marker_path(storage);
    let temporary = path.with_extension("json.tmp");
    std::fs::write(&temporary, payload.to_string())
        .and_then(|()| std::fs::rename(&temporary, &path))
        .map_err(|error| format!("record setup marker {}: {error}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture() -> PathBuf {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let id = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let root =
            std::env::temp_dir().join(format!("clio-setup-marker-{}-{id}", std::process::id()));
        std::fs::create_dir_all(root.join("runtime")).unwrap();
        std::fs::write(root.join("runtime/runtime.json"), r#"{"schema":1}"#).unwrap();
        root
    }

    #[test]
    fn a_new_setup_or_runtime_prepares_again() {
        let root = fixture();
        let runtime = root.join("runtime");
        let first = SetupChoices {
            provider_ids: "copilot".into(),
            installed_at: Some("2026-12-11T10:00:00".into()),
        };
        assert_eq!(
            pending_reason(&root, &runtime, &first),
            Some("setup_not_prepared")
        );
        record(&root, &runtime, &first).unwrap();
        assert_eq!(pending_reason(&root, &runtime, &first), None);

        let update = SetupChoices {
            installed_at: Some("2026-12-12T09:00:00".into()),
            ..first.clone()
        };
        assert_eq!(
            pending_reason(&root, &runtime, &update),
            Some("setup_changed")
        );

        std::fs::write(runtime.join("runtime.json"), r#"{"schema":2}"#).unwrap();
        assert_eq!(
            pending_reason(&root, &runtime, &first),
            Some("setup_changed")
        );
        let _ = std::fs::remove_dir_all(root);
    }
}
