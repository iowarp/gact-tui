use std::collections::HashMap;

use serde::Serialize;

/// One message pushed to the frontend channel. `kind` discriminates:
/// `open` (stream connected), `event` (a parsed SSE event where `data`
/// carries the JSON envelope the reducer expects and `id` carries the
/// SSE `id:` value when present, so the frontend can echo it as
/// `Last-Event-ID` on reconnect), `error` (transport failure so the
/// frontend should back off + reconnect; non-2xx HTTP handshakes may also
/// carry `status`, an allowlisted `retry-after` header, and a bounded JSON
/// error `body`), `closed` (stream ended cleanly / was stopped).
#[derive(Clone, Serialize)]
pub struct SseMessage {
    pub(crate) kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) status: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) headers: Option<HashMap<String, String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) body: Option<String>,
}

impl SseMessage {
    pub(crate) fn open() -> Self {
        Self {
            kind: "open".into(),
            data: None,
            id: None,
            message: None,
            status: None,
            headers: None,
            body: None,
        }
    }

    pub(crate) fn event(data: String, id: Option<String>) -> Self {
        Self {
            kind: "event".into(),
            data: Some(data),
            id,
            message: None,
            status: None,
            headers: None,
            body: None,
        }
    }

    pub(crate) fn error(msg: String) -> Self {
        Self {
            kind: "error".into(),
            data: None,
            id: None,
            message: Some(msg),
            status: None,
            headers: None,
            body: None,
        }
    }

    pub(crate) fn status_error(
        status: u16,
        retry_after: Option<String>,
        body: Option<String>,
    ) -> Self {
        let headers = retry_after.map(|value| HashMap::from([("retry-after".into(), value)]));
        Self {
            kind: "error".into(),
            data: None,
            id: None,
            message: Some(format!("sse status {status}")),
            status: Some(status),
            headers,
            body,
        }
    }

    pub(crate) fn closed() -> Self {
        Self {
            kind: "closed".into(),
            data: None,
            id: None,
            message: None,
            status: None,
            headers: None,
            body: None,
        }
    }
}
