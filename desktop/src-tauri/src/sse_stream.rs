//! Blocking SSE read loop that powers the IPC bridge.
//!
//! Connects to a clio SSE endpoint, parses `data:` frames, and drives a
//! sink with each lifecycle message until the `stop` flag is set.

use std::collections::HashMap;
use std::io::{self, BufRead, BufReader, Read};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use crate::sse_message::SseMessage;
use crate::sse_parse::SseDataAccumulator;

/// Socket read timeout for the streaming body. clio's `server.heartbeat`
/// keeps events flowing every few seconds, so a read that blocks this long
/// means the stream is idle — we loop back to the stop check and keep
/// waiting rather than treating it as a fatal error. It also bounds
/// `gact_sse_close` teardown: the reader notices the stop flag within one
/// timeout window even if the server goes silent.
const READ_TIMEOUT: Duration = Duration::from_secs(15);

/// Maximum error response body read from a non-2xx SSE handshake.
/// Structured GACT/CLIO error envelopes are a few hundred bytes; capping here
/// prevents oversized proxy/HTML error pages from allocating or flooding IPC.
pub(crate) const MAX_ERROR_BODY_BYTES: usize = 16 * 1024;

/// Maximum `Retry-After` header length forwarded over IPC (covers both
/// integer delay-seconds and IMF-fixdate HTTP dates).
pub(crate) const MAX_RETRY_AFTER_BYTES: usize = 128;

/// True when an SSE-body read error is just the idle read timeout firing
/// (no data arrived within `READ_TIMEOUT`) rather than a real transport
/// failure. The socket read timeout surfaces as `WouldBlock` on Unix and
/// `TimedOut` on Windows.
fn is_read_timeout(e: &io::Error) -> bool {
    matches!(
        e.kind(),
        io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut
    )
}

pub(crate) fn sanitize_retry_after(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty()
        || trimmed.len() > MAX_RETRY_AFTER_BYTES
        || trimmed
            .bytes()
            .any(|b| !b.is_ascii() || b.is_ascii_control())
    {
        return None;
    }
    Some(trimmed.to_string())
}

/// Read a bounded JSON-object error body from a non-2xx SSE response.
/// Drops oversized, unreadable, non-UTF-8, and non-JSON-object bodies so raw
/// HTML or binary responses are never forwarded over IPC; never logs bodies.
pub(crate) fn read_bounded_error_body<R: Read>(reader: R) -> Option<String> {
    let mut bytes = Vec::new();
    let mut limited = reader.take((MAX_ERROR_BODY_BYTES as u64) + 1);
    if limited.read_to_end(&mut bytes).is_err() {
        return None;
    }
    if bytes.is_empty() || bytes.len() > MAX_ERROR_BODY_BYTES {
        return None;
    }
    let text = String::from_utf8(bytes).ok()?;
    let value: serde_json::Value = serde_json::from_str(&text).ok()?;
    if !value.is_object() {
        return None;
    }
    Some(text)
}

fn read_status_error_body(resp: ureq::Response) -> Option<String> {
    if resp
        .header("content-length")
        .and_then(|v| v.trim().parse::<usize>().ok())
        .is_some_and(|len| len > MAX_ERROR_BODY_BYTES)
    {
        return None;
    }
    read_bounded_error_body(resp.into_reader())
}

/// Connect to an SSE URL and drive `emit` with each lifecycle message.
/// Generic over the sink so it's testable without a Tauri `Channel`:
/// production passes a closure that forwards to the IPC channel; tests
/// pass a collector. Uses the production 15s idle read timeout.
pub(crate) fn run_stream<F: FnMut(SseMessage)>(
    url: &str,
    headers: &HashMap<String, String>,
    stop: &AtomicBool,
    emit: F,
) {
    run_stream_with_timeout(url, headers, stop, READ_TIMEOUT, emit)
}

