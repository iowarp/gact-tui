//! Operating-system credential storage for saved agent connections.
//!
//! Every command goes through the per-process [`SlotCache`], so each keychain item is
//! read from the OS at most once per launch and a denied read is never retried in a loop.

use crate::credential_cache::{CachedSlots, SlotCache};
use crate::credential_chunks::{self, SecretSlots};
use keyring::{Entry, Error};
use std::collections::BTreeSet;
use std::sync::Mutex;

const CREDENTIAL_SERVICE: &str = "ai.iowarp.gact.desktop.connection";
const PROVIDER_CREDENTIAL_SERVICE: &str = "ai.iowarp.gact.desktop.provider";
pub(crate) const SSH_KEY_CREDENTIAL_SERVICE: &str = "ai.iowarp.gact.desktop.ssh_key";
pub(crate) const VOICE_CREDENTIAL_SERVICE: &str = "ai.iowarp.gact.desktop.voice";
pub(crate) const SSH_KEYRING_REF_PREFIX: &str = "clio-keyring:";
const ACCOUNT_INDEX_SLOT: &str = "__clio_account_index__";

static INDEX_LOCK: Mutex<()> = Mutex::new(());

const DESKTOP_SERVICES: [&str; 4] = [
    CREDENTIAL_SERVICE,
    PROVIDER_CREDENTIAL_SERVICE,
    SSH_KEY_CREDENTIAL_SERVICE,
    VOICE_CREDENTIAL_SERVICE,
];

/// Return true if `value` is a CLIO OS-keyring reference for an SSH private key.
pub(crate) fn is_ssh_keyring_ref(value: &str) -> bool {
    value.starts_with(SSH_KEYRING_REF_PREFIX) && value.len() > SSH_KEYRING_REF_PREFIX.len()
}

/// Extract the keyring account name from a `"clio-keyring:<account>"` reference.
pub(crate) fn ssh_keyring_account(value: &str) -> Option<&str> {
    value
        .strip_prefix(SSH_KEYRING_REF_PREFIX)
        .filter(|account| !account.trim().is_empty())
}

fn record_indexed_account(service: &'static str, account: &str) {
    let Ok(_guard) = INDEX_LOCK.lock() else {
        return;
    };
    let slots = cached_slots_for_write(service, ACCOUNT_INDEX_SLOT);
    let mut accounts: BTreeSet<String> = credential_chunks::load(&slots, ACCOUNT_INDEX_SLOT)
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    if accounts.insert(account.to_string()) {
        if let Ok(encoded) = serde_json::to_string(&accounts) {
            let _ = credential_chunks::save(&slots, ACCOUNT_INDEX_SLOT, &encoded);
        }
    }
}

fn forget_indexed_account(service: &'static str, account: &str) {
    let Ok(_guard) = INDEX_LOCK.lock() else {
        return;
    };
    let slots = cached_slots_for_write(service, ACCOUNT_INDEX_SLOT);
    let mut accounts: BTreeSet<String> = credential_chunks::load(&slots, ACCOUNT_INDEX_SLOT)
        .ok()
        .flatten()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    if accounts.remove(account) {
        if accounts.is_empty() {
            let _ = credential_chunks::delete(&slots, ACCOUNT_INDEX_SLOT);
        } else if let Ok(encoded) = serde_json::to_string(&accounts) {
            let _ = credential_chunks::save(&slots, ACCOUNT_INDEX_SLOT, &encoded);
        }
    }
}

/// One OS keyring service, exposed as named slots so long secrets can be chunked.
struct KeyringSlots(&'static str);

impl SecretSlots for KeyringSlots {
    fn get(&self, account: &str) -> Result<Option<String>, String> {
        let entry = Entry::new(self.0, account).map_err(credential_error)?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(Error::NoEntry) => Ok(None),
            Err(error) => Err(read_error(error)),
        }
    }

    fn set(&self, account: &str, secret: &str) -> Result<(), String> {
        Entry::new(self.0, account)
            .map_err(credential_error)?
            .set_password(secret)
            .map_err(credential_error)
    }

    fn remove(&self, account: &str) -> Result<(), String> {
        match Entry::new(self.0, account)
            .map_err(credential_error)?
            .delete_credential()
        {
            Ok(()) | Err(Error::NoEntry) => Ok(()),
            Err(error) => Err(credential_error(error)),
        }
    }
}

