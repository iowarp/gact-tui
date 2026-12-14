//! Server-Sent Events field accumulator (WHATWG rules).
//!
//! Each line is split at the first colon into a field name and value, with one
//! optional leading space stripped from the value; consecutive `data` fields
//! accumulate with `\n` joins; a blank line dispatches the buffered event.
//! Comment lines (leading colon) and unknown fields are ignored.
//!
//! Unlike the earlier version, this captures the `id:` field so the desktop
//! bridge can surface the last event id to the frontend for `Last-Event-ID`
//! resume. The `event:` name is still not needed downstream (the reducer reads
//! the type from the JSON payload), so it is parsed-then-dropped.

/// One dispatched SSE event: the accumulated `data` payload plus the `id:`
/// value if the event carried one.
pub(crate) struct SseEvent {
    pub(crate) data: String,
    pub(crate) id: Option<String>,
}

#[derive(Default)]
pub(crate) struct SseDataAccumulator {
    data: String,
    has_data: bool,
    id: Option<String>,
}

impl SseDataAccumulator {
    pub(crate) fn push_line(&mut self, line: &str) -> Option<SseEvent> {
        let line = line.trim_end_matches(['\r', '\n']);
        if line.is_empty() {
            return self.dispatch();
        }
        if line.starts_with(':') {
            return None; // comment
        }
        let (field, value) = split_field(line);
        match field {
            "data" => {
                self.data.push_str(value);
                self.data.push('\n');
                self.has_data = true;
            }
            "id" => {
                self.id = Some(value.to_string());
            }
            // `event` is parsed but unused (type comes from the data JSON);
            // any other field is ignored per the SSE spec.
            _ => {}
        }
        None
    }

    /// Finalize the buffered event on a blank line. A block that accumulated
    /// no `data` field (comment- or metadata-only) does not dispatch, and its
    /// stray id/event are discarded — matching the SSE spec.
    fn dispatch(&mut self) -> Option<SseEvent> {
        if !self.has_data {
            self.reset();
            return None;
        }
        let mut data = std::mem::take(&mut self.data);
        // Drop the trailing newline the accumulator appends after each line.
        if data.ends_with('\n') {
            data.pop();
        }
        let id = self.id.take();
        self.has_data = false;
        Some(SseEvent { data, id })
    }

    fn reset(&mut self) {
        self.data.clear();
        self.has_data = false;
        self.id = None;
    }
}

/// Split an SSE line into its field name and value. With a colon, the field is
/// the text before it and the value the text after with one optional leading
/// space removed; with no colon, the whole line is a field name and the value
/// is empty.
fn split_field(line: &str) -> (&str, &str) {
    match line.find(':') {
        Some(i) => {
            let field = &line[..i];
            let value = &line[i + 1..];
            (field, value.strip_prefix(' ').unwrap_or(value))
        }
        None => (line, ""),
    }
}
