use serde::Serialize;

/// One message pushed to the frontend channel. `kind` discriminates:
/// `open` (stream connected), `event` (a parsed SSE event where `data`
/// carries the JSON envelope the reducer expects and `id` carries the
/// SSE `id:` value when present, so the frontend can echo it as
/// `Last-Event-ID` on reconnect), `error` (transport failure so the
/// frontend should back off + reconnect), `closed` (stream ended cleanly
/// / was stopped).
#[derive(Clone, Serialize)]
pub struct SseMessage {
    pub(crate) kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

impl SseMessage {
    pub(crate) fn open() -> Self {
        Self {
            kind: "open".into(),
            data: None,
            id: None,
            message: None,
        }
    }

    pub(crate) fn event(data: String, id: Option<String>) -> Self {
        Self {
            kind: "event".into(),
            data: Some(data),
            id,
            message: None,
        }
    }

    pub(crate) fn error(msg: String) -> Self {
        Self {
            kind: "error".into(),
            data: None,
            id: None,
            message: Some(msg),
        }
    }

    pub(crate) fn closed() -> Self {
        Self {
            kind: "closed".into(),
            data: None,
            id: None,
            message: None,
        }
    }
}