/// Same as [`run_stream`] but with an explicit idle read timeout, so tests
/// can drive the timeout-continue path without waiting the full 15s.
pub(crate) fn run_stream_with_timeout<F: FnMut(SseMessage)>(
    url: &str,
    headers: &HashMap<String, String>,
    stop: &AtomicBool,
    read_timeout: Duration,
    mut emit: F,
) {
    eprintln!("[gact_sse] connecting url={}", redact_url(url));
    let agent = ureq::AgentBuilder::new().timeout_read(read_timeout).build();
    let mut req = agent.get(url).set("Accept", "text/event-stream");
    for (k, v) in headers {
        req = req.set(k, v);
    }
    let resp = match req.call() {
        Ok(r) => r,
        Err(ureq::Error::Status(code, resp)) => {
            eprintln!("[gact_sse] status error code={code}");
            if stop.load(Ordering::Relaxed) {
                return;
            }
            let retry_after = sanitize_retry_after(resp.header("retry-after"));
            let body = read_status_error_body(resp);
            if stop.load(Ordering::Relaxed) {
                return;
            }
            emit(SseMessage::status_error(code, retry_after, body));
            return;
        }
        Err(e) => {
            eprintln!("[gact_sse] connect error {e}");
            emit(SseMessage::error(format!("sse connect: {e}")));
            return;
        }
    };
    eprintln!("[gact_sse] connected status={}", resp.status());
    emit(SseMessage::open());

    let mut reader = BufReader::new(resp.into_reader());
    let mut line = String::new();
    let mut parser = SseDataAccumulator::default();
    loop {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        match reader.read_line(&mut line) {
            Ok(0) => break, // EOF — server closed the stream
            Ok(_) => {
                if let Some(ev) = parser.push_line(&line) {
                    emit(SseMessage::event(ev.data, ev.id));
                }
                line.clear();
                // event:/retry:/`:`-comment lines carry no payload the reducer
                // needs (it reads `type` from the data JSON); the `id:` value
                // is captured by the accumulator and surfaced on `SseMessage`
                // so the frontend can resume via Last-Event-ID.
            }
            Err(ref e) if is_read_timeout(e) => {
                // Idle read timeout, not a failure: loop back to the stop
                // check and keep waiting. Any partial bytes stay in `line`
                // (we only clear after a full line) so nothing is lost when
                // the stream resumes mid-line. Emit NO error/closed here.
                continue;
            }
            Err(e) => {
                emit(SseMessage::error(format!("sse read: {e}")));
                break;
            }
        }
    }
    emit(SseMessage::closed());
}

