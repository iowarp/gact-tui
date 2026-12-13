//! Serializable response shape for the [`crate::gact_http`] bridge.
//!
//! Flattens a `ureq::Response` into status/headers/body the WebView can
//! reconstruct into a `Response`, plus the canonical status-text map.

use serde::Serialize;
use std::collections::HashMap;

#[derive(Debug, Serialize)]
pub(crate) struct GactHttpResponse {
    pub(crate) status: u16,
    pub(crate) status_text: String,
    pub(crate) headers: HashMap<String, String>,
    pub(crate) body: String,
    pub(crate) body_encoding: String,
}

pub(crate) fn response_from_parts(
    status: u16,
    headers: HashMap<String, String>,
    body: String,
    body_encoding: &str,
) -> GactHttpResponse {
    GactHttpResponse {
        status,
        status_text: status_text_for(status),
        headers,
        body,
        body_encoding: body_encoding.into(),
    }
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
