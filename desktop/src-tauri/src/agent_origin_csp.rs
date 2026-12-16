//! Lets the WebView open WebSockets (the Code terminal, the SSH transport) to a
//! remote agent named by the brand's attach URL.
//!
//! The static CSP in `tauri.conf.json` admits loopback `ws:`/`wss:` only, which
//! covers a local agent and SSH-forwarded ones. A remote agent attached through
//! the attach URL env (`GACT_URL` for CLIO) is known only at launch, so its
//! `wss:` origin is appended to `connect-src` before the first window opens.
//! Only that one origin is added: no wildcard, and never plain `ws:` to a
//! non-loopback host, where the bearer token would cross the network in clear.

use tauri::Url;

const CONNECT_SRC: &str = "connect-src";

/// Why the attach URL's origin was not added, for the boot log.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum SocketOriginSkip {
    Unparseable,
    Loopback,
    InsecureRemote(String),
}

/// The `wss:` origin a WebSocket to `endpoint` needs, when the static CSP lacks it.
pub(crate) fn remote_socket_origin(endpoint: &str) -> Result<String, SocketOriginSkip> {
    let url = Url::parse(endpoint).map_err(|_| SocketOriginSkip::Unparseable)?;
    let host = url.host_str().ok_or(SocketOriginSkip::Unparseable)?;
    if matches!(host, "localhost" | "127.0.0.1" | "[::1]") {
        return Err(SocketOriginSkip::Loopback);
    }
    if url.scheme() != "https" {
        return Err(SocketOriginSkip::InsecureRemote(host.to_string()));
    }
    Ok(match url.port() {
        Some(port) => format!("wss://{host}:{port}"),
        None => format!("wss://{host}"),
    })
}

/// `policy` with `origin` appended to its `connect-src` directive.
pub(crate) fn with_connect_origin(policy: &str, origin: &str) -> String {
    let mut found = false;
    let mut directives: Vec<String> = policy
        .split(';')
        .map(str::trim)
        .filter(|directive| !directive.is_empty())
        .map(|directive| {
            let name = directive.split_whitespace().next().unwrap_or_default();
            if name != CONNECT_SRC {
                return directive.to_string();
            }
            found = true;
            if directive.split_whitespace().any(|source| source == origin) {
                directive.to_string()
            } else {
                format!("{directive} {origin}")
            }
        })
        .collect();
    if !found {
        directives.push(format!("{CONNECT_SRC} 'self' {origin}"));
    }
    directives.join("; ")
}

/// Extend the app CSP for the agent at `endpoint`, reporting a skipped remote origin.
pub(crate) fn allow_agent_socket(config: &mut tauri::Config, endpoint: &str) {
    let origin = match remote_socket_origin(endpoint) {
        Ok(origin) => origin,
        Err(SocketOriginSkip::InsecureRemote(host)) => {
            eprintln!(
                "[csp] reason=agent_socket_insecure_remote host={host}: a remote agent needs an \
                 https:// attach URL for the WebView to open its WebSockets"
            );
            return;
        }
        Err(_) => return,
    };
    let security = &mut config.app.security;
    for csp in [security.csp.as_mut(), security.dev_csp.as_mut()]
        .into_iter()
        .flatten()
    {
        *csp = tauri::utils::config::Csp::Policy(with_connect_origin(&csp.to_string(), &origin));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const POLICY: &str =
        "default-src 'self'; connect-src 'self' ws://127.0.0.1:*; script-src 'self'";

    #[test]
    fn remote_https_agent_gets_only_its_wss_origin() {
        assert_eq!(
            remote_socket_origin("https://agent.example.org:8443/").as_deref(),
            Ok("wss://agent.example.org:8443")
        );
        assert_eq!(
            remote_socket_origin("https://agent.example.org").as_deref(),
            Ok("wss://agent.example.org")
        );
    }

    #[test]
    fn loopback_and_insecure_remote_agents_add_nothing() {
        assert_eq!(
            remote_socket_origin("http://127.0.0.1:17800"),
            Err(SocketOriginSkip::Loopback)
        );
        assert_eq!(
            remote_socket_origin("https://localhost:9"),
            Err(SocketOriginSkip::Loopback)
        );
        assert_eq!(
            remote_socket_origin("http://agent.example.org"),
            Err(SocketOriginSkip::InsecureRemote("agent.example.org".into()))
        );
        assert_eq!(
            remote_socket_origin("not a url"),
            Err(SocketOriginSkip::Unparseable)
        );
    }

    #[test]
    fn origin_is_appended_to_connect_src_once() {
        let once = with_connect_origin(POLICY, "wss://agent.example.org");
        assert_eq!(
            once,
            "default-src 'self'; connect-src 'self' ws://127.0.0.1:* wss://agent.example.org; \
             script-src 'self'"
        );
        assert_eq!(with_connect_origin(&once, "wss://agent.example.org"), once);
    }

    #[test]
    fn missing_connect_src_is_created() {
        assert_eq!(
            with_connect_origin("default-src 'self'", "wss://a.example"),
            "default-src 'self'; connect-src 'self' wss://a.example"
        );
    }

    #[test]
    fn app_config_csp_is_extended() {
        let mut config = crate::app_context().config().clone();
        allow_agent_socket(&mut config, "https://agent.example.org");
        let csp = config.app.security.csp.expect("app csp").to_string();
        assert!(csp.contains("wss://agent.example.org"), "{csp}");
        assert!(!csp.contains("wss://*"), "{csp}");
    }
}
