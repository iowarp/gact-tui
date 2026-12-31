//! Rust-side HTTP bridge command for the frontend.
//!
//! Performs the request from native code (no CORS layer) so the
//! cross-origin WebView can reach the localhost sidecar without a
//! `fetch()` preflight.
//!
//! Bodies cross the bridge as they are, in both directions: Tauri carries a command's raw
//! payload and [`tauri::ipc::Response`] as the bytes of a request to its `ipc:` address
//! (`connect-src` in `tauri.conf.json`), so a file's bytes are never text on the way.

use serde::Deserialize;
use std::collections::HashMap;
use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::ipc::{InvokeBody, Request, Response};

use crate::gact_http_response::{framed, headers_from_response, ResponseHead};

/// Set once desktop quit begins tearing down the owned backend so hidden
/// WebView pollers (e.g. `/v1/health`) cannot open new sockets against a
/// draining server.
static SHUTTING_DOWN: AtomicBool = AtomicBool::new(false);

pub(crate) fn mark_shutting_down() {
    SHUTTING_DOWN.store(true, Ordering::Release);
}

pub(crate) fn is_shutting_down() -> bool {
    SHUTTING_DOWN.load(Ordering::Acquire)
}

/// Whole-request budget when the caller names none.
///
/// Mirrored by `GACT_HTTP_TIMEOUT_MS` in `web/src/lib/runtime-limits.ts`.
pub(crate) const DEFAULT_TIMEOUT_MS: u64 = 30_000;

/// What a caller names to wait as long as it takes (`NO_TIME_LIMIT` in
/// `packages/core/src/v3/transport.ts`).
const NO_TIME_LIMIT: u64 = 0;

/// Bounds on any other caller-supplied budget. The floor keeps a one-millisecond
/// value from turning every request into an instant timeout; the ceiling keeps a
/// mistyped budget from parking a thread for a day.
const MIN_TIMEOUT_MS: u64 = 1_000;
const MAX_TIMEOUT_MS: u64 = 1_800_000;

/// Largest response body this bridge will hold in memory.
///
/// The body is buffered whole, so an unbounded read lets one endpoint exhaust
/// the app's memory. The frontend
/// never asks this bridge for more than a preview or a workspace resource, so
/// the ceiling is generous; exceeding it is reported as its own error rather
/// than as a transport failure, because the request reached the server and the
/// answer is simply too large to carry.
pub(crate) const MAX_RESPONSE_BYTES: usize = 64 * 1024 * 1024;

/// Stable leading token of every error this command returns.
///
/// `web/src/lib/transport/tauri-transport.ts` maps these to typed transport
/// reasons, so an oversized response or an unusable request body is not
/// reported to the user as a dead connection. Changing one changes that map.
pub(crate) const ERROR_UNSUPPORTED_METHOD: &str = "gact_http_unsupported_method";
pub(crate) const ERROR_REQUEST_BODY_INVALID: &str = "gact_http_request_body_invalid";
pub(crate) const ERROR_RESPONSE_TOO_LARGE: &str = "gact_http_response_too_large";
pub(crate) const ERROR_RESPONSE_UNREADABLE: &str = "gact_http_response_unreadable";
pub(crate) const ERROR_TRANSPORT: &str = "gact_http_transport_error";

/// The header of an invocation that says what its raw payload is the body of: a
/// [`GactHttpRequest`] as JSON, percent-encoded, because a header holds ASCII.
const REQUEST_HEADER: &str = "x-gact-request";

#[derive(Deserialize)]
pub(crate) struct GactHttpRequest {
    pub(crate) method: String,
    pub(crate) url: String,
    #[serde(default)]
    pub(crate) headers: HashMap<String, String>,
    /// A text body. Bytes come as the invocation's raw payload instead.
    #[serde(default)]
    pub(crate) body: Option<String>,
    /// Whole-request budget in milliseconds. Absent means [`DEFAULT_TIMEOUT_MS`].
    #[serde(default)]
    pub(crate) timeout_ms: Option<u64>,
}

/// The arguments of an invocation without a raw payload.
#[derive(Deserialize)]
struct GactHttpArguments {
    req: GactHttpRequest,
}

/// The request an invocation asks for, and its body.
fn read_invocation(
    payload: &InvokeBody,
    header: Option<&[u8]>,
) -> Result<(GactHttpRequest, Option<Vec<u8>>), String> {
    let refused = |error: String| format!("{ERROR_REQUEST_BODY_INVALID}: {error}");
    match payload {
        InvokeBody::Json(arguments) => {
            let GactHttpArguments { mut req } =
                GactHttpArguments::deserialize(arguments).map_err(|error| refused(error.to_string()))?;
            let body = req.body.take().map(String::into_bytes);
            Ok((req, body))
        }
        InvokeBody::Raw(bytes) => {
            let header = header.ok_or_else(|| refused(format!("{REQUEST_HEADER} is missing")))?;
            let text = percent_encoding::percent_decode(header)
                .decode_utf8()
                .map_err(|error| refused(error.to_string()))?;
            let req = serde_json::from_str(&text).map_err(|error| refused(error.to_string()))?;
            Ok((req, Some(bytes.clone())))
        }
    }
}

