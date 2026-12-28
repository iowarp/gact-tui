//! ElevenLabs Scribe v2 Realtime API key storage and single-use token exchange.
//!
//! The API key lives exclusively in the OS credential store under
//! `ai.iowarp.gact.desktop.voice`. It is never returned to the webview, logged,
//! or included in error details.

use crate::credentials::{
    voice_secret_delete_sync, voice_secret_load_sync, voice_secret_save_sync,
};
use crate::voice::types::{
    ElevenlabsSaveKeyErrorCode, ElevenlabsTokenErrorCode, VoiceElevenlabsSaveKeyResponse,
    VoiceElevenlabsTokenResponse,
};
use serde::Deserialize;
use std::time::Duration;

const ELEVENLABS_KEY_ACCOUNT: &str = "elevenlabs_api_key";
const ELEVENLABS_TOKEN_URL: &str = "https://api.elevenlabs.io/v1/single-use-token/realtime_scribe";

#[derive(Deserialize)]
struct SingleUseTokenPayload {
    token: String,
}

#[derive(Debug, PartialEq, Eq)]
pub enum TokenExchangeError {
    KeyRejected,
    QuotaExceeded,
    Unreachable(String),
}

pub fn has_api_key() -> Result<bool, String> {
    Ok(voice_secret_load_sync(ELEVENLABS_KEY_ACCOUNT)?
        .map(|v| !v.trim().is_empty())
        .unwrap_or(false))
}

pub fn remove_api_key() -> Result<(), String> {
    voice_secret_delete_sync(ELEVENLABS_KEY_ACCOUNT)
}

/// Validate `api_key` against ElevenLabs by requesting a single-use token
/// before saving it to the OS credential store.
///
/// A stored key is only replaced after ElevenLabs returns a valid, nonempty
/// session token. Quota exhaustion, throttling, and rejection never overwrite
/// an existing key.
pub fn save_api_key(api_key: &str) -> Result<VoiceElevenlabsSaveKeyResponse, String> {
    save_api_key_at(ELEVENLABS_TOKEN_URL, api_key, |key| {
        voice_secret_save_sync(ELEVENLABS_KEY_ACCOUNT, key)
    })
}

pub fn save_api_key_at<F>(
    endpoint_url: &str,
    api_key: &str,
    mut persist: F,
) -> Result<VoiceElevenlabsSaveKeyResponse, String>
where
    F: FnMut(&str) -> Result<(), String>,
{
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        return Ok(VoiceElevenlabsSaveKeyResponse::err(
            ElevenlabsSaveKeyErrorCode::KeyRejected,
            Some("Enter an ElevenLabs API key.".to_string()),
        ));
    }

    match exchange_single_use_token(endpoint_url, trimmed) {
        Ok(token) if !token.trim().is_empty() => {
            persist(trimmed)?;
            Ok(VoiceElevenlabsSaveKeyResponse::ok())
        }
        Ok(_) => Ok(VoiceElevenlabsSaveKeyResponse::err(
            ElevenlabsSaveKeyErrorCode::Unreachable,
            Some("ElevenLabs returned an empty session token.".to_string()),
        )),
        Err(TokenExchangeError::KeyRejected) => Ok(VoiceElevenlabsSaveKeyResponse::err(
            ElevenlabsSaveKeyErrorCode::KeyRejected,
            None,
        )),
        Err(TokenExchangeError::QuotaExceeded) => Ok(VoiceElevenlabsSaveKeyResponse::err(
            ElevenlabsSaveKeyErrorCode::QuotaExceeded,
            None,
        )),
        Err(TokenExchangeError::Unreachable(message)) => Ok(VoiceElevenlabsSaveKeyResponse::err(
            ElevenlabsSaveKeyErrorCode::Unreachable,
            Some(message),
        )),
    }
}

