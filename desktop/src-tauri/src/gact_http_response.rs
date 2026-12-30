//! What the [`crate::gact_http`] bridge answers the WebView with.
//!
//! One buffer: four bytes with the length of the head (big endian), the head as
//! JSON, then the response's body as it came. The frontend reads the head and
//! takes the rest as bytes or decodes it, so nothing is copied into text for it.

use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;

use crate::gact_http::{ERROR_RESPONSE_TOO_LARGE, ERROR_RESPONSE_UNREADABLE, MAX_RESPONSE_BYTES};

#[derive(Debug, Serialize)]
pub(crate) struct ResponseHead {
    status: u16,
    status_text: String,
    headers: HashMap<String, String>,
}

impl ResponseHead {
    pub(crate) fn new(status: u16, headers: HashMap<String, String>) -> Self {
        Self {
            status,
            status_text: status_text_for(status),
            headers,
        }
    }
}

/// `head` and what `body` gives, as one buffer.
///
/// `body` is to end one byte past [`MAX_RESPONSE_BYTES`], so that a body that
/// sits exactly on it still succeeds and the first byte over it is refused.
pub(crate) fn framed(head: &ResponseHead, mut body: impl Read) -> Result<Vec<u8>, String> {
    let unreadable = |error: String| format!("{ERROR_RESPONSE_UNREADABLE}: {error}");
    let head = serde_json::to_vec(head).map_err(|error| unreadable(error.to_string()))?;
    let length = u32::try_from(head.len()).map_err(|error| unreadable(error.to_string()))?;
    let mut buffer = Vec::with_capacity(4 + head.len());
    buffer.extend_from_slice(&length.to_be_bytes());
    buffer.extend_from_slice(&head);
    let start = buffer.len();
    body.read_to_end(&mut buffer)
        .map_err(|error| unreadable(error.to_string()))?;
    if buffer.len() - start > MAX_RESPONSE_BYTES {
        return Err(format!(
            "{ERROR_RESPONSE_TOO_LARGE}: response exceeds the {MAX_RESPONSE_BYTES}-byte bridge limit"
        ));
    }
    Ok(buffer)
}

pub(crate) fn headers_from_response(resp: &ureq::Response) -> HashMap<String, String> {
    let mut headers = HashMap::new();
    for name in resp.headers_names() {
        if let Some(value) = resp.header(&name) {
            headers.insert(name, value.to_string());
        }
    }
    headers
}

fn status_text_for(code: u16) -> String {
    match code {
        200 => "OK".into(),
        201 => "Created".into(),
        204 => "No Content".into(),
        400 => "Bad Request".into(),
        401 => "Unauthorized".into(),
        403 => "Forbidden".into(),
        404 => "Not Found".into(),
        500 => "Internal Server Error".into(),
        // Unmapped codes still get a non-empty reason phrase so the web
        // `Response.statusText` is never blank (a blank reason renders as an
        // empty error label in the frontend).
        other => format!("HTTP {other}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What `readFrame` in `web/src/lib/transport/tauri-transport.ts` takes apart.
    #[test]
    fn a_body_follows_its_head_unchanged() {
        let headers = HashMap::from([("ETag".to_string(), "\"v1\"".to_string())]);
        let body = [0u8, 255, 10, 34];
        let buffer = framed(&ResponseHead::new(206, headers), &body[..]).unwrap();
        let end = 4 + u32::from_be_bytes(buffer[..4].try_into().unwrap()) as usize;
        let head: serde_json::Value = serde_json::from_slice(&buffer[4..end]).unwrap();
        assert_eq!(head["status"], 206);
        assert_eq!(head["headers"]["ETag"], "\"v1\"");
        assert_eq!(buffer[end..], body);
    }
}