/// Direct HTTP bridge for the frontend.
///
/// The WebView origin (`http://tauri.localhost`) is cross-origin to any
/// local sidecar (`http://127.0.0.1:17800`), and `clio-agent-gact`
/// doesn't emit `Access-Control-Allow-Origin`, so a vanilla browser
/// `fetch()` gets blocked at the CORS preflight. This command performs
/// the HTTP from Rust (where there's no CORS layer).
///
/// Answers [`framed`]: the status and headers, then the body as it came.
///
/// Declared `async` so Tauri runs it off the main thread: a body may hold
/// megabytes and the socket blocks for the whole request, both of which freeze
/// the window from the main thread.
#[tauri::command(async)]
pub(crate) fn gact_http(request: Request<'_>) -> Result<Response, String> {
    let header = request.headers().get(REQUEST_HEADER);
    let (req, body) = read_invocation(request.body(), header.map(|value| value.as_bytes()))?;
    send(&req, body).map(Response::new)
}

fn send(req: &GactHttpRequest, body: Option<Vec<u8>>) -> Result<Vec<u8>, String> {
    if is_shutting_down() {
        return Err(format!("{ERROR_TRANSPORT}: desktop is shutting down"));
    }
    let method = req.method.to_uppercase();
    let mut builder = match method.as_str() {
        // No HEAD: nothing in the client issues one (see the note on
        // `TransportRequest` in `packages/core/src/v3/transport.ts`), and a
        // method with no caller is a shape this bridge would have to keep
        // answering for.
        "GET" => ureq::get(&req.url),
        "POST" => ureq::post(&req.url),
        "PUT" => ureq::put(&req.url),
        "PATCH" => ureq::request("PATCH", &req.url),
        "DELETE" => ureq::delete(&req.url),
        _ => return Err(format!("{ERROR_UNSUPPORTED_METHOD}: {method}")),
    };
    for (k, v) in &req.headers {
        builder = builder.set(k, v);
    }
    if let Some(budget) = request_budget(req.timeout_ms) {
        builder = builder.timeout(budget);
    }
    let result = match body {
        Some(bytes) => builder.send_bytes(&bytes),
        None => builder.call(),
    };
    let resp = match result {
        // An error response keeps its status and body, so the frontend's
        // HttpError lift sees the SPEC §14 envelope.
        Ok(resp) | Err(ureq::Error::Status(_, resp)) => resp,
        Err(e) => return Err(format!("{ERROR_TRANSPORT}: {e}")),
    };
    let head = ResponseHead::new(resp.status(), headers_from_response(&resp));
    framed(&head, resp.into_reader().take((MAX_RESPONSE_BYTES as u64) + 1))
}

/// The whole-request budget: the caller's, clamped into the range this bridge honours, or the
/// default. `NO_TIME_LIMIT` has none: a plugin's behavior may ask the person before the service
/// answers, and a person takes the time they take.
pub(crate) fn request_budget(requested: Option<u64>) -> Option<Duration> {
    match requested {
        Some(NO_TIME_LIMIT) => None,
        Some(ms) => Some(Duration::from_millis(ms.clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS))),
        None => Some(Duration::from_millis(DEFAULT_TIMEOUT_MS)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Both ways `web/src/lib/transport/tauri-transport.ts` calls the command.
    #[test]
    fn a_request_comes_as_arguments_or_beside_its_bytes() {
        let arguments = serde_json::json!({"req": {"method": "POST", "url": "u", "body": "{}"}});
        let (req, body) = read_invocation(&InvokeBody::Json(arguments), None).unwrap();
        assert_eq!((req.method.as_str(), body), ("POST", Some(b"{}".to_vec())));

        let header = "%7B%22method%22%3A%22PUT%22%2C%22url%22%3A%22%C3%A9%22%7D";
        let raw = InvokeBody::Raw(vec![0, 255]);
        let (req, body) = read_invocation(&raw, Some(header.as_bytes())).unwrap();
        assert_eq!((req.url.as_str(), body), ("é", Some(vec![0, 255])));
        let refused = read_invocation(&raw, None).err().unwrap();
        assert!(refused.starts_with(ERROR_REQUEST_BODY_INVALID));
    }
}