fn credential_account(endpoint: &str) -> Result<&str, String> {
    let account = endpoint.trim();
    if account.is_empty() {
        return Err("A connection address is required for secure credential storage.".to_string());
    }
    Ok(account)
}

fn credential_error(error: Error) -> String {
    format!("Secure credential storage is unavailable: {error}")
}

#[cfg(target_os = "macos")]
const CREDENTIAL_STORE_NAME: &str = "the macOS keychain";
#[cfg(target_os = "windows")]
const CREDENTIAL_STORE_NAME: &str = "Windows Credential Manager";
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
const CREDENTIAL_STORE_NAME: &str = "the system keyring";

/// A failed or denied read is remembered for this launch, so say how to recover.
fn read_error(error: Error) -> String {
    format!(
        "Couldn't read the saved credential from {CREDENTIAL_STORE_NAME} ({error}). \
         It won't be requested again until you enter it again or restart."
    )
}

/// The cached view of one credential service; the only way commands reach the OS store.
fn cached_slots(service: &'static str) -> CachedSlots<'static, KeyringSlots> {
    CachedSlots::new(service, KeyringSlots(service), SlotCache::process())
}

/// An explicit user store or delete may ask the OS again after a remembered failure.
fn cached_slots_for_write(
    service: &'static str,
    account: &str,
) -> CachedSlots<'static, KeyringSlots> {
    SlotCache::process().forget_failures(service, account);
    cached_slots(service)
}

fn provider_credential_account(provider_id: &str, api_base: &str) -> Result<String, String> {
    let provider_id = provider_id.trim().to_ascii_lowercase();
    if provider_id.is_empty()
        || provider_id.len() > 128
        || !provider_id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "._-".contains(character))
    {
        return Err("A valid provider id is required for secure credential storage.".to_string());
    }
    let endpoint = api_base.trim().trim_end_matches('/');
    if endpoint.len() > 512
        || endpoint
            .chars()
            .any(|character| "\n\r\0".contains(character))
    {
        return Err("The provider endpoint is not valid.".to_string());
    }
    Ok(format!(
        "{provider_id}:{}",
        if endpoint.is_empty() {
            "default"
        } else {
            &endpoint
        }
    ))
}

fn ssh_credential_account(credential_id: &str) -> Result<&str, String> {
    let account = credential_id.trim();
    if account.is_empty()
        || account.len() > 512
        || account
            .chars()
            .any(|character| "\n\r\0".contains(character))
    {
        return Err("A valid SSH credential identity is required.".to_string());
    }
    Ok(account)
}

fn store(endpoint: &str, secret: &str) -> Result<(), String> {
    if secret.is_empty() {
        return Err("An empty access token cannot be stored.".to_string());
    }
    let account = credential_account(endpoint)?;
    credential_chunks::save(
        &cached_slots_for_write(CREDENTIAL_SERVICE, account),
        account,
        secret,
    )?;
    record_indexed_account(CREDENTIAL_SERVICE, account);
    Ok(())
}

fn read(endpoint: &str) -> Result<Option<String>, String> {
    credential_chunks::load(
        &cached_slots(CREDENTIAL_SERVICE),
        credential_account(endpoint)?,
    )
}

fn delete(endpoint: &str) -> Result<(), String> {
    let account = credential_account(endpoint)?;
    credential_chunks::delete(
        &cached_slots_for_write(CREDENTIAL_SERVICE, account),
        account,
    )?;
    forget_indexed_account(CREDENTIAL_SERVICE, account);
    Ok(())
}

/// Save one connection token in the current user's operating-system credential store.
#[tauri::command]
pub async fn credential_store(endpoint: String, secret: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || store(&endpoint, &secret))
        .await
        .map_err(|error| format!("Secure credential storage task failed: {error}"))?
}

/// Read one connection token from the current user's operating-system credential store.
#[tauri::command]
pub async fn credential_read(endpoint: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || read(&endpoint))
        .await
        .map_err(|error| format!("Secure credential storage task failed: {error}"))?
}

/// Delete one connection token from the current user's operating-system credential store.
#[tauri::command]
pub async fn credential_delete(endpoint: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || delete(&endpoint))
        .await
        .map_err(|error| format!("Secure credential storage task failed: {error}"))?
}

