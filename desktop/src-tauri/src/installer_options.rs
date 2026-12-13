use crate::supervisor_boot_log::boot_log_line;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Once;
use tauri::Manager;

const INSTALLER_OPTIONS_FILE: &str = "installer-options.json";
/// The first schema that records individual `provider_ids`. Older files are
/// migrated up to it, and a missing file reads as it. Installers write newer
/// schemas (5 offered MAG and the extra ALCF servers; 6 dropped the removed
/// `web_search` and constant `clio_kit` fields), which parse directly: serde
/// ignores fields this struct no longer has.
const PROVIDER_IDS_SCHEMA: u8 = 4;

/// Choices recorded by the NSIS installer's Model providers page (see
/// `installer-hooks.nsh`) and read back once the desktop app first connects
/// to its managed backend (`finishInstallerInfrastructure` in the web layer).
///
/// `llama_cpp` is "requested" when the person ticked llama.cpp on that page.
/// The installer records a preference only (no llama.cpp binary ships with
/// it); the app's Services view then offers to finish preparing the runtime.
///
/// `provider_ids` is `None` when there is no recorded installer preference at
/// all — a missing/unreadable installer-options file, or a schema migrated
/// from a version that never recorded providers (v1, or pre-v4 with no
/// `provider_families`). It is `Some("")` for a file that recorded an
/// explicit empty provider list: this is current, live behavior for a
/// genuinely unattended `/S` install (the wizard never ran, so nothing was
/// asked), and can also still exist on disk from a pre-fix installer run
/// whose Leave validation once let an empty wizard selection through. The
/// web layer treats both `None` and `Some("")` as "no installer preference"
/// (leave provider visibility untouched), but logs a different reason for
/// each — see `resolveInstallerProviderSelection` in
/// `installer-infrastructure.ts`.
///
/// `installed_at` is the NSIS-stamped install timestamp. It is the
/// "installer-options revision" the web layer compares against localStorage
/// to apply provider visibility exactly once per real install
/// (`applyInstallerProviderVisibility` in `installer-infrastructure.ts`).
/// It is `None` for files written before this field existed.
#[derive(Clone, Debug, Deserialize, PartialEq, Eq, Serialize)]
pub struct InstallerOptions {
    pub schema: u8,
    #[serde(default = "not_requested")]
    pub llama_cpp: String,
    #[serde(default)]
    pub provider_ids: Option<String>,
    #[serde(default)]
    pub installed_at: Option<String>,
}

fn not_requested() -> String {
    "not_requested".into()
}

impl Default for InstallerOptions {
    fn default() -> Self {
        Self {
            schema: PROVIDER_IDS_SCHEMA,
            llama_cpp: not_requested(),
            provider_ids: None,
            installed_at: None,
        }
    }
}

fn options_path(root: &Path) -> PathBuf {
    root.join(INSTALLER_OPTIONS_FILE)
}

/// Recognize a v1 installer-options.json (`{"version":1,"web_search":bool,
/// "web_search_status":str}`, written by installers before any setup page
/// existed) and migrate it into the current shape. v1 predates the llama.cpp
/// and provider choices, so those take their defaults. Returns `None` for
/// anything that is not recognizably v1, so the caller falls through to a
/// direct schema migration or parse.
///
/// This is a pure data transform — no filesystem access — so it stays directly
/// unit-testable, and the migration itself is a named, tested function rather
/// than an implicit `unwrap_or_default` silently discarding a real prior choice.
fn migrate_v1(value: &Value) -> Option<InstallerOptions> {
    let is_v1 = value.get("version").and_then(Value::as_u64) == Some(1)
        && value.get("web_search").is_some_and(Value::is_boolean);
    if !is_v1 {
        return None;
    }
    // v1 predates per-provider visibility entirely — there is no recorded
    // preference to migrate, not a "codex,openai" default.
    Some(InstallerOptions::default())
}

