//! The agent a Desktop must run when it was not built or installed as a release.
//!
//! A release Desktop runs its bundled runtime, or the agent its first-run installer
//! provisions. Two other Desktops must run an agent built from a checkout instead:
//!
//! - a debug build runs its own checkout's agent (`<checkout>/.venv`);
//! - an app installed by a source install (`install.sh --source --desktop-package`)
//!   runs the agent that install put in `$PREFIX/clio-agent`, which it names in
//!   `<agent config root>/desktop-agent.json`: `{"schema": 1, "agent": "<dir>"}`.
//!
//! Neither may fall back to the release installer: that would download the published
//! agent in place of the checkout. When the agent cannot be found the Desktop stops
//! with the typed reason [`SOURCE_AGENT_UNAVAILABLE`].

use std::path::{Path, PathBuf};

use serde::Deserialize;

/// Typed reason a Desktop refuses to start or install an agent other than its own.
pub(crate) const SOURCE_AGENT_UNAVAILABLE: &str = "source_agent_unavailable";

/// The marker a source install writes in the agent's config root.
pub(crate) const MARKER_FILE: &str = "desktop-agent.json";

/// The launcher's explicit backend override (sidecar-launcher/resolve.go `envOverride`).
pub(crate) const AGENT_BIN_ENV: &str = "CLIO_AGENT_GACT_BIN";

/// Launcher variables that already name the backend explicitly.
const EXPLICIT_BACKEND_ENVS: [&str; 2] = [AGENT_BIN_ENV, "CLIO_DEV_REPO"];

/// Where the selected agent comes from.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum SourceAgent {
    /// A release: the bundled runtime or the launcher's own search applies.
    Release,
    /// The operator named the backend; the launcher honours it as is.
    Explicit,
    /// Run this agent executable (handed to the launcher as [`AGENT_BIN_ENV`]).
    Agent { bin: PathBuf, origin: &'static str },
}

#[derive(Deserialize)]
struct Marker {
    schema: u8,
    agent: PathBuf,
}

/// A debug build is built from a checkout, so it must run that checkout's agent.
pub(crate) fn is_source_build() -> bool {
    cfg!(debug_assertions)
}

fn explicit_backend_configured() -> bool {
    EXPLICIT_BACKEND_ENVS
        .iter()
        .any(|name| std::env::var_os(name).is_some_and(|value| !value.is_empty()))
}

/// The GACT server executable inside an agent environment directory.
fn gact_bin(agent_dir: &Path) -> PathBuf {
    if cfg!(windows) {
        agent_dir.join(".venv/Scripts/clio-agent-gact.exe")
    } else {
        agent_dir.join(".venv/bin/clio-agent-gact")
    }
}

/// The nearest ancestor of `start` that is an agent checkout with its environment.
fn checkout_agent(start: &Path) -> Option<PathBuf> {
    start
        .ancestors()
        .filter(|dir| dir.join("pyproject.toml").is_file())
        .map(gact_bin)
        .find(|bin| bin.is_file())
}

/// The marker in the first agent config root that has one.
fn marker_path() -> Option<PathBuf> {
    let product = crate::brand_backend::brand_backend()
        .port_config
        .product
        .clone()?;
    crate::agent_port::user_config_dirs(&product)
        .into_iter()
        .map(|dir| dir.join(MARKER_FILE))
        .find(|path| path.is_file())
}

fn marker_agent(marker: &Path) -> Result<PathBuf, String> {
    let unavailable = |why: String| format!("{SOURCE_AGENT_UNAVAILABLE}: {marker:?} {why}");
    let text =
        std::fs::read(marker).map_err(|error| unavailable(format!("unreadable: {error}")))?;
    let parsed: Marker = serde_json::from_slice(&text)
        .map_err(|error| unavailable(format!("is not a valid marker: {error}")))?;
    if parsed.schema != 1 {
        return Err(unavailable(format!(
            "has unsupported schema {}",
            parsed.schema
        )));
    }
    let bin = gact_bin(&parsed.agent);
    if bin.is_file() {
        Ok(bin)
    } else {
        Err(unavailable(format!(
            "names {:?}, which has no agent server at {bin:?}; run the source install again",
            parsed.agent
        )))
    }
}