/// Save a provider key under its stable provider and endpoint identity.
#[tauri::command]
pub async fn provider_credential_store(
    provider_id: String,
    api_base: String,
    secret: String,
) -> Result<(), String> {
    if secret.is_empty() {
        return Err("An empty provider API key cannot be stored.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let account = provider_credential_account(&provider_id, &api_base)?;
        credential_chunks::save(
            &cached_slots_for_write(PROVIDER_CREDENTIAL_SERVICE, &account),
            &account,
            &secret,
        )?;
        record_indexed_account(PROVIDER_CREDENTIAL_SERVICE, &account);
        Ok(())
    })
    .await
    .map_err(|error| format!("Secure credential storage task failed: {error}"))?
}

/// Read a provider key without exposing it through any backend status API.
#[tauri::command]
pub async fn provider_credential_read(
    provider_id: String,
    api_base: String,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        credential_chunks::load(
            &cached_slots(PROVIDER_CREDENTIAL_SERVICE),
            &provider_credential_account(&provider_id, &api_base)?,
        )
    })
    .await
    .map_err(|error| format!("Secure credential storage task failed: {error}"))?
}

/// Remove a provider key so the provider goes back to needing one.
#[tauri::command]
pub async fn provider_credential_delete(
    provider_id: String,
    api_base: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let account = provider_credential_account(&provider_id, &api_base)?;
        credential_chunks::delete(
            &cached_slots_for_write(PROVIDER_CREDENTIAL_SERVICE, &account),
            &account,
        )?;
        forget_indexed_account(PROVIDER_CREDENTIAL_SERVICE, &account);
        Ok(())
    })
    .await
    .map_err(|error| format!("Secure credential storage task failed: {error}"))?
}

pub(crate) fn ssh_identity_store_sync(
    credential_id: &str,
    private_key: &str,
) -> Result<String, String> {
    if private_key.len() > 65_536
        || !private_key.contains("-----BEGIN")
        || !private_key.contains("PRIVATE KEY-----")
    {
        return Err("Paste a valid OpenSSH or PEM private key.".to_string());
    }
    let account = ssh_credential_account(credential_id)?;
    credential_chunks::save(
        &cached_slots_for_write(SSH_KEY_CREDENTIAL_SERVICE, account),
        account,
        private_key,
    )?;
    record_indexed_account(SSH_KEY_CREDENTIAL_SERVICE, account);
    Ok(format!("{SSH_KEYRING_REF_PREFIX}{account}"))
}

pub(crate) fn ssh_identity_read_ref(reference: &str) -> Result<Option<String>, String> {
    let account = ssh_keyring_account(reference)
        .ok_or_else(|| "Not a valid CLIO keyring SSH identity reference.".to_string())?;
    let account = ssh_credential_account(account)?;
    credential_chunks::load(&cached_slots(SSH_KEY_CREDENTIAL_SERVICE), account)
}

pub(crate) fn ssh_identity_delete_sync(credential_id: &str) -> Result<(), String> {
    let raw = ssh_keyring_account(credential_id).unwrap_or(credential_id);
    let account = ssh_credential_account(raw)?;
    credential_chunks::delete(
        &cached_slots_for_write(SSH_KEY_CREDENTIAL_SERVICE, account),
        account,
    )?;
    forget_indexed_account(SSH_KEY_CREDENTIAL_SERVICE, account);
    Ok(())
}

/// Save a pasted SSH private key in the operating-system credential store
/// (never as a permanent plaintext file on disk) and return an opaque keyring
/// reference (`clio-keyring:<id>`) that `ssh_transport` materializes into an
/// owner-only ephemeral key file only while an SSH session is open.
#[tauri::command]
pub async fn ssh_identity_store(
    credential_id: String,
    private_key: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        ssh_identity_store_sync(&credential_id, &private_key)
    })
    .await
    .map_err(|error| format!("SSH identity storage task failed: {error}"))?
}

/// Delete one pasted SSH private key from the operating-system credential store.
#[tauri::command]
pub async fn delete_remote_ssh_identity(credential_id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || ssh_identity_delete_sync(&credential_id))
        .await
        .map_err(|error| format!("SSH identity removal task failed: {error}"))?
}