fn expand_legacy_provider_families(families: &str) -> String {
    let mut providers = Vec::new();
    for family in families.split(',').map(str::trim) {
        let members: &[&str] = match family {
            "openai" => &["codex", "openai"],
            "anthropic" => &["anthropic", "claude_code"],
            "google" => &["gemini", "vertex_ai"],
            "argonne" => &[
                "argonne_sophia",
                "argonne_metis",
                "argonne_minerva",
                "argonne_tara",
            ],
            "local" => &["lm_studio", "ollama", "llama_cpp", "vllm"],
            "other" => &["azure_openai", "bedrock", "nvidia_nim", "openrouter"],
            _ => &[],
        };
        for provider in members {
            if !providers.contains(provider) {
                providers.push(*provider);
            }
        }
    }
    providers.join(",")
}

fn migrate_pre_v4(value: &Value) -> Option<InstallerOptions> {
    let schema = value.get("schema").and_then(Value::as_u64)?;
    if schema >= u64::from(PROVIDER_IDS_SCHEMA) {
        return None;
    }
    let llama_cpp = value
        .get("llama_cpp")
        .and_then(Value::as_str)
        .map_or_else(not_requested, str::to_string);
    let providers = value
        .get("provider_families")
        .and_then(Value::as_str)
        .map(expand_legacy_provider_families);
    Some(InstallerOptions {
        schema: PROVIDER_IDS_SCHEMA,
        llama_cpp,
        provider_ids: providers,
        // Pre-v4 schemas never recorded an install timestamp.
        installed_at: None,
    })
}

fn parse_options(contents: &str) -> Result<InstallerOptions, String> {
    let value: Value = serde_json::from_str(contents)
        .map_err(|error| format!("Installer choices are not valid: {error}"))?;
    if let Some(migrated) = migrate_v1(&value) {
        return Ok(migrated);
    }
    if let Some(migrated) = migrate_pre_v4(&value) {
        return Ok(migrated);
    }
    serde_json::from_value(value)
        .map_err(|error| format!("Installer choices are not valid: {error}"))
}

/// Fires the "installer options file absent" boot-log line at most once per
/// process. `read_installer_options` is invoked on every managed-backend
/// connect, and a missing file (the common case for anyone who never chose
/// to record a preference) would otherwise write a duplicate line to the
/// persisted boot log on every single one.
static ABSENT_LOGGED_ONCE: Once = Once::new();

fn log_absent_once() {
    ABSENT_LOGGED_ONCE.call_once(|| {
        boot_log_line(
            "installer options file absent — no installer provider preference recorded, \
             leaving provider visibility untouched",
        );
    });
}

/// Read the installer's recorded choices, degrading to "no installer
/// preference" (the typed [`InstallerOptions::default`], with
/// `provider_ids: None`) when the file is missing or cannot be read at all —
/// never a silent `codex,openai` guess. Both cases are logged to the desktop
/// boot log (the "absent" reason at most once per process — see
/// [`log_absent_once`]) so the reason is visible after the fact, per the
/// no-silent-fallback rule.
///
/// A file that IS readable but contains invalid JSON is a different, louder
/// failure (`corrupt_installer_options_surface_a_readable_error_instead_of_panicking`):
/// that still returns `Err`, since a corrupt file is evidence of a real
/// problem rather than "nobody set a preference."
pub(crate) fn read_options(root: &Path) -> Result<InstallerOptions, String> {
    let path = options_path(root);
    if !path.exists() {
        log_absent_once();
        return Ok(InstallerOptions::default());
    }
    match fs::read_to_string(&path) {
        Ok(contents) => parse_options(&contents),
        Err(error) => {
            boot_log_line(&format!(
                "installer options file unreadable ({error}) — no installer provider \
                 preference recorded, leaving provider visibility untouched"
            ));
            Ok(InstallerOptions::default())
        }
    }
}

fn app_data_root(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map_err(|error| format!("Could not locate desktop settings: {error}"))
}

