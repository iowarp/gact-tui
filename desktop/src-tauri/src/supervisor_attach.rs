use std::{path::Path, time::Duration};

use crate::clio_core_registry;
use crate::supervisor_attach_owner::listener_belongs_to_this_user;
use crate::supervisor_attach_token::{attach_credential, publishes, url_port, AttachCredential};
use crate::supervisor_types::{BackendHandle, BackendStatus};

/// Fast probe used during the attach-first check.
const ATTACH_PROBE_TIMEOUT: Duration = Duration::from_millis(500);
/// Bounded TCP connect timeout so an unused Windows loopback port fails in
/// ~200 ms instead of waiting 2.0 s for Windows's default TCP SYN retry.
const ATTACH_CONNECT_TIMEOUT: Duration = Duration::from_millis(200);

/// One-shot probe of the brand's conventional attach port. When the service
/// answers there (it asks for its access key, see `is_the_service`), returns a handle for it: `Ready` with
/// the bearer token the server enforces, read from the owner-only credential
/// record it publishes (`supervisor_attach_token`), or the typed
/// `AuthUnavailable` status when this desktop cannot confirm the server is its
/// user's own (clio-agent#1478). Any other outcome returns None and the caller
/// falls back to spawning a fresh sidecar (managed mode) or surfacing the
/// connect-mode error.
///
/// The attach URL is the brand's URL override, else the agent's configured port
/// (`agent_port`): the user's agent config, its env override, then the brand default.
pub fn try_attach_existing() -> Option<BackendHandle> {
    let url = crate::agent_port::agent_endpoint();
    let endpoint = format!("{url}/v1/capabilities");
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(ATTACH_CONNECT_TIMEOUT)
        .timeout(ATTACH_PROBE_TIMEOUT)
        .build();
    // Asked without a key: whose server this is, is settled only below.
    let resp = match agent.get(&endpoint).call() {
        Ok(resp) | Err(ureq::Error::Status(_, resp)) => resp,
        Err(ureq::Error::Transport(_)) => return None,
    };
    let status = resp.status();
    if !is_the_service(status, &resp.into_string().ok()?) {
        return None;
    }
    let state_dir = clio_core_registry::runtime_state_dir();
    let protected = clio_core_registry::protected_state_dir()
        .filter(|dir| url_port(&url).is_some_and(|port| publishes(dir, port)));
    Some(attached_handle(
        url,
        protected.as_deref().or(state_dir.as_deref()),
        listener_belongs_to_this_user,
    ))
}

/// Whether an answer to a keyless `GET /v1/capabilities` is the service's: it
/// refuses a caller without its access key by a typed error, and one that asks
/// for no key names its contract. The app reads the rest and gates on it.
fn is_the_service(status: u16, body: &str) -> bool {
    let Ok(answer) = serde_json::from_str::<serde_json::Value>(body) else {
        return false;
    };
    match status {
        200 => answer["contract_version"].is_string(),
        401 => answer["error"]["error"] == "authentication_required",
        _ => false,
    }
}

/// Whether `url` names this computer's loopback interface.
fn is_loopback_url(url: &str) -> bool {
    let authority = url.split("://").nth(1).unwrap_or(url);
    let authority = authority.split('/').next().unwrap_or(authority);
    let host = authority
        .rsplit_once(':')
        .map_or(authority, |(host, _)| host)
        .trim_start_matches('[')
        .trim_end_matches(']');
    host == "localhost" || host == "::1" || host.starts_with("127.")
}

/// The handle for a server this desktop attached to but did not spawn.
///
/// Every account on the computer can listen on loopback, so the server must be
/// confirmed as this user's own before the desktop uses it: on loopback its
/// listening socket must belong to this user (`owner`, checked where the
/// platform allows), and it must have published an owner-only credential
/// record naming a running process. A server that fails either is not used;
/// its status is `AuthUnavailable` with the reason, and no token is handed out.
pub(crate) fn attached_handle(
    url: String,
    state_dir: Option<&Path>,
    owner: impl Fn(u16) -> Result<(), String>,
) -> BackendHandle {
    let credential = match url_port(&url) {
        Some(port) if is_loopback_url(&url) => {
            owner(port).and_then(|()| attach_credential(state_dir, port))
        }
        Some(port) => attach_credential(state_dir, port),
        None => Err(format!("its address {url} names no port")),
    };
    let (bearer_token, status) = match credential {
        Ok(AttachCredential::Token(token)) => (token, BackendStatus::Ready),
        Ok(AttachCredential::NoneRequired) => (String::new(), BackendStatus::Ready),
        Err(reason) => (
            String::new(),
            BackendStatus::AuthUnavailable(format!(
                "{reason}, so this desktop cannot confirm it is your own server"
            )),
        ),
    };
    BackendHandle {
        url,
        bearer_token,
        status,
        progress: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;

    fn state_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("clio-attach-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("gact-servers")).expect("create state dir");
        dir
    }

    fn owned(_port: u16) -> Result<(), String> {
        Ok(())
    }

    #[test]
    fn an_attached_server_is_used_with_the_token_it_enforces() {
        let dir = state_dir("token");
        let pid = std::process::id();
        fs::write(
            dir.join("gact-servers").join("17800.json"),
            format!(r#"{{"schema":1,"port":17800,"pid":{pid},"bearer_token":"launcher-token"}}"#),
        )
        .expect("write record");

        let handle = attached_handle("http://127.0.0.1:17800".into(), Some(&dir), owned);

        assert_eq!(handle.bearer_token, "launcher-token");
        assert!(matches!(handle.status, BackendStatus::Ready));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_record_less_server_is_not_used() {
        let dir = state_dir("record-less");

        let handle = attached_handle("http://127.0.0.1:17800".into(), Some(&dir), owned);

        assert!(handle.bearer_token.is_empty());
        match handle.status {
            BackendStatus::AuthUnavailable(reason) => {
                assert!(reason.contains("did not publish its access token"), "{reason}");
                assert!(reason.contains("cannot confirm it is your own"), "{reason}");
            }
            other => panic!("expected auth_unavailable, got {other:?}"),
        }
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn another_accounts_listener_gets_no_token_even_with_a_record() {
        let dir = state_dir("other-account");
        let pid = std::process::id();
        fs::write(
            dir.join("gact-servers").join("17800.json"),
            format!(r#"{{"schema":1,"port":17800,"pid":{pid},"bearer_token":"launcher-token"}}"#),
        )
        .expect("write record");

        let handle = attached_handle("http://127.0.0.1:17800".into(), Some(&dir), |port| {
            Err(format!("the server listening on port {port} belongs to another account"))
        });

        assert!(handle.bearer_token.is_empty());
        assert!(matches!(handle.status, BackendStatus::AuthUnavailable(_)));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_server_that_asks_for_its_access_key_is_the_service() {
        let refusal = r#"{"error":{"error":"authentication_required","message":"m"}}"#;
        assert!(is_the_service(401, refusal));
        assert!(is_the_service(200, r#"{"contract_version":"0.2"}"#));
        assert!(!is_the_service(401, r#"{"error":"login"}"#));
        assert!(!is_the_service(200, "<html></html>"));
    }

    #[test]
    fn loopback_urls_are_recognised() {
        assert!(is_loopback_url("http://127.0.0.1:17800"));
        assert!(is_loopback_url("http://localhost:17800/"));
        assert!(is_loopback_url("http://[::1]:17800"));
        assert!(!is_loopback_url("https://clio.lab.example:17800"));
    }
}