/// Load a voice-provider secret from the dedicated OS keyring service.
pub(crate) fn voice_secret_load_sync(account: &str) -> Result<Option<String>, String> {
    credential_chunks::load(&cached_slots(VOICE_CREDENTIAL_SERVICE), account)
}

/// Save a voice-provider secret in the dedicated OS keyring service.
pub(crate) fn voice_secret_save_sync(account: &str, secret: &str) -> Result<(), String> {
    if secret.is_empty() {
        return Err("An empty API key cannot be stored.".to_string());
    }
    credential_chunks::save(
        &cached_slots_for_write(VOICE_CREDENTIAL_SERVICE, account),
        account,
        secret,
    )?;
    record_indexed_account(VOICE_CREDENTIAL_SERVICE, account);
    Ok(())
}

/// Delete a voice-provider secret from the dedicated OS keyring service.
pub(crate) fn voice_secret_delete_sync(account: &str) -> Result<(), String> {
    credential_chunks::delete(
        &cached_slots_for_write(VOICE_CREDENTIAL_SERVICE, account),
        account,
    )?;
    forget_indexed_account(VOICE_CREDENTIAL_SERVICE, account);
    Ok(())
}

/// Purge all credentials owned by CLIO Desktop (connections, providers, SSH
/// private keys) plus any extra OS keyring services passed in (such as an
/// uninstalled managed agent home's `ai.iowarp.clio.home-<hash>` namespace).
pub fn purge_all_desktop_credentials_sync(extra_services: &[String]) -> Result<usize, String> {
    let mut removed = 0usize;
    let mut errors = Vec::new();
    {
        let _guard = INDEX_LOCK.lock().ok();
        for service in DESKTOP_SERVICES {
            let index_slots = cached_slots_for_write(service, ACCOUNT_INDEX_SLOT);
            let accounts: BTreeSet<String> =
                credential_chunks::load(&index_slots, ACCOUNT_INDEX_SLOT)
                    .ok()
                    .flatten()
                    .and_then(|raw| serde_json::from_str(&raw).ok())
                    .unwrap_or_default();
            for account in accounts {
                match credential_chunks::delete(
                    &cached_slots_for_write(service, &account),
                    &account,
                ) {
                    Ok(()) => removed += 1,
                    Err(error) => errors.push(format!("{service}/{account}: {error}")),
                }
            }
            let _ = credential_chunks::delete(&index_slots, ACCOUNT_INDEX_SLOT);
        }
    }

    #[cfg(windows)]
    {
        match purge_windows_credentials(extra_services) {
            Ok(count) => removed += count,
            Err(error) => errors.push(error),
        }
    }
    #[cfg(not(windows))]
    let _ = extra_services;

    SlotCache::process().clear();
    if errors.is_empty() {
        Ok(removed)
    } else {
        Err(errors.join("; "))
    }
}

/// Remove every saved connection token, provider API key, and SSH private key
/// stored by CLIO Desktop in the operating-system credential store.
#[tauri::command]
pub async fn purge_all_desktop_credentials() -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(|| purge_all_desktop_credentials_sync(&[]))
        .await
        .map_err(|error| format!("Credential purge task failed: {error}"))?
}

#[cfg(windows)]
fn matches_service_target(target: &str, service: &str) -> bool {
    target == service
        || target.ends_with(&format!(".{service}"))
        || target.ends_with(&format!("@{service}"))
        || target.starts_with(&format!("{service}:"))
        || target.starts_with(&format!("{service}/"))
}

