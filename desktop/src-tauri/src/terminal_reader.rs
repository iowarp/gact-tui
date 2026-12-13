//! Blocking PTY read loop shared by every embedded terminal.
//!
//! Mirrors `sse_stream.rs`'s shape: generic over the sink so the loop is
//! testable with an in-memory `Read` instead of a real pty, and production
//! passes a closure that forwards to a Tauri event emit. This loop ONLY
//! reads and hands off data — it has no opinion on why the read ended
//! (EOF, error, or `stop`) and never decides the child's exit code or
//! whether an exit event should fire. On Windows, ConPTY keeps the output
//! pipe open until `ClosePseudoConsole` runs, so a shell that exits on its
//! own does NOT make this loop's `read` return — that detection is the
//! waiter thread's job (`terminal_pty.rs`), which watches `child.wait()`
//! (the real process, not the pipe) and drops the pty's master to unblock
//! this loop once the child is confirmed dead.

use std::io::Read;
use std::sync::atomic::{AtomicBool, Ordering};

/// One chunk read from a pty's output.
pub(crate) struct TerminalChunk {
    pub bytes: Vec<u8>,
}

/// Reason a read chunk was dropped instead of reaching its consumer — always
/// logged with this typed reason rather than silently discarded (the
/// no-silent-fallback rule: a degraded/aborted path must say why).
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum TerminalDropReason {
    /// `terminal_close` (or app shutdown) already tore this terminal down;
    /// the frontend explicitly asked to stop listening, so the chunk that
    /// raced the close is dropped rather than emitted into a closed session.
    ConsumerClosed,
}

/// Read from `reader` until EOF, a transport error, or `stop` is set,
/// handing each chunk to `emit`.
///
/// On the Rust side, the loop never issues another `read` until the
/// current chunk has been handed to `emit` — so at most one chunk is ever
/// "in flight" between a `read` and its hand-off here. That is NOT a
/// backpressure guarantee end to end: in production `emit` posts a Tauri
/// event (`AppHandle::emit`), which returns once the event is queued for
/// the webview, not once the frontend has actually processed it, and
/// Tauri's IPC channel can still buffer faster than the renderer drains
/// it. This bound only prevents the PTY-READ SIDE from racing ahead of
/// itself; it says nothing about frontend consumption.
///
/// `on_drop` is called (instead of `emit`) for a chunk read after `stop`
/// was already flipped, so the caller can log the typed reason — see
/// [`TerminalDropReason`] — instead of the chunk vanishing silently.
pub(crate) fn run_terminal_reader<R, E, D>(
    id: &str,
    mut reader: R,
    stop: &AtomicBool,
    mut emit: E,
    mut on_drop: D,
) where
    R: Read,
    E: FnMut(TerminalChunk),
    D: FnMut(&str, TerminalDropReason, usize),
{
    let mut buf = [0u8; 8192];
    loop {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        match reader.read(&mut buf) {
            Ok(0) => break, // EOF — the pty's master side was closed (see module docs).
            Ok(n) => {
                if stop.load(Ordering::Relaxed) {
                    on_drop(id, TerminalDropReason::ConsumerClosed, n);
                    break;
                }
                emit(TerminalChunk {
                    bytes: buf[..n].to_vec(),
                });
            }
            Err(_) => break, // Transport error: nothing more to read reliably.
        }
    }
}