/// Read the choices recorded by the desktop installer.
#[tauri::command]
pub fn read_installer_options(app: tauri::AppHandle) -> Result<InstallerOptions, String> {
    read_options(&app_data_root(&app)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static NEXT_TEST_ROOT: AtomicU64 = AtomicU64::new(0);

    fn write_options(root: &Path, options: &InstallerOptions) {
        fs::create_dir_all(root).unwrap();
        fs::write(options_path(root), serde_json::to_vec(options).unwrap()).unwrap();
    }

    #[test]
    fn schema6_llama_cpp_request_and_individual_provider_choices_are_preserved() {
        let options = parse_options(r#"{"schema":6,"llama_cpp":"requested","provider_ids":"llama_cpp,amsc_mag,argonne_minerva","installed_at":"r5-install"}"#).unwrap();
        assert_eq!(options.schema, 6);
        assert_eq!(options.llama_cpp, "requested");
        assert_eq!(
            options.provider_ids.as_deref(),
            Some("llama_cpp,amsc_mag,argonne_minerva")
        );
        assert_eq!(options.installed_at.as_deref(), Some("r5-install"));
    }

    #[test]
    fn schema5_files_with_the_removed_search_and_kit_fields_still_parse() {
        let options = parse_options(r#"{"schema":5,"web_search":"native_requested","llama_cpp":"not_requested","clio_kit":"bundled","provider_ids":"amsc_mag,argonne_minerva,argonne_tara","installed_at":"beta71-install"}"#).unwrap();
        assert_eq!(options.schema, 5);
        assert_eq!(options.llama_cpp, "not_requested");
        assert_eq!(
            options.provider_ids.as_deref(),
            Some("amsc_mag,argonne_minerva,argonne_tara")
        );
        assert_eq!(options.installed_at.as_deref(), Some("beta71-install"));
    }

    fn test_root() -> PathBuf {
        let suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let sequence = NEXT_TEST_ROOT.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!(
            "clio-installer-options-{}-{suffix}-{sequence}",
            std::process::id()
        ))
    }

    #[test]
    fn missing_installer_options_are_not_requested() {
        let root = test_root();
        let options = read_options(&root).unwrap();
        assert_eq!(options, InstallerOptions::default());
        // The typed absence, not a synthesized "codex,openai" guess — the web
        // layer must be able to tell "nobody chose" from "an explicit empty
        // choice" apart.
        assert_eq!(options.provider_ids, None);
        assert_eq!(options.installed_at, None);
    }

    #[test]
    fn unreadable_installer_options_degrade_to_absent_instead_of_erroring() {
        // A directory at the options path still reports `exists() == true`;
        // fs::read_to_string fails on it on every desktop OS, exercising the
        // "unreadable" branch (distinct from "missing" and from "readable but
        // corrupt JSON") without needing OS-specific permission APIs.
        let root = test_root();
        fs::create_dir_all(options_path(&root)).unwrap();

        let options = read_options(&root).unwrap();
        assert_eq!(options, InstallerOptions::default());
        assert_eq!(options.provider_ids, None);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn missing_installer_options_return_absent_on_every_call_even_after_the_log_fires_once() {
        // Boot-logging the "file absent" reason only once per process (to
        // avoid spamming the log on every connect) must never affect the
        // FUNCTIONAL result — every call still needs the typed absent
        // InstallerOptions, on this root and on a completely different one.
        let root_a = test_root();
        let root_b = test_root();
        assert_eq!(read_options(&root_a).unwrap(), InstallerOptions::default());
        assert_eq!(read_options(&root_a).unwrap(), InstallerOptions::default());
        assert_eq!(read_options(&root_b).unwrap(), InstallerOptions::default());
    }

    #[test]
    fn installer_options_roundtrip_with_every_known_provider() {
        let root = test_root();
        let all_provider_ids = "codex,claude_code,openai,anthropic,gemini,vertex_ai,lm_studio,\
             ollama,llama_cpp,vllm,argonne_sophia,argonne_metis,azure_openai,bedrock,\
             nvidia_nim,openrouter";
        let options = InstallerOptions {
            schema: 6,
            llama_cpp: "requested".into(),
            provider_ids: Some(all_provider_ids.into()),
            installed_at: Some("20260923215032".into()),
        };
        write_options(&root, &options);
        let read_back = read_options(&root).unwrap();
        assert_eq!(read_back, options);
        // Every selected id must survive the round trip verbatim — this is
        // the Rust half of the "claude/ALCF went missing" chain: nothing here
        // truncates the string, rejects the schema, or filters by an allowlist.
        assert_eq!(
            read_back.provider_ids.as_deref(),
            Some(all_provider_ids),
            "a provider id was dropped or reordered by the Rust read path"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn installed_at_revision_is_read_back_verbatim() {
        // installed_at is the "installer-options revision" the web layer
        // stamps into localStorage to apply visibility exactly once per
        // install (see installer-infrastructure.ts). The Rust side must not
        // normalize, truncate, or drop it.
        let root = test_root();
        let first_install = InstallerOptions {
            provider_ids: Some("claude_code".into()),
            installed_at: Some("20260101120000".into()),
            ..InstallerOptions::default()
        };
        write_options(&root, &first_install);
        assert_eq!(
            read_options(&root).unwrap().installed_at.as_deref(),
            Some("20260101120000")
        );

        let reinstall = InstallerOptions {
            installed_at: Some("20260923215032".into()),
            ..first_install
        };
        write_options(&root, &reinstall);
        assert_eq!(
            read_options(&root).unwrap().installed_at.as_deref(),
            Some("20260923215032"),
            "a reinstall must stamp a new, distinguishable revision"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn installer_options_v1_migrates_to_no_preference() {
        for v1 in [
            r#"{"version":1,"web_search":true,"web_search_status":"deployed"}"#,
            r#"{"version":1,"web_search":false,"web_search_status":"not_requested"}"#,
            r#"{"version":1,"web_search":true}"#,
        ] {
            assert_eq!(parse_options(v1).unwrap(), InstallerOptions::default());
        }
    }

    #[test]
    fn a_v2_shaped_value_is_not_mistaken_for_v1() {
        // v2's web_search is a string, not a bool — migrate_v1 must key off the
        // actual v1 shape (version:1 AND a boolean web_search), not just the
        // presence of a "version"-like field, or a genuine v2 file would be
        // silently reinterpreted and lose its llama_cpp request.
        let value: Value = serde_json::from_str(
            r#"{"schema":2,"web_search":"deployed","llama_cpp":"requested","clio_kit":"bundled"}"#,
        )
        .unwrap();
        assert!(migrate_v1(&value).is_none());
        assert_eq!(migrate_pre_v4(&value).unwrap().llama_cpp, "requested");
    }

    #[test]
    fn v3_provider_families_migrate_to_individual_provider_ids() {
        let value: Value = serde_json::from_str(
            r#"{"schema":3,"web_search":"not_requested","llama_cpp":"not_requested","clio_kit":"bundled","provider_families":"anthropic,argonne"}"#,
        )
        .unwrap();
        let migrated = migrate_pre_v4(&value).expect("recognized as pre-v4");
        assert_eq!(migrated.schema, 4);
        assert_eq!(
            migrated.provider_ids.as_deref(),
            Some("anthropic,claude_code,argonne_sophia,argonne_metis,argonne_minerva,argonne_tara")
        );
        assert_eq!(migrated.installed_at, None);
    }

    #[test]
    fn corrupt_installer_options_surface_a_readable_error_instead_of_panicking() {
        let root = test_root();
        fs::create_dir_all(&root).unwrap();
        fs::write(options_path(&root), b"{not json").unwrap();

        let error = read_options(&root).unwrap_err();
        assert!(error.contains("not valid"), "unexpected error: {error}");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn old_options_without_a_provider_choice_do_not_invent_openai() {
        let absent = parse_options(r#"{"schema":3,"web_search":"not_requested"}"#).unwrap();
        assert_eq!(absent.provider_ids, None);
        let empty =
            parse_options(r#"{"schema":3,"web_search":"not_requested","provider_families":""}"#)
                .unwrap();
        assert_eq!(empty.provider_ids.as_deref(), Some(""));
    }
}