#[cfg(windows)]
fn purge_windows_credentials(extra_services: &[String]) -> Result<usize, String> {
    use std::ptr;
    use windows_sys::Win32::Foundation::ERROR_NOT_FOUND;
    use windows_sys::Win32::Security::Credentials::{
        CredDeleteW, CredEnumerateW, CredFree, CREDENTIALW, CRED_TYPE_GENERIC,
    };

    unsafe {
        let mut count: u32 = 0;
        let mut creds: *mut *mut CREDENTIALW = ptr::null_mut();
        if CredEnumerateW(ptr::null(), 0, &mut count, &mut creds) == 0 {
            let err = std::io::Error::last_os_error();
            if err.raw_os_error() == Some(ERROR_NOT_FOUND as i32) {
                return Ok(0);
            }
            return Err(format!(
                "Could not enumerate Windows Credential Manager entries: {err}"
            ));
        }

        let mut matching_targets: Vec<Vec<u16>> = Vec::new();
        let slice = std::slice::from_raw_parts(creds, count as usize);
        for &cred_ptr in slice {
            if cred_ptr.is_null() {
                continue;
            }
            let cred = &*cred_ptr;
            if cred.Type != CRED_TYPE_GENERIC || cred.TargetName.is_null() {
                continue;
            }
            let mut len = 0usize;
            while *cred.TargetName.add(len) != 0 {
                len += 1;
            }
            let wide = std::slice::from_raw_parts(cred.TargetName, len);
            let target = String::from_utf16_lossy(wide);
            let is_desktop = DESKTOP_SERVICES
                .iter()
                .any(|service| matches_service_target(&target, service))
                || target.contains(".ai.iowarp.gact.desktop.")
                || target.starts_with("ai.iowarp.gact.desktop.");
            let is_extra = extra_services
                .iter()
                .filter(|service| !service.trim().is_empty())
                .any(|service| matches_service_target(&target, service));
            if is_desktop || is_extra {
                let mut nul_wide = wide.to_vec();
                nul_wide.push(0);
                matching_targets.push(nul_wide);
            }
        }
        CredFree(creds.cast());

        let mut deleted = 0usize;
        for target_wide in matching_targets {
            if CredDeleteW(target_wide.as_ptr(), CRED_TYPE_GENERIC, 0) != 0 {
                deleted += 1;
            }
        }
        Ok(deleted)
    }
}

#[cfg(test)]
mod tests {
    use super::{
        credential_account, is_ssh_keyring_ref, provider_credential_account,
        ssh_credential_account, ssh_keyring_account,
    };

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_long_credential() {
        use super::KeyringSlots;
        use crate::credential_chunks;
        let slots = KeyringSlots("ai.iowarp.clio.beta71.credential-acceptance");
        let account = format!("owned-test-{:032x}", rand::random::<u128>());
        let result = std::panic::catch_unwind(|| {
            for secret in [
                "a".repeat(8000),
                "𝄞é".repeat(1600),
                "short-replacement".into(),
            ] {
                credential_chunks::save(&slots, &account, &secret).expect("OS keyring save");
                assert_eq!(
                    credential_chunks::load(&slots, &account).expect("OS keyring read"),
                    Some(secret)
                );
            }
        });
        credential_chunks::delete(&slots, &account)
            .expect("Remove only this owned test credential");
        assert!(credential_chunks::load(&slots, &account).unwrap().is_none());
        if let Err(error) = result {
            std::panic::resume_unwind(error);
        }
    }

    #[test]
    fn connection_address_is_the_stable_credential_account() {
        assert_eq!(
            credential_account("  http://10.0.0.102:8182  "),
            Ok("http://10.0.0.102:8182")
        );
    }

    #[test]
    fn empty_connection_address_is_rejected() {
        assert!(credential_account("  ").is_err());
    }

    #[test]
    fn provider_account_uses_provider_and_normalized_endpoint() {
        assert_eq!(
            provider_credential_account(" OpenRouter ", "HTTPS://OPENROUTER.AI/api/v1/"),
            Ok("openrouter:HTTPS://OPENROUTER.AI/api/v1".to_string())
        );
        assert_eq!(
            provider_credential_account("gemini", ""),
            Ok("gemini:default".to_string())
        );
    }

    #[test]
    fn ssh_credential_identity_rejects_control_characters() {
        assert_eq!(
            ssh_credential_account("manual:alice@example.org:22"),
            Ok("manual:alice@example.org:22")
        );
        assert!(ssh_credential_account("bad\nidentity").is_err());
    }

    #[test]
    fn ssh_keyring_ref_parses_account() {
        assert!(is_ssh_keyring_ref("clio-keyring:manual:alice@example.org:22"));
        assert!(!is_ssh_keyring_ref("clio-keyring:"));
        assert!(!is_ssh_keyring_ref("/home/alice/.ssh/id_ed25519"));
        assert_eq!(
            ssh_keyring_account("clio-keyring:manual:alice@example.org:22"),
            Some("manual:alice@example.org:22")
        );
    }
}