pub(crate) fn redact_url(url: &str) -> String {
    match url.split_once('?') {
        Some((base, _)) => format!("{base}?<redacted>"),
        None => url.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::net::TcpListener;
    use std::thread;

    fn serve_once(response: Vec<u8>) -> (String, thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let addr = listener.local_addr().expect("local addr");
        let handle = thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut req_buf = [0u8; 2048];
                let _ = stream.read(&mut req_buf);
                let _ = stream.write_all(&response);
                let _ = stream.flush();
            }
        });
        (format!("http://{addr}/v1/events"), handle)
    }

    #[test]
    fn status_503_starting_preserves_retry_after_and_json_body_without_other_headers() {
        let body = r#"{"error":{"code":"task_runtime_starting","message":"Durable task services are starting.","details":{"readiness":"starting","retry_after_s":1}}}"#;
        let raw = format!(
            "HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nRetry-After: 1\r\nSet-Cookie: session=secret\r\nX-Internal-Secret: leak\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        let (url, server) = serve_once(raw.into_bytes());
        let stop = AtomicBool::new(false);
        let mut emitted = Vec::new();
        run_stream_with_timeout(&url, &HashMap::new(), &stop, Duration::from_secs(2), |m| {
            emitted.push(m);
        });
        server.join().expect("server thread");

        assert_eq!(emitted.len(), 1);
        let json: serde_json::Value =
            serde_json::to_value(&emitted[0]).expect("serialize SseMessage");
        assert_eq!(json["kind"], "error");
        assert_eq!(json["status"], 503);
        assert_eq!(json["message"], "sse status 503");
        assert_eq!(json["body"], body);
        let headers = json["headers"].as_object().expect("headers object");
        assert_eq!(headers.len(), 1);
        assert_eq!(headers.get("retry-after").and_then(|v| v.as_str()), Some("1"));
        assert!(!headers.contains_key("set-cookie"));
        assert!(!headers.contains_key("x-internal-secret"));
    }

    #[test]
    fn status_503_oversized_and_html_bodies_are_dropped_while_status_and_retry_after_survive() {
        let huge = format!("{{\"error\":\"{}\"}}", "x".repeat(MAX_ERROR_BODY_BYTES + 64));
        let raw_huge = format!(
            "HTTP/1.1 503 Service Unavailable\r\nContent-Type: application/json\r\nRetry-After: 2\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            huge.len(),
            huge
        );
        let (url_huge, s1) = serve_once(raw_huge.into_bytes());
        let stop = AtomicBool::new(false);
        let mut m1 = Vec::new();
        run_stream_with_timeout(&url_huge, &HashMap::new(), &stop, Duration::from_secs(2), |m| {
            m1.push(m);
        });
        s1.join().expect("server 1");
        let j1: serde_json::Value = serde_json::to_value(&m1[0]).expect("serialize huge");
        assert_eq!(j1["status"], 503);
        assert_eq!(j1["headers"]["retry-after"], "2");
        assert!(j1.get("body").is_none());

        let html = "<html><body>502 Bad Gateway</body></html>";
        let raw_html = format!(
            "HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            html.len(),
            html
        );
        let (url_html, s2) = serve_once(raw_html.into_bytes());
        let mut m2 = Vec::new();
        run_stream_with_timeout(&url_html, &HashMap::new(), &stop, Duration::from_secs(2), |m| {
            m2.push(m);
        });
        s2.join().expect("server 2");
        let j2: serde_json::Value = serde_json::to_value(&m2[0]).expect("serialize html");
        assert_eq!(j2["status"], 502);
        assert!(j2.get("headers").is_none());
        assert!(j2.get("body").is_none());
    }

    #[test]
    fn stopped_stream_skips_status_error_and_normal_sse_preserves_event_id() {
        let raw_err = "HTTP/1.1 503 Service Unavailable\r\nRetry-After: 1\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";
        let (url_err, s1) = serve_once(raw_err.as_bytes().to_vec());
        let stop_true = AtomicBool::new(true);
        let mut m_stopped = Vec::new();
        run_stream_with_timeout(
            &url_err,
            &HashMap::new(),
            &stop_true,
            Duration::from_secs(2),
            |m| m_stopped.push(m),
        );
        s1.join().expect("server stopped");
        assert!(m_stopped.is_empty());

        let sse_body = "id: 42\ndata: {\"type\":\"stream.live\"}\n\n";
        let raw_ok = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            sse_body.len(),
            sse_body
        );
        let (url_ok, s2) = serve_once(raw_ok.into_bytes());
        let stop_false = AtomicBool::new(false);
        let mut m_ok = Vec::new();
        run_stream_with_timeout(
            &url_ok,
            &HashMap::new(),
            &stop_false,
            Duration::from_secs(2),
            |m| m_ok.push(m),
        );
        s2.join().expect("server ok");
        assert_eq!(m_ok.len(), 3);
        let ev: serde_json::Value = serde_json::to_value(&m_ok[1]).expect("serialize event");
        assert_eq!(ev["kind"], "event");
        assert_eq!(ev["id"], "42");
        assert!(ev.get("status").is_none());
        assert!(ev.get("headers").is_none());
        assert!(ev.get("body").is_none());
    }
}
