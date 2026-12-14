//! Bundled viewer pages served from their own origin.
//!
//! The HDF5 viewer (h5web) builds functions from strings when it loads, which
//! the app's CSP forbids (`script-src 'self'`). Rather than loosen that for the
//! whole app, the viewer's files are served from a separate scheme whose own
//! policy allows it. The viewer runs in an iframe and gets its data from the host
//! page over `postMessage`, so its policy gives it no network access at all.
//!
//! Tauri treats every registered custom scheme as a *local* origin for IPC.
//! What keeps the viewer away from IPC is that Tauri's IPC scripts and invoke
//! key reach the main frame only, and a cross-origin frame cannot read the
//! parent's. Serving the viewer from the app's own origin would undo that.
//!
//! The files are captured from the embedded frontend before the app is built
//! and served by exact path only. Tauri's asset resolver is not used: for HTML
//! it injects the app's CSP, and for an unknown path it falls back to the app's
//! own `index.html`.

use std::collections::HashMap;
use std::sync::Arc;

use tauri::http::{header, Method, Request, Response, StatusCode};

/// The scheme the viewer pages are served on. On Windows and Android the
/// webview reaches it as `http://gact-viewer.localhost/`.
pub const SCHEME: &str = "gact-viewer";

/// Folders of the embedded frontend that are viewer pages.
const VIEWER_DIRS: &[&str] = &["hdf5-viewer/"];

/// The viewer's policy: its own files, plus `'unsafe-eval'` for h5web's array
/// libraries. No network, no frames, no forms, and only the app may embed it.
pub const VIEWER_CSP: &str = "default-src 'none'; \
     script-src 'self' 'unsafe-eval'; \
     style-src 'self' 'unsafe-inline'; \
     img-src 'self' data: blob:; \
     font-src 'self' data:; \
     connect-src 'none'; \
     base-uri 'none'; \
     form-action 'none'; \
     frame-ancestors tauri://localhost http://tauri.localhost https://tauri.localhost";

/// The viewer pages' files, keyed by path without a leading slash.
#[derive(Clone, Default)]
pub struct ViewerAssets(Arc<HashMap<String, Vec<u8>>>);

impl ViewerAssets {
    /// Copy the viewer pages out of the embedded frontend.
    ///
    /// In `tauri dev` nothing is embedded and this is empty; the web app then
    /// loads the viewer from the dev server, which sets no CSP.
    pub fn capture<R: tauri::Runtime>(assets: &dyn tauri::Assets<R>) -> Self {
        let keys: Vec<String> = assets
            .iter()
            .map(|(key, _)| key.into_owned())
            .filter(|key| is_viewer_path(key.trim_start_matches('/')))
            .collect();
        let files = keys
            .into_iter()
            .filter_map(|key| {
                let bytes = assets.get(&key.as_str().into())?.into_owned();
                Some((key.trim_start_matches('/').to_owned(), bytes))
            })
            .collect();
        Self(Arc::new(files))
    }

    /// Answer one request on [`SCHEME`].
    pub fn respond(&self, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
        if request.method() != Method::GET && request.method() != Method::HEAD {
            return plain(StatusCode::METHOD_NOT_ALLOWED, "Only GET is served.");
        }
        let mut path = request.uri().path().trim_start_matches('/').to_owned();
        if path.ends_with('/') {
            path.push_str("index.html");
        }
        let Some(bytes) = self.0.get(&path) else {
            return plain(StatusCode::NOT_FOUND, "Not a viewer file.");
        };
        let body = if request.method() == Method::HEAD {
            Vec::new()
        } else {
            bytes.clone()
        };
        Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, content_type(&path))
            .header(header::CONTENT_SECURITY_POLICY, VIEWER_CSP)
            .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
            .header(header::CACHE_CONTROL, "no-cache")
            .body(body)
            .expect("static headers are valid")
    }
}

fn is_viewer_path(path: &str) -> bool {
    VIEWER_DIRS.iter().any(|dir| path.starts_with(dir))
}

fn content_type(path: &str) -> &'static str {
    match path.rsplit_once('.').map(|(_, ext)| ext) {
        Some("html") => "text/html; charset=utf-8",
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json" | "map") => "application/json",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("wasm") => "application/wasm",
        Some("woff2") => "font/woff2",
        _ => "application/octet-stream",
    }
}

fn plain(status: StatusCode, message: &str) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
        .header(header::CONTENT_SECURITY_POLICY, "default-src 'none'")
        .body(message.as_bytes().to_vec())
        .expect("static headers are valid")
}
