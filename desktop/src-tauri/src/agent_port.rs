//! The port a machine's agent serves on, read from the agent's own configuration (#739 B7).
//!
//! The brand's `portConfig` names the agent config key (`gact.port`), its env override
//! (`CLIO_PORT`) and the default. One server runs per machine, so only the user config root
//! counts, never a workspace layer: the agent's resolver module when a Python is at hand,
//! else `gact.port` in `<config root>/config.yaml` (roots per the agent's clio-paths.yaml),
//! else the env var, else the brand default. Brands without a port config keep the default.

use std::{
    path::{Path, PathBuf},
    process::{Command, Stdio},
    time::{Duration, Instant},
};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

use crate::brand_backend::{brand_backend, PortConfig};

/// The agent resolver is a tiny import; anything slower is treated as missing.
const RESOLVER_TIMEOUT: Duration = Duration::from_secs(3);

/// The agent address the desktop attaches to and offers as the default connection.
pub(crate) fn agent_endpoint() -> String {
    if let Some(url) = attach_url() {
        return url;
    }
    format!(
        "http://127.0.0.1:{}",
        configured_port(agent_python().as_deref())
    )
}

/// The agent address named by the brand's attach URL env, if set.
pub(crate) fn attach_url() -> Option<String> {
    std::env::var(&brand_backend().attach_url_env)
        .ok()
        .map(|url| url.trim().trim_end_matches('/').to_string())
        .filter(|url| !url.is_empty())
}

/// The interpreter of an agent runtime named by the bundled-runtime env var, if any.
fn agent_python() -> Option<PathBuf> {
    let runtime = std::env::var_os(crate::sidecar_setup::BUNDLED_RUNTIME_ENV)?;
    crate::execution_install::bundled_python(Path::new(&runtime)).ok()
}

/// Resolve the configured port, asking `python` (an interpreter with the agent installed)
/// first when one is given.
pub(crate) fn configured_port(python: Option<&Path>) -> u16 {
    let config = &brand_backend().port_config;
    let env = |name: &str| std::env::var(name).ok();
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from);
    python
        .and_then(|python| resolver_port(config, python))
        .unwrap_or_else(|| port_from_sources(config, home.as_deref(), env))
}

/// The configured port from the user config file, the env override, then the default.
fn port_from_sources(
    config: &PortConfig,
    home: Option<&Path>,
    env: impl Fn(&str) -> Option<String>,
) -> u16 {
    let from_file = config.key.as_deref().and_then(|key| {
        let product = config.product.as_deref()?;
        user_config_files(product, home?, &env)
            .into_iter()
            .find(|path| path.is_file())
            .and_then(|path| std::fs::read_to_string(path).ok())
            .and_then(|text| port_in_yaml(&text, key))
    });
    from_file
        .or_else(|| {
            config
                .env
                .as_deref()
                .and_then(&env)
                .and_then(|value| parse_port(&value))
        })
        .unwrap_or(config.default)
}

/// Run `python -m <resolver>` outside any workspace, so only the user layer applies.
fn resolver_port(config: &PortConfig, python: &Path) -> Option<u16> {
    let module = config.resolver.as_deref()?;
    let mut command = Command::new(python);
    command
        .args(["-I", "-B", "-m", module])
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let mut child = command.spawn().ok()?;
    let deadline = Instant::now() + RESOLVER_TIMEOUT;
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let mut output = String::new();
    std::io::Read::read_to_string(&mut child.stdout.take()?, &mut output).ok()?;
    parse_port(output.trim())
}

/// The agent's user config root directories, most authoritative first.
pub(crate) fn user_config_dirs(product: &str) -> Vec<PathBuf> {
    let Some(home) = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
    else {
        return Vec::new();
    };
    user_config_files(product, &home, &|name: &str| std::env::var(name).ok())
        .into_iter()
        .filter_map(|file| file.parent().map(Path::to_path_buf))
        .collect()
}

/// The agent's user `config.yaml`, then the legacy XDG location the agent still honours.
/// Mirrors `clio_agent.paths.resolve_root("config")`.
fn user_config_files(
    product: &str,
    home: &Path,
    env: &impl Fn(&str) -> Option<String>,
) -> Vec<PathBuf> {
    let absolute = |name: &str| {
        env(name)
            .map(|value| PathBuf::from(value.trim()))
            .filter(|path| path.is_absolute())
    };
    let prefix = product.to_ascii_uppercase().replace('-', "_");
    if let Some(dir) = absolute(&format!("{prefix}_CONFIG_DIR")) {
        return vec![dir.join("config.yaml")];
    }
    if let Some(dir) = absolute(&format!("{prefix}_HOME")) {
        return vec![dir.join("config").join("config.yaml")];
    }
    if let Some(dir) = absolute("CLIO_USER_DIR") {
        return vec![dir.join("config.yaml")];
    }
    let xdg = absolute("XDG_CONFIG_HOME").unwrap_or_else(|| home.join(".config"));
    let native = if cfg!(windows) {
        absolute("APPDATA")
            .unwrap_or_else(|| home.join("AppData/Roaming"))
            .join(product)
            .join("config")
    } else if cfg!(target_os = "macos") {
        home.join("Library/Application Support")
            .join(product)
            .join("config")
    } else {
        xdg.join(product)
    };
    let legacy = xdg.join(product);
    let mut files = vec![native.join("config.yaml")];
    if legacy != native && !native.exists() {
        files.push(legacy.join("config.yaml"));
    }
    files
}

/// A dotted key (`gact.port`) from a YAML document: nested block mappings or one flat key.
fn port_in_yaml(text: &str, key: &str) -> Option<u16> {
    let parts: Vec<&str> = key.split('.').collect();
    let lines: Vec<(usize, &str)> = text
        .lines()
        .map(|line| line.split(" #").next().unwrap_or(""))
        .filter(|line| !line.trim().is_empty() && !line.trim_start().starts_with('#'))
        .map(|line| (line.len() - line.trim_start().len(), line.trim()))
        .collect();
    if let Some(value) = lines
        .iter()
        .filter(|(indent, _)| *indent == 0)
        .find_map(|(_, line)| mapping_value(line, key))
    {
        return parse_port(value);
    }
    let mut parent_indent: Option<usize> = None;
    let mut child_indent: Option<usize> = None;
    let mut depth = 0;
    for (indent, line) in lines {
        if let Some(parent) = parent_indent {
            if indent <= parent {
                return None;
            }
            if *child_indent.get_or_insert(indent) != indent {
                continue;
            }
        } else if indent != 0 {
            continue;
        }
        let Some(value) = mapping_value(line, parts[depth]) else {
            continue;
        };
        if depth + 1 == parts.len() {
            return parse_port(value);
        }
        if !value.is_empty() {
            return None;
        }
        parent_indent = Some(indent);
        child_indent = None;
        depth += 1;
    }
    None
}

fn mapping_value<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    let rest = line.strip_prefix(key)?.trim_start();
    Some(rest.strip_prefix(':')?.trim())
}

fn parse_port(value: &str) -> Option<u16> {
    value
        .trim_matches(|ch| ch == '"' || ch == '\'')
        .parse::<u16>()
        .ok()
        .filter(|port| *port > 0)
}