/// Select the agent for a managed boot. `has_bundled_runtime` reports a runtime
/// packaged with this app (a debug build may carry one built from its checkout).
pub(crate) fn select(has_bundled_runtime: bool) -> Result<SourceAgent, String> {
    if explicit_backend_configured() {
        return Ok(SourceAgent::Explicit);
    }
    if is_source_build() {
        if has_bundled_runtime {
            return Ok(SourceAgent::Release);
        }
        let checkout = Path::new(env!("CARGO_MANIFEST_DIR"));
        return checkout_agent(checkout)
            .map(|bin| SourceAgent::Agent {
                bin,
                origin: "this build's checkout",
            })
            .ok_or_else(|| source_build_refusal(checkout));
    }
    match marker_path() {
        Some(marker) => marker_agent(&marker).map(|bin| SourceAgent::Agent {
            bin,
            origin: "the source install",
        }),
        None => Ok(SourceAgent::Release),
    }
}

fn source_build_refusal(checkout: &Path) -> String {
    format!(
        "{SOURCE_AGENT_UNAVAILABLE}: this source build found no agent environment \
         (.venv/bin/clio-agent-gact) above {checkout:?} and has no bundled runtime, so it \
         will not install a published agent in place of its checkout. Create the \
         checkout's environment, set {AGENT_BIN_ENV}, or attach to a running service."
    )
}

/// A debug build, or an app a source install set up: either runs a checkout's agent,
/// so neither may be replaced by a published release.
pub(crate) fn runs_source_agent() -> bool {
    is_source_build() || marker_path().is_some()
}

/// Why this Desktop must not run the release installer (install, repair or update).
pub(crate) fn install_refusal() -> Option<String> {
    let source_install = !is_source_build() && marker_path().is_some();
    runs_source_agent().then(|| {
        format!(
            "{SOURCE_AGENT_UNAVAILABLE}: this Desktop runs an agent built from a checkout; \
             it does not install, repair or update a published one. Update the checkout \
             and {}.",
            if source_install {
                "run its source install again"
            } else {
                "rebuild"
            }
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn temp_case(name: &str) -> PathBuf {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("gact-source-agent-{name}-{suffix}"));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn agent_env(dir: &Path) -> PathBuf {
        let bin = gact_bin(dir);
        fs::create_dir_all(bin.parent().unwrap()).unwrap();
        fs::write(&bin, "").unwrap();
        bin
    }

    #[test]
    fn a_build_inside_a_checkout_finds_its_agent() {
        let root = temp_case("checkout");
        fs::write(root.join("pyproject.toml"), "").unwrap();
        let bin = agent_env(&root);
        let nested = root.join("external/gact-tui/desktop/src-tauri");
        fs::create_dir_all(&nested).unwrap();
        assert_eq!(checkout_agent(&nested), Some(bin));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_checkout_without_its_environment_is_not_an_agent() {
        let root = temp_case("bare");
        fs::write(root.join("pyproject.toml"), "").unwrap();
        assert_eq!(checkout_agent(&root), None);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn the_marker_names_the_installed_agent() {
        let root = temp_case("marker");
        let agent = root.join("prefix/clio-agent");
        let bin = agent_env(&agent);
        let marker = root.join(MARKER_FILE);
        fs::write(
            &marker,
            serde_json::json!({"schema": 1, "agent": agent}).to_string(),
        )
        .unwrap();
        assert_eq!(marker_agent(&marker), Ok(bin.clone()));

        fs::remove_file(&bin).unwrap();
        let missing = marker_agent(&marker).unwrap_err();
        assert!(missing.starts_with(SOURCE_AGENT_UNAVAILABLE), "{missing}");

        fs::write(&marker, r#"{"schema": 2, "agent": "/x"}"#).unwrap();
        assert!(marker_agent(&marker).unwrap_err().contains("schema 2"));
        fs::remove_dir_all(&root).unwrap();
    }
}
