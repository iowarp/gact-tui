//! Takes CLIO's access entries off a person's folders when the desktop is removed (Windows).
//!
//! Programs in CLIO's containers and under its sandbox's accounts read a folder because its
//! access list names them. The agent writes each entry it makes outside its own folders in the
//! receipt of the sandbox's setup (`clio_agent/runtime/windows_entries.py`), with what has to be
//! taken off. `icacls` does it, so nothing of the agent's has to run any more.

use std::path::{Path, PathBuf};

use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct Receipt {
    #[serde(default)]
    entries: Vec<Entry>,
}

#[derive(Debug, Deserialize)]
struct Entry {
    path: String,
    #[serde(default)]
    trustees: Vec<String>,
    #[serde(default)]
    shielded: bool,
    /// Files below have entries of their own, as Python's packages do.
    #[serde(default)]
    below: bool,
}

/// Where the agent of this installation keeps its receipts.
fn receipts(data_dir: &Path) -> Vec<PathBuf> {
    ["clio-user", "clio-agent"]
        .iter()
        .map(|home| {
            data_dir
                .join(home)
                .join("config")
                .join("sandbox")
                .join("codex-windows-provisioned.json")
        })
        .collect()
}

/// The arguments of each `icacls` call that undoes what `receipt` lists.
fn calls(receipt: &str) -> Result<Vec<Vec<String>>, serde_json::Error> {
    let read: Receipt = serde_json::from_str(receipt)?;
    let mut found = Vec::new();
    for entry in read.entries {
        for trustee in entry.trustees {
            let mut call = vec![entry.path.clone(), "/remove:g".into(), trustee];
            if entry.below {
                call.extend(["/T".into(), "/C".into()]);
            }
            call.push("/Q".into());
            found.push(call);
        }
        if entry.shielded {
            found.push(vec![
                entry.path.clone(),
                "/inheritance:e".into(),
                "/Q".into(),
            ]);
        }
    }
    Ok(found)
}

/// Undo every entry the installation at `resource_dir` made; the number that could not be.
#[cfg(windows)]
pub fn release(resource_dir: &Path) -> usize {
    use std::os::windows::process::CommandExt;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let mut left = 0;
    for path in receipts(&resource_dir.join("data")) {
        let Ok(text) = std::fs::read_to_string(&path) else {
            continue;
        };
        let Ok(found) = calls(&text) else {
            eprintln!("CLIO's list of access entries cannot be read: {path:?}");
            left += 1;
            continue;
        };
        for arguments in found {
            if !Path::new(&arguments[0]).exists() {
                continue;
            }
            let done = std::process::Command::new("icacls.exe")
                .args(&arguments)
                .stdout(std::process::Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .status();
            if !done.is_ok_and(|status| status.success()) {
                left += 1;
            }
        }
    }
    left
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As `clio_agent/runtime/windows_entries.py` writes it.
    const RECEIPT: &str = r#"{
      "accounts": ["codexsandboxoffline"], "enforcement_verified": true,
      "entries": [
        {"path": "D:\\work", "trustees": ["*S-1-15-3-1024-1"], "shielded": false},
        {"path": "D:\\env", "trustees": ["*S-1-15-3-1024-2"], "shielded": false, "below": true},
        {"path": "D:\\work\\.clio-agent", "trustees": [], "shielded": true}
      ]}"#;

    #[test]
    fn each_entry_of_the_agents_receipt_is_undone() {
        assert_eq!(
            calls(RECEIPT).unwrap(),
            [
                vec!["D:\\work", "/remove:g", "*S-1-15-3-1024-1", "/Q"],
                vec!["D:\\env", "/remove:g", "*S-1-15-3-1024-2", "/T", "/C", "/Q"],
                vec!["D:\\work\\.clio-agent", "/inheritance:e", "/Q"],
            ]
        );
        assert!(calls(r#"{"accounts": []}"#).unwrap().is_empty());
        assert_eq!(receipts(Path::new("data")).len(), 2);
    }
}