/// Request a short-lived single-use realtime token using the stored API key.
pub fn request_single_use_token() -> Result<VoiceElevenlabsTokenResponse, String> {
    let Some(secret) = voice_secret_load_sync(ELEVENLABS_KEY_ACCOUNT)? else {
        return Ok(VoiceElevenlabsTokenResponse::err(
            ElevenlabsTokenErrorCode::NoKey,
            None,
        ));
    };
    let trimmed = secret.trim();
    if trimmed.is_empty() {
        return Ok(VoiceElevenlabsTokenResponse::err(
            ElevenlabsTokenErrorCode::NoKey,
            None,
        ));
    }

    match exchange_single_use_token(ELEVENLABS_TOKEN_URL, trimmed) {
        Ok(token) => Ok(VoiceElevenlabsTokenResponse::ok(token)),
        Err(TokenExchangeError::KeyRejected) => Ok(VoiceElevenlabsTokenResponse::err(
            ElevenlabsTokenErrorCode::KeyRejected,
            None,
        )),
        Err(TokenExchangeError::QuotaExceeded) => Ok(VoiceElevenlabsTokenResponse::err(
            ElevenlabsTokenErrorCode::QuotaExceeded,
            None,
        )),
        Err(TokenExchangeError::Unreachable(message)) => Ok(VoiceElevenlabsTokenResponse::err(
            ElevenlabsTokenErrorCode::Unreachable,
            Some(message),
        )),
    }
}

/// Extract ElevenLabs' structured provider error code (`detail.status`,
/// `error.code`, or top-level `status`/`code`) from an HTTP error body.
fn extract_provider_error_code(body: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    let candidates = [
        value.pointer("/detail/status").and_then(|v| v.as_str()),
        value.pointer("/detail/code").and_then(|v| v.as_str()),
        value.pointer("/error/code").and_then(|v| v.as_str()),
        value.pointer("/error/status").and_then(|v| v.as_str()),
        value.get("status").and_then(|v| v.as_str()),
        value.get("code").and_then(|v| v.as_str()),
    ];
    let code = candidates
        .into_iter()
        .flatten()
        .map(|s| s.trim().to_ascii_lowercase())
        .find(|s| !s.is_empty());
    code
}

fn is_quota_provider_code(code: &str) -> bool {
    matches!(
        code,
        "quota_exceeded"
            | "character_limit_exceeded"
            | "credits_exceeded"
            | "insufficient_credits"
            | "usage_limit_exceeded"
    )
}

fn is_auth_rejection_provider_code(code: &str) -> bool {
    matches!(
        code,
        "invalid_api_key"
            | "api_key_invalid"
            | "unauthorized"
            | "missing_permissions"
            | "invalid_authorization_header"
            | "needs_authorization"
            | "invalid_uid"
    )
}

fn classify_http_error(http_status: u16, body: &str) -> TokenExchangeError {
    let provider_code = extract_provider_error_code(body);
    if let Some(ref code) = provider_code {
        if is_quota_provider_code(code) {
            return TokenExchangeError::QuotaExceeded;
        }
        if is_auth_rejection_provider_code(code) {
            return TokenExchangeError::KeyRejected;
        }
    }

    match http_status {
        402 => TokenExchangeError::QuotaExceeded,
        401 | 403 => TokenExchangeError::KeyRejected,
        429 => TokenExchangeError::Unreachable(
            "ElevenLabs rate-limited the request. Try again in a moment.".to_string(),
        ),
        code => TokenExchangeError::Unreachable(format!("ElevenLabs returned HTTP {code}.")),
    }
}

/// Exchange an ElevenLabs API key for a single-use Scribe realtime token.
///
/// The endpoint URL is parameterized so unit/contract tests can target a local
/// mock HTTP server without touching the network or user credentials.
pub fn exchange_single_use_token(
    endpoint_url: &str,
    api_key: &str,
) -> Result<String, TokenExchangeError> {
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout(Duration::from_secs(15))
        .build();

    let response = agent.post(endpoint_url).set("xi-api-key", api_key).call();

    match response {
        Ok(resp) => {
            let parsed: SingleUseTokenPayload =
                serde_json::from_reader(resp.into_reader()).map_err(|_| {
                    TokenExchangeError::Unreachable(
                        "Unexpected response from ElevenLabs token service.".to_string(),
                    )
                })?;
            if parsed.token.trim().is_empty() {
                return Err(TokenExchangeError::Unreachable(
                    "ElevenLabs returned an empty session token.".to_string(),
                ));
            }
            Ok(parsed.token)
        }
        Err(ureq::Error::Status(code, resp)) => {
            let body = resp.into_string().unwrap_or_default();
            Err(classify_http_error(code, &body))
        }
        Err(ureq::Error::Transport(_)) => Err(TokenExchangeError::Unreachable(
            "Could not reach ElevenLabs.".to_string(),
        )),
    }
}
