//! Tiny shared network helpers: pick an OS-assigned free loopback TCP port,
//! and an HTTP agent whose deadline also bounds the TCP connect.

use std::io;
use std::net::TcpListener;
use std::time::Duration;

/// Bind an ephemeral loopback port, read the assigned number back, then
/// release it so the caller can hand it to a child process. Inherently racy
/// (the port can be taken between drop and reuse), which is acceptable for the
/// spawn-then-probe flow these callers use.
pub(crate) fn pick_free_port() -> io::Result<u16> {
    let listener = TcpListener::bind("127.0.0.1:0")?;
    let port = listener.local_addr()?.port();
    drop(listener);
    Ok(port)
}

/// An HTTP agent whose whole request, TCP connect included, ends within `timeout`.
///
/// ureq's default agent connects with its own 30 s limit, which replaces a request's
/// `.timeout()` for the connect. Under WSL2 a connect to a closed loopback port is
/// dropped rather than refused, so an unbounded probe waits those 30 s.
pub(crate) fn bounded_agent(timeout: Duration) -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(timeout)
        .timeout(timeout)
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn bounded_agent_gives_up_on_an_unanswered_connect_within_its_timeout() {
        // 192.0.2.0/24 (TEST-NET-1) is never routed, so the connect gets no answer.
        let started = Instant::now();
        let result = bounded_agent(Duration::from_millis(300))
            .get("http://192.0.2.1:9/")
            .call();
        assert!(result.is_err());
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "{:?}",
            started.elapsed()
        );
    }
}
