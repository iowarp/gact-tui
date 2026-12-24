use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

/// Tracks live SSE reader threads so they can be stopped on session
/// switch (`gact_sse_close`) or app shutdown (`stop_all`).
pub struct SseRegistry {
    next: AtomicU64,
    shutting_down: AtomicBool,
    streams: Mutex<HashMap<u64, Arc<AtomicBool>>>,
}

impl SseRegistry {
    pub fn new() -> Self {
        Self {
            next: AtomicU64::new(1),
            shutting_down: AtomicBool::new(false),
            streams: Mutex::new(HashMap::new()),
        }
    }

    /// Whether desktop shutdown has already begun stopping streams.
    pub(crate) fn is_shutting_down(&self) -> bool {
        self.shutting_down.load(Ordering::Acquire)
    }

    /// Register a new stream unless shutdown has already started.
    pub(crate) fn register(&self) -> Option<(u64, Arc<AtomicBool>)> {
        let mut g = self
            .streams
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if self.shutting_down.load(Ordering::Acquire) {
            return None;
        }
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let stop = Arc::new(AtomicBool::new(false));
        g.insert(id, stop.clone());
        Some((id, stop))
    }

    pub(crate) fn stop(&self, id: u64) {
        let mut g = self
            .streams
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(s) = g.remove(&id) {
            s.store(true, Ordering::Release);
        }
    }

    /// Drop the registry entry once a thread finishes on its own.
    pub(crate) fn forget(&self, id: u64) {
        let mut g = self
            .streams
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        g.remove(&id);
    }

    /// Signal every live stream to stop and reject subsequent stream opens.
    /// Called on desktop shutdown so a hidden WebView cannot reconnect against
    /// a draining backend.
    pub fn stop_all(&self) {
        let mut g = self
            .streams
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        self.shutting_down.store(true, Ordering::Release);
        for (_, s) in g.drain() {
            s.store(true, Ordering::Release);
        }
    }
}

impl Default for SseRegistry {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stop_all_signals_existing_streams_and_rejects_future_opens() {
        let registry = SseRegistry::new();
        let (id, stop) = registry.register().expect("open before shutdown");
        assert_eq!(id, 1);
        assert!(!stop.load(Ordering::Acquire));
        assert!(!registry.is_shutting_down());

        registry.stop_all();

        assert!(registry.is_shutting_down());
        assert!(stop.load(Ordering::Acquire));
        assert!(registry.register().is_none());
    }
}
