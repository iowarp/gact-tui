//! Local voice model catalog, resumable HTTP Range downloads, SHA-256 checks,
//! safe `tar.bz2` extraction, and `bpe.vocab` generation.

use crate::voice::types::{VoiceModelErrorCode, VoiceModelId, VoiceModelPhase, VoiceModelState};
use bzip2::read::BzDecoder;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// The four files retained from every Nemotron streaming model archive.
/// All other archive entries (READMEs, test audio, etc.) are discarded.
pub const REQUIRED_MODEL_FILES: [&str; 4] = [
    "encoder.int8.onnx",
    "decoder.int8.onnx",
    "joiner.int8.onnx",
    "tokens.txt",
];

/// Minimum headroom above archive + unpacked size required before downloading.
const DISK_HEADROOM_BYTES: u64 = 64 * 1024 * 1024;

/// Maximum progress event cadence (10 Hz).
const PROGRESS_EMIT_INTERVAL: Duration = Duration::from_millis(100);

#[derive(Debug, Clone)]
pub struct ModelCatalogEntry {
    pub id: VoiceModelId,
    pub url: String,
    pub download_bytes: u64,
    pub unpacked_bytes: u64,
    pub sha256: String,
}

pub fn catalog_entry(id: VoiceModelId) -> ModelCatalogEntry {
    match id {
        VoiceModelId::En => ModelCatalogEntry {
            id,
            url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemotron-speech-streaming-en-0.6b-560ms-int8-2026-04-25.tar.bz2".to_string(),
            download_bytes: 463_945_051,
            unpacked_bytes: 663_748_608,
            sha256: "78e2b79fcf7271553a74402a76b771b09ea40117a39566a79f52235b23db6358".to_string(),
        },
        VoiceModelId::Ml => ModelCatalogEntry {
            id,
            url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11.tar.bz2".to_string(),
            download_bytes: 475_271_763,
            unpacked_bytes: 684_720_128,
            sha256: "c6bf5e0df765f9d5b43bc9e0536d4b4b3e7d40bdf5ecf13e45f134c51c05ae3a".to_string(),
        },
    }
}

/// Resolve the managed voice models root directory (`<storage_root>/voice/models`).
pub fn models_dir_from_storage_root(storage_root: &Path) -> PathBuf {
    storage_root.join("voice").join("models")
}

/// Resolve an installed model's directory (`<models_dir>/<id>`).
pub fn model_dir(models_dir: &Path, id: VoiceModelId) -> PathBuf {
    models_dir.join(id.as_str())
}

/// Resolve the resumable partial archive file (`<models_dir>/<id>.part`).
pub fn model_part_path(models_dir: &Path, id: VoiceModelId) -> PathBuf {
    models_dir.join(format!("{}.part", id.as_str()))
}

/// Check whether a model directory contains all four required ONNX/token files.
pub fn is_model_installed(models_dir: &Path, id: VoiceModelId) -> bool {
    let dir = model_dir(models_dir, id);
    REQUIRED_MODEL_FILES
        .iter()
        .all(|name| dir.join(name).is_file())
}

/// Ensure `bpe.vocab` exists beside `tokens.txt` for an installed model so
/// hotwords work even if an installation was migrated without it.
pub fn ensure_bpe_vocab(dir: &Path) -> io::Result<()> {
    let vocab_path = dir.join("bpe.vocab");
    if vocab_path.is_file() {
        return Ok(());
    }
    let tokens_path = dir.join("tokens.txt");
    let tokens = fs::read_to_string(&tokens_path)?;
    let vocab = generate_bpe_vocab(&tokens);
    let tmp_path = dir.join(format!(
        ".bpe.vocab.tmp-{}-{}",
        std::process::id(),
        rand::random::<u32>()
    ));
    fs::write(&tmp_path, vocab)?;
    if let Err(err) = fs::rename(&tmp_path, &vocab_path) {
        let _ = fs::remove_file(&tmp_path);
        if vocab_path.is_file() {
            return Ok(());
        }
        return Err(err);
    }
    Ok(())
}

/// Generate SentencePiece-style `bpe.vocab` (`<token>\t-<line_number>`) from
/// `tokens.txt` using 1-based line numbers (e.g. line 2 `▁th` -> `▁th\t-2`)
/// while skipping the appended `<blk>` blank token.
pub fn generate_bpe_vocab(tokens_txt: &str) -> String {
    let mut out = String::new();
    for (line_idx, line) in tokens_txt.lines().enumerate() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let mut parts = trimmed.split_whitespace();
        let Some(token) = parts.next() else {
            continue;
        };
        if parts.next().is_none() || token == "<blk>" {
            continue;
        }
        let line_number = line_idx + 1;
        out.push_str(token);
        out.push('\t');
        out.push('-');
        out.push_str(&line_number.to_string());
        out.push('\n');
    }
    out
}

/// Compute disk state for a model when no active download is running.
pub fn disk_model_state(models_dir: &Path, entry: &ModelCatalogEntry) -> VoiceModelState {
    if is_model_installed(models_dir, entry.id) {
        VoiceModelState {
            id: entry.id,
            phase: VoiceModelPhase::Ready,
            bytes_downloaded: entry.download_bytes,
            total_bytes: entry.download_bytes,
            bytes_per_second: None,
            error_code: None,
            required_bytes: None,
            error_message: None,
        }
    } else {
        let partial = fs::metadata(model_part_path(models_dir, entry.id))
            .map(|m| m.len().min(entry.download_bytes))
            .unwrap_or(0);
        VoiceModelState {
            id: entry.id,
            phase: VoiceModelPhase::NotInstalled,
            bytes_downloaded: partial,
            total_bytes: entry.download_bytes,
            bytes_per_second: None,
            error_code: None,
            required_bytes: None,
            error_message: None,
        }
    }
}

/// Check available free disk space on the volume hosting `path`.
pub fn available_disk_space(path: &Path) -> Option<u64> {
    let target = existing_ancestor(path)?;

    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;

        let wide: Vec<u16> = target
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let mut free_bytes_available: u64 = 0;
        let mut total_bytes: u64 = 0;
        let mut total_free_bytes: u64 = 0;
        let ok = unsafe {
            GetDiskFreeSpaceExW(
                wide.as_ptr(),
                &mut free_bytes_available,
                &mut total_bytes,
                &mut total_free_bytes,
            )
        };
        if ok != 0 {
            Some(free_bytes_available)
        } else {
            None
        }
    }

    #[cfg(unix)]
    {
        use std::ffi::CString;
        use std::os::unix::ffi::OsStrExt;

        let c_path = CString::new(target.as_os_str().as_bytes()).ok()?;
        let mut stat: libc::statvfs = unsafe { std::mem::zeroed() };
        let rc = unsafe { libc::statvfs(c_path.as_ptr(), &mut stat) };
        if rc == 0 {
            Some((stat.f_bavail as u64).saturating_mul(stat.f_frsize as u64))
        } else {
            None
        }
    }
}

fn existing_ancestor(path: &Path) -> Option<PathBuf> {
    let mut current = Some(path);
    while let Some(candidate) = current {
        if candidate.exists() {
            return Some(candidate.to_path_buf());
        }
        current = candidate.parent();
    }
    None
}

#[derive(Debug, Clone)]
pub struct DownloadOutcome {
    pub final_state: VoiceModelState,
    pub cancelled: bool,
}

/// Download, resume, SHA-256 verify, safely unpack, and install one model.
///
/// Designed for both production use and direct contract testing against a
/// local HTTP server that interrupts, slows, or corrupts transfers.
pub fn download_and_install_entry<F>(
    models_dir: &Path,
    entry: &ModelCatalogEntry,
    cancel: &AtomicBool,
    available_space_override: Option<u64>,
    on_progress: F,
) -> DownloadOutcome
where
    F: FnMut(VoiceModelState),
{
    let keep_part = AtomicBool::new(false);
    download_and_install_entry_with_cancel_policy(
        models_dir,
        entry,
        cancel,
        &keep_part,
        available_space_override,
        on_progress,
    )
}

enum OpenPartError {
    Stale,
    Cancelled,
    Io(io::Error),
}

enum PromoteDecision {
    Promoted,
    Cancelled,
    Stale,
    Failed(String),
}

trait DownloadRunGuard {
    fn is_owner(&self) -> bool;
    fn delete_part_if_owner(&self, part_path: &Path);
    fn open_part_if_owner(
        &self,
        part_path: &Path,
        append_mode: bool,
        cancel: &AtomicBool,
    ) -> Result<File, OpenPartError>;
    fn promote_if_owner(
        &self,
        staging_dir: &Path,
        final_dir: &Path,
        part_path: &Path,
        ready: &VoiceModelState,
        cancel: &AtomicBool,
    ) -> PromoteDecision;
}

fn open_part_file(part_path: &Path, append_mode: bool) -> io::Result<File> {
    if append_mode {
        OpenOptions::new().create(true).append(true).open(part_path)
    } else {
        OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(part_path)
    }
}

struct StandaloneRunGuard;

impl DownloadRunGuard for StandaloneRunGuard {
    fn is_owner(&self) -> bool {
        true
    }

    fn delete_part_if_owner(&self, part_path: &Path) {
        let _ = fs::remove_file(part_path);
    }

    fn open_part_if_owner(
        &self,
        part_path: &Path,
        append_mode: bool,
        cancel: &AtomicBool,
    ) -> Result<File, OpenPartError> {
        if cancel.load(Ordering::Acquire) {
            return Err(OpenPartError::Cancelled);
        }
        open_part_file(part_path, append_mode).map_err(|err| {
            if cancel.load(Ordering::Acquire) {
                OpenPartError::Cancelled
            } else {
                OpenPartError::Io(err)
            }
        })
    }

    fn promote_if_owner(
        &self,
        staging_dir: &Path,
        final_dir: &Path,
        part_path: &Path,
        _ready: &VoiceModelState,
        cancel: &AtomicBool,
    ) -> PromoteDecision {
        if cancel.load(Ordering::Acquire) {
            return PromoteDecision::Cancelled;
        }
        if final_dir.exists() {
            let _ = fs::remove_dir_all(final_dir);
        }
        if let Err(err) = fs::rename(staging_dir, final_dir) {
            return PromoteDecision::Failed(format!(
                "Could not move unpacked model into place: {err}"
            ));
        }
        let _ = fs::remove_file(part_path);
        PromoteDecision::Promoted
    }
}

struct ManagedRunGuard {
    manager: Arc<ModelManager>,
    id: VoiceModelId,
    run_id: u64,
}

impl DownloadRunGuard for ManagedRunGuard {
    fn is_owner(&self) -> bool {
        self.manager
            .active
            .lock()
            .ok()
            .and_then(|map| map.get(&self.id).map(|active| active.run_id == self.run_id))
            .unwrap_or(false)
    }

    fn delete_part_if_owner(&self, part_path: &Path) {
        if let Ok(map) = self.manager.active.lock() {
            if map
                .get(&self.id)
                .map(|active| active.run_id == self.run_id)
                .unwrap_or(false)
            {
                let _ = fs::remove_file(part_path);
            }
        }
    }

    fn open_part_if_owner(
        &self,
        part_path: &Path,
        append_mode: bool,
        cancel: &AtomicBool,
    ) -> Result<File, OpenPartError> {
        let Ok(map) = self.manager.active.lock() else {
            return Err(OpenPartError::Stale);
        };
        if !map
            .get(&self.id)
            .map(|active| active.run_id == self.run_id)
            .unwrap_or(false)
        {
            return Err(OpenPartError::Stale);
        }
        if cancel.load(Ordering::Acquire) {
            return Err(OpenPartError::Cancelled);
        }
        open_part_file(part_path, append_mode).map_err(|err| {
            if cancel.load(Ordering::Acquire) {
                OpenPartError::Cancelled
            } else {
                OpenPartError::Io(err)
            }
        })
    }

    fn promote_if_owner(
        &self,
        staging_dir: &Path,
        final_dir: &Path,
        part_path: &Path,
        ready: &VoiceModelState,
        cancel: &AtomicBool,
    ) -> PromoteDecision {
        let Ok(mut map) = self.manager.active.lock() else {
            return PromoteDecision::Stale;
        };
        let Some(active) = map.get_mut(&self.id) else {
            return PromoteDecision::Stale;
        };
        if active.run_id != self.run_id {
            return PromoteDecision::Stale;
        }
        if cancel.load(Ordering::Acquire) {
            return PromoteDecision::Cancelled;
        }
        if final_dir.exists() {
            let _ = fs::remove_dir_all(final_dir);
        }
        if let Err(err) = fs::rename(staging_dir, final_dir) {
            return PromoteDecision::Failed(format!(
                "Could not move unpacked model into place: {err}"
            ));
        }
        let _ = fs::remove_file(part_path);
        active.state = ready.clone();
        PromoteDecision::Promoted
    }
}

/// Like [`download_and_install_entry`], with explicit control over whether a
/// cancellation deletes `<id>.part` (user-initiated cancel) or preserves it
/// (app shutdown / pause for next-startup auto-resume).
pub fn download_and_install_entry_with_cancel_policy<F>(
    models_dir: &Path,
    entry: &ModelCatalogEntry,
    cancel: &AtomicBool,
    delete_part_on_cancel: &AtomicBool,
    available_space_override: Option<u64>,
    on_progress: F,
) -> DownloadOutcome
where
    F: FnMut(VoiceModelState),
{
    download_and_install_entry_guarded(
        models_dir,
        entry,
        cancel,
        delete_part_on_cancel,
        available_space_override,
        &StandaloneRunGuard,
        on_progress,
    )
}

fn stale_outcome(entry: &ModelCatalogEntry) -> DownloadOutcome {
    DownloadOutcome {
        final_state: VoiceModelState {
            id: entry.id,
            phase: VoiceModelPhase::NotInstalled,
            bytes_downloaded: 0,
            total_bytes: entry.download_bytes,
            bytes_per_second: None,
            error_code: None,
            required_bytes: None,
            error_message: None,
        },
        cancelled: true,
    }
}

fn cancelled_outcome<F, G>(
    part_path: &Path,
    entry: &ModelCatalogEntry,
    bytes_downloaded: u64,
    delete_part_on_cancel: &AtomicBool,
    guard: &G,
    on_progress: &mut F,
) -> DownloadOutcome
where
    F: FnMut(VoiceModelState),
    G: DownloadRunGuard,
{
    if !guard.is_owner() {
        return stale_outcome(entry);
    }
    let state = finalize_cancelled_state(
        part_path,
        entry,
        bytes_downloaded,
        delete_part_on_cancel,
        guard,
    );
    on_progress(state.clone());
    DownloadOutcome {
        final_state: state,
        cancelled: true,
    }
}

fn download_and_install_entry_guarded<F, G>(
    models_dir: &Path,
    entry: &ModelCatalogEntry,
    cancel: &AtomicBool,
    delete_part_on_cancel: &AtomicBool,
    available_space_override: Option<u64>,
    guard: &G,
    mut on_progress: F,
) -> DownloadOutcome
where
    F: FnMut(VoiceModelState),
    G: DownloadRunGuard,
{
    let part_path = model_part_path(models_dir, entry.id);

    if !guard.is_owner() {
        return stale_outcome(entry);
    }
    if cancel.load(Ordering::Acquire) {
        let existing = fs::metadata(&part_path)
            .map(|m| m.len().min(entry.download_bytes))
            .unwrap_or(0);
        return cancelled_outcome(
            &part_path,
            entry,
            existing,
            delete_part_on_cancel,
            guard,
            &mut on_progress,
        );
    }

    if let Err(err) = fs::create_dir_all(models_dir) {
        if !guard.is_owner() {
            return stale_outcome(entry);
        }
        if cancel.load(Ordering::Acquire) {
            return cancelled_outcome(
                &part_path,
                entry,
                0,
                delete_part_on_cancel,
                guard,
                &mut on_progress,
            );
        }
        let state = failed_state(
            entry,
            0,
            VoiceModelErrorCode::Unknown,
            None,
            format!("Could not prepare model directory: {err}"),
        );
        on_progress(state.clone());
        return DownloadOutcome {
            final_state: state,
            cancelled: false,
        };
    }

    let mut existing_bytes = fs::metadata(&part_path).map(|m| m.len()).unwrap_or(0);
    if existing_bytes > entry.download_bytes && entry.download_bytes > 0 {
        guard.delete_part_if_owner(&part_path);
        existing_bytes = 0;
    }

    let remaining_archive = entry.download_bytes.saturating_sub(existing_bytes);
    let required_bytes = remaining_archive
        .saturating_add(entry.unpacked_bytes)
        .saturating_add(DISK_HEADROOM_BYTES);

    let free_space = available_space_override.or_else(|| available_disk_space(models_dir));
    if let Some(available) = free_space {
        if available < required_bytes {
            if !guard.is_owner() {
                return stale_outcome(entry);
            }
            if cancel.load(Ordering::Acquire) {
                return cancelled_outcome(
                    &part_path,
                    entry,
                    existing_bytes,
                    delete_part_on_cancel,
                    guard,
                    &mut on_progress,
                );
            }
            let state = failed_state(
                entry,
                existing_bytes,
                VoiceModelErrorCode::InsufficientSpace,
                Some(required_bytes),
                format!(
                    "Need {} bytes free, only {} bytes available.",
                    required_bytes, available
                ),
            );
            on_progress(state.clone());
            return DownloadOutcome {
                final_state: state,
                cancelled: false,
            };
        }
    }

    // 1. Download (or resume) into `<id>.part` unless already full length.
    if entry.download_bytes == 0 || existing_bytes < entry.download_bytes {
        match download_part_with_resume(
            &part_path,
            entry,
            existing_bytes,
            cancel,
            guard,
            &mut on_progress,
        ) {
            Ok(downloaded) => {
                existing_bytes = downloaded;
            }
            Err(DownloadErr::Stale) => {
                return stale_outcome(entry);
            }
            Err(DownloadErr::Cancelled(bytes)) => {
                return cancelled_outcome(
                    &part_path,
                    entry,
                    bytes,
                    delete_part_on_cancel,
                    guard,
                    &mut on_progress,
                );
            }
            Err(DownloadErr::Network { bytes, detail }) => {
                if !guard.is_owner() {
                    return stale_outcome(entry);
                }
                if cancel.load(Ordering::Acquire) {
                    return cancelled_outcome(
                        &part_path,
                        entry,
                        bytes,
                        delete_part_on_cancel,
                        guard,
                        &mut on_progress,
                    );
                }
                let state = failed_state(
                    entry,
                    bytes,
                    VoiceModelErrorCode::NetworkInterrupted,
                    None,
                    detail,
                );
                on_progress(state.clone());
                return DownloadOutcome {
                    final_state: state,
                    cancelled: false,
                };
            }
            Err(DownloadErr::Io { bytes, detail }) => {
                if !guard.is_owner() {
                    return stale_outcome(entry);
                }
                if cancel.load(Ordering::Acquire) {
                    return cancelled_outcome(
                        &part_path,
                        entry,
                        bytes,
                        delete_part_on_cancel,
                        guard,
                        &mut on_progress,
                    );
                }
                let state = failed_state(entry, bytes, VoiceModelErrorCode::Unknown, None, detail);
                on_progress(state.clone());
                return DownloadOutcome {
                    final_state: state,
                    cancelled: false,
                };
            }
        }
    }

    if !guard.is_owner() {
        return stale_outcome(entry);
    }
    if cancel.load(Ordering::Acquire) {
        return cancelled_outcome(
            &part_path,
            entry,
            existing_bytes,
            delete_part_on_cancel,
            guard,
            &mut on_progress,
        );
    }

    // 2. Verify SHA-256 digest; delete `.part` on mismatch.
    on_progress(VoiceModelState {
        id: entry.id,
        phase: VoiceModelPhase::Checking,
        bytes_downloaded: existing_bytes,
        total_bytes: entry.download_bytes.max(existing_bytes),
        bytes_per_second: None,
        error_code: None,
        required_bytes: None,
        error_message: None,
    });

    match compute_file_sha256(&part_path, cancel) {
        Ok(Some(actual_hex)) => {
            if !guard.is_owner() {
                return stale_outcome(entry);
            }
            if cancel.load(Ordering::Acquire) {
                return cancelled_outcome(
                    &part_path,
                    entry,
                    existing_bytes,
                    delete_part_on_cancel,
                    guard,
                    &mut on_progress,
                );
            }
            if !actual_hex.eq_ignore_ascii_case(&entry.sha256) {
                guard.delete_part_if_owner(&part_path);
                let state = failed_state(
                    entry,
                    0,
                    VoiceModelErrorCode::ChecksumMismatch,
                    None,
                    "Downloaded model archive failed SHA-256 verification and was removed."
                        .to_string(),
                );
                on_progress(state.clone());
                return DownloadOutcome {
                    final_state: state,
                    cancelled: false,
                };
            }
        }
        Ok(None) => {
            return cancelled_outcome(
                &part_path,
                entry,
                existing_bytes,
                delete_part_on_cancel,
                guard,
                &mut on_progress,
            );
        }
        Err(err) => {
            if !guard.is_owner() {
                return stale_outcome(entry);
            }
            if cancel.load(Ordering::Acquire) {
                return cancelled_outcome(
                    &part_path,
                    entry,
                    existing_bytes,
                    delete_part_on_cancel,
                    guard,
                    &mut on_progress,
                );
            }
            let state = failed_state(
                entry,
                existing_bytes,
                VoiceModelErrorCode::Unknown,
                None,
                format!("Could not verify model archive: {err}"),
            );
            on_progress(state.clone());
            return DownloadOutcome {
                final_state: state,
                cancelled: false,
            };
        }
    }

    if !guard.is_owner() {
        return stale_outcome(entry);
    }
    if cancel.load(Ordering::Acquire) {
        return cancelled_outcome(
            &part_path,
            entry,
            existing_bytes,
            delete_part_on_cancel,
            guard,
            &mut on_progress,
        );
    }

    // 3. Unpack into a temporary staging directory, keeping only the 4 required files.
    on_progress(VoiceModelState {
        id: entry.id,
        phase: VoiceModelPhase::Unpacking,
        bytes_downloaded: existing_bytes,
        total_bytes: entry.download_bytes.max(existing_bytes),
        bytes_per_second: None,
        error_code: None,
        required_bytes: None,
        error_message: None,
    });

    let staging_dir = models_dir.join(format!(
        ".{}.staging-{}-{}",
        entry.id.as_str(),
        std::process::id(),
        rand::random::<u32>()
    ));
    let unpack_result = unpack_model_archive(&part_path, &staging_dir, cancel);
    match unpack_result {
        Ok(true) => {
            if !guard.is_owner() {
                let _ = fs::remove_dir_all(&staging_dir);
                return stale_outcome(entry);
            }
            if cancel.load(Ordering::Acquire) {
                let _ = fs::remove_dir_all(&staging_dir);
                return cancelled_outcome(
                    &part_path,
                    entry,
                    existing_bytes,
                    delete_part_on_cancel,
                    guard,
                    &mut on_progress,
                );
            }
            let final_dir = model_dir(models_dir, entry.id);
            let ready = VoiceModelState {
                id: entry.id,
                phase: VoiceModelPhase::Ready,
                bytes_downloaded: entry.download_bytes.max(existing_bytes),
                total_bytes: entry.download_bytes.max(existing_bytes),
                bytes_per_second: None,
                error_code: None,
                required_bytes: None,
                error_message: None,
            };
            match guard.promote_if_owner(&staging_dir, &final_dir, &part_path, &ready, cancel) {
                PromoteDecision::Promoted => {
                    on_progress(ready.clone());
                    DownloadOutcome {
                        final_state: ready,
                        cancelled: false,
                    }
                }
                PromoteDecision::Stale => {
                    let _ = fs::remove_dir_all(&staging_dir);
                    stale_outcome(entry)
                }
                PromoteDecision::Cancelled => {
                    let _ = fs::remove_dir_all(&staging_dir);
                    cancelled_outcome(
                        &part_path,
                        entry,
                        existing_bytes,
                        delete_part_on_cancel,
                        guard,
                        &mut on_progress,
                    )
                }
                PromoteDecision::Failed(detail) => {
                    let _ = fs::remove_dir_all(&staging_dir);
                    if !guard.is_owner() {
                        return stale_outcome(entry);
                    }
                    if cancel.load(Ordering::Acquire) {
                        return cancelled_outcome(
                            &part_path,
                            entry,
                            existing_bytes,
                            delete_part_on_cancel,
                            guard,
                            &mut on_progress,
                        );
                    }
                    let state = failed_state(
                        entry,
                        existing_bytes,
                        VoiceModelErrorCode::UnpackFailed,
                        None,
                        detail,
                    );
                    on_progress(state.clone());
                    DownloadOutcome {
                        final_state: state,
                        cancelled: false,
                    }
                }
            }
        }
        Ok(false) => {
            let _ = fs::remove_dir_all(&staging_dir);
            cancelled_outcome(
                &part_path,
                entry,
                existing_bytes,
                delete_part_on_cancel,
                guard,
                &mut on_progress,
            )
        }
        Err(detail) => {
            let _ = fs::remove_dir_all(&staging_dir);
            if !guard.is_owner() {
                return stale_outcome(entry);
            }
            if cancel.load(Ordering::Acquire) {
                return cancelled_outcome(
                    &part_path,
                    entry,
                    existing_bytes,
                    delete_part_on_cancel,
                    guard,
                    &mut on_progress,
                );
            }
            let state = failed_state(
                entry,
                existing_bytes,
                VoiceModelErrorCode::UnpackFailed,
                None,
                detail,
            );
            on_progress(state.clone());
            DownloadOutcome {
                final_state: state,
                cancelled: false,
            }
        }
    }
}

enum DownloadErr {
    Stale,
    Cancelled(u64),
    Network { bytes: u64, detail: String },
    Io { bytes: u64, detail: String },
}

fn download_part_with_resume<F, G>(
    part_path: &Path,
    entry: &ModelCatalogEntry,
    mut existing_bytes: u64,
    cancel: &AtomicBool,
    guard: &G,
    on_progress: &mut F,
) -> Result<u64, DownloadErr>
where
    F: FnMut(VoiceModelState),
    G: DownloadRunGuard,
{
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout_read(Duration::from_secs(30))
        .build();

    let mut retried_range = false;
    let (response, append_mode) = loop {
        if !guard.is_owner() {
            return Err(DownloadErr::Stale);
        }
        if cancel.load(Ordering::Acquire) {
            return Err(DownloadErr::Cancelled(existing_bytes));
        }

        let mut req = agent.get(&entry.url);
        if existing_bytes > 0 {
            req = req.set("Range", &format!("bytes={existing_bytes}-"));
        }

        let call_result = req.call();

        // Check supersession and cancellation before inspecting the response or
        // error so a user cancel arriving while `req.call()` blocked always wins
        // over a late transport/HTTP failure.
        if !guard.is_owner() {
            return Err(DownloadErr::Stale);
        }
        if cancel.load(Ordering::Acquire) {
            return Err(DownloadErr::Cancelled(existing_bytes));
        }

        match call_result {
            Ok(resp) => {
                let status = resp.status();
                if existing_bytes > 0 && status == 206 {
                    break (resp, true);
                } else if status == 200 {
                    // Server ignored Range or this is a fresh download: restart from byte 0.
                    existing_bytes = 0;
                    break (resp, false);
                } else {
                    return Err(DownloadErr::Network {
                        bytes: existing_bytes,
                        detail: format!("Unexpected HTTP status {status} downloading model."),
                    });
                }
            }
            Err(ureq::Error::Status(416, _)) if existing_bytes > 0 && !retried_range => {
                retried_range = true;
                guard.delete_part_if_owner(part_path);
                existing_bytes = 0;
                continue;
            }
            Err(ureq::Error::Status(code, _)) => {
                return Err(DownloadErr::Network {
                    bytes: existing_bytes,
                    detail: format!("Model server returned HTTP {code}."),
                });
            }
            Err(ureq::Error::Transport(transport)) => {
                return Err(DownloadErr::Network {
                    bytes: existing_bytes,
                    detail: format!("Download interrupted: {transport}"),
                });
            }
        }
    };

    let mut file = match guard.open_part_if_owner(part_path, append_mode, cancel) {
        Ok(file) => file,
        Err(OpenPartError::Stale) => return Err(DownloadErr::Stale),
        Err(OpenPartError::Cancelled) => return Err(DownloadErr::Cancelled(existing_bytes)),
        Err(OpenPartError::Io(err)) => {
            return Err(DownloadErr::Io {
                bytes: if append_mode { existing_bytes } else { 0 },
                detail: if append_mode {
                    format!("Could not open partial model file: {err}")
                } else {
                    format!("Could not create partial model file: {err}")
                },
            });
        }
    };

    let mut downloaded = existing_bytes;
    let total_bytes = entry.download_bytes;
    let started_at = Instant::now();
    let mut bytes_this_run: u64 = 0;

    on_progress(VoiceModelState {
        id: entry.id,
        phase: VoiceModelPhase::Downloading,
        bytes_downloaded: downloaded,
        total_bytes,
        bytes_per_second: None,
        error_code: None,
        required_bytes: None,
        error_message: None,
    });
    let mut last_emit = Instant::now();

    let mut reader = response.into_reader();
    let mut buf = [0u8; 64 * 1024];

    loop {
        if !guard.is_owner() {
            let _ = file.flush();
            return Err(DownloadErr::Stale);
        }
        if cancel.load(Ordering::Acquire) {
            let _ = file.flush();
            return Err(DownloadErr::Cancelled(downloaded));
        }

        let read_n = match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => n,
            Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
            Err(err) => {
                let _ = file.flush();
                if !guard.is_owner() {
                    return Err(DownloadErr::Stale);
                }
                if cancel.load(Ordering::Acquire) {
                    return Err(DownloadErr::Cancelled(downloaded));
                }
                return Err(DownloadErr::Network {
                    bytes: downloaded,
                    detail: format!("Connection lost during download: {err}"),
                });
            }
        };

        if !guard.is_owner() {
            let _ = file.flush();
            return Err(DownloadErr::Stale);
        }
        if cancel.load(Ordering::Acquire) {
            let _ = file.flush();
            return Err(DownloadErr::Cancelled(downloaded));
        }

        if let Err(err) = file.write_all(&buf[..read_n]) {
            if !guard.is_owner() {
                return Err(DownloadErr::Stale);
            }
            if cancel.load(Ordering::Acquire) {
                return Err(DownloadErr::Cancelled(downloaded));
            }
            return Err(DownloadErr::Io {
                bytes: downloaded,
                detail: format!("Could not write model archive: {err}"),
            });
        }

        downloaded = downloaded.saturating_add(read_n as u64);
        bytes_this_run = bytes_this_run.saturating_add(read_n as u64);

        let now = Instant::now();
        if now.duration_since(last_emit) >= PROGRESS_EMIT_INTERVAL {
            if !guard.is_owner() {
                let _ = file.flush();
                return Err(DownloadErr::Stale);
            }
            if cancel.load(Ordering::Acquire) {
                let _ = file.flush();
                return Err(DownloadErr::Cancelled(downloaded));
            }
            let elapsed = now.duration_since(started_at).as_secs_f64();
            let bps = if elapsed > 0.05 {
                Some((bytes_this_run as f64 / elapsed) as u64)
            } else {
                None
            };
            on_progress(VoiceModelState {
                id: entry.id,
                phase: VoiceModelPhase::Downloading,
                bytes_downloaded: downloaded,
                total_bytes: total_bytes.max(downloaded),
                bytes_per_second: bps,
                error_code: None,
                required_bytes: None,
                error_message: None,
            });
            last_emit = now;
        }
    }

    let flush_result = file.flush();
    if !guard.is_owner() {
        return Err(DownloadErr::Stale);
    }
    if cancel.load(Ordering::Acquire) {
        return Err(DownloadErr::Cancelled(downloaded));
    }
    if let Err(err) = flush_result {
        return Err(DownloadErr::Io {
            bytes: downloaded,
            detail: format!("Could not flush model archive: {err}"),
        });
    }

    if entry.download_bytes > 0 && downloaded < entry.download_bytes {
        return Err(DownloadErr::Network {
            bytes: downloaded,
            detail: format!(
                "Download ended early ({downloaded} of {} bytes received).",
                entry.download_bytes
            ),
        });
    }

    Ok(downloaded)
}

fn compute_file_sha256(path: &Path, cancel: &AtomicBool) -> io::Result<Option<String>> {
    let mut reader = BufReader::new(File::open(path)?);
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        if cancel.load(Ordering::Acquire) {
            return Ok(None);
        }
        let n = match reader.read(&mut buf) {
            Ok(n) => n,
            Err(err) if err.kind() == io::ErrorKind::Interrupted => continue,
            Err(err) => {
                if cancel.load(Ordering::Acquire) {
                    return Ok(None);
                }
                return Err(err);
            }
        };
        if cancel.load(Ordering::Acquire) {
            return Ok(None);
        }
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    if cancel.load(Ordering::Acquire) {
        return Ok(None);
    }
    Ok(Some(hex::encode(hasher.finalize())))
}

/// Unpack only the four required model files from a `.tar.bz2` archive into
/// `staging_dir`, stripping parent directories and rejecting traversal/links,
/// then generate `bpe.vocab` beside `tokens.txt`.
fn unpack_model_archive(
    archive_path: &Path,
    staging_dir: &Path,
    cancel: &AtomicBool,
) -> Result<bool, String> {
    if cancel.load(Ordering::Acquire) {
        return Ok(false);
    }

    fs::create_dir_all(staging_dir)
        .map_err(|err| format!("Could not create staging directory: {err}"))?;

    let file = File::open(archive_path)
        .map_err(|err| format!("Could not open downloaded model archive: {err}"))?;
    let decoder = BzDecoder::new(BufReader::new(file));
    let mut archive = tar::Archive::new(decoder);

    let entries = archive
        .entries()
        .map_err(|err| format!("Could not read model archive entries: {err}"))?;

    let mut extracted = HashSet::new();

    for entry_res in entries {
        if cancel.load(Ordering::Acquire) {
            return Ok(false);
        }
        let mut entry = match entry_res {
            Ok(entry) => entry,
            Err(err) => {
                if cancel.load(Ordering::Acquire) {
                    return Ok(false);
                }
                return Err(format!("Corrupt entry in model archive: {err}"));
            }
        };
        if !entry.header().entry_type().is_file() {
            continue;
        }

        let entry_path = entry
            .path()
            .map_err(|err| format!("Invalid path in model archive: {err}"))?;

        // Reject any archive entry containing path traversal components.
        if entry_path.components().any(|c| {
            matches!(
                c,
                Component::ParentDir | Component::RootDir | Component::Prefix(_)
            )
        }) {
            continue;
        }

        let Some(file_name) = entry_path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };

        if !REQUIRED_MODEL_FILES.contains(&file_name) {
            continue;
        }

        let dest = staging_dir.join(file_name);
        let mut out_file =
            File::create(&dest).map_err(|err| format!("Could not extract {file_name}: {err}"))?;
        if let Err(err) = io::copy(&mut entry, &mut out_file) {
            if cancel.load(Ordering::Acquire) {
                return Ok(false);
            }
            return Err(format!("Could not copy {file_name}: {err}"));
        }
        if let Err(err) = out_file.flush() {
            if cancel.load(Ordering::Acquire) {
                return Ok(false);
            }
            return Err(format!("Could not flush {file_name}: {err}"));
        }
        if cancel.load(Ordering::Acquire) {
            return Ok(false);
        }
        extracted.insert(file_name.to_string());
    }

    if cancel.load(Ordering::Acquire) {
        return Ok(false);
    }

    for required in REQUIRED_MODEL_FILES {
        if !extracted.contains(required) {
            return Err(format!(
                "Model archive is missing required file: {required}"
            ));
        }
    }

    if cancel.load(Ordering::Acquire) {
        return Ok(false);
    }

    if let Err(err) = ensure_bpe_vocab(staging_dir) {
        if cancel.load(Ordering::Acquire) {
            return Ok(false);
        }
        return Err(format!("Could not generate bpe.vocab: {err}"));
    }

    if cancel.load(Ordering::Acquire) {
        return Ok(false);
    }

    Ok(true)
}

fn finalize_cancelled_state<G: DownloadRunGuard>(
    part_path: &Path,
    entry: &ModelCatalogEntry,
    bytes_downloaded: u64,
    delete_part_on_cancel: &AtomicBool,
    guard: &G,
) -> VoiceModelState {
    let remaining_bytes = if delete_part_on_cancel.load(Ordering::Acquire) {
        guard.delete_part_if_owner(part_path);
        0
    } else {
        bytes_downloaded
    };
    VoiceModelState {
        id: entry.id,
        phase: VoiceModelPhase::NotInstalled,
        bytes_downloaded: remaining_bytes,
        total_bytes: entry.download_bytes,
        bytes_per_second: None,
        error_code: None,
        required_bytes: None,
        error_message: None,
    }
}

fn failed_state(
    entry: &ModelCatalogEntry,
    bytes_downloaded: u64,
    code: VoiceModelErrorCode,
    required_bytes: Option<u64>,
    message: String,
) -> VoiceModelState {
    VoiceModelState {
        id: entry.id,
        phase: VoiceModelPhase::Failed,
        bytes_downloaded,
        total_bytes: entry.download_bytes,
        bytes_per_second: None,
        error_code: Some(code),
        required_bytes,
        error_message: Some(message),
    }
}

struct ActiveDownload {
    run_id: u64,
    cancel: Arc<AtomicBool>,
    delete_part_on_cancel: Arc<AtomicBool>,
    state: VoiceModelState,
}

/// Coordinates active model downloads and disk status across all desktop windows.
pub struct ModelManager {
    models_dir: PathBuf,
    catalog: HashMap<VoiceModelId, ModelCatalogEntry>,
    active: Mutex<HashMap<VoiceModelId, ActiveDownload>>,
    next_run_id: AtomicU64,
}

impl ModelManager {
    pub fn new(storage_root: &Path) -> Self {
        let entries = VoiceModelId::ALL.into_iter().map(catalog_entry).collect();
        Self::new_with_catalog(storage_root, entries)
    }

    pub fn new_with_catalog(storage_root: &Path, entries: Vec<ModelCatalogEntry>) -> Self {
        let mut catalog = HashMap::new();
        for id in VoiceModelId::ALL {
            catalog.insert(id, catalog_entry(id));
        }
        for entry in entries {
            catalog.insert(entry.id, entry);
        }
        Self {
            models_dir: models_dir_from_storage_root(storage_root),
            catalog,
            active: Mutex::new(HashMap::new()),
            next_run_id: AtomicU64::new(1),
        }
    }

    fn catalog_for(&self, id: VoiceModelId) -> ModelCatalogEntry {
        self.catalog
            .get(&id)
            .cloned()
            .unwrap_or_else(|| catalog_entry(id))
    }

    pub fn models_dir(&self) -> &Path {
        &self.models_dir
    }

    pub fn status_all(&self) -> Vec<VoiceModelState> {
        let guard = self.active.lock().ok();
        VoiceModelId::ALL
            .into_iter()
            .map(|id| {
                if let Some(active) = guard.as_ref().and_then(|map| map.get(&id)) {
                    active.state.clone()
                } else {
                    disk_model_state(&self.models_dir, &self.catalog_for(id))
                }
            })
            .collect()
    }

    /// Return the installed model directory, ensuring `bpe.vocab` exists and
    /// propagating any `bpe.vocab` creation/read failure instead of swallowing it.
    pub fn installed_model_dir(&self, id: VoiceModelId) -> Result<Option<PathBuf>, String> {
        if is_model_installed(&self.models_dir, id) {
            let dir = model_dir(&self.models_dir, id);
            ensure_bpe_vocab(&dir).map_err(|err| {
                format!(
                    "Could not prepare bpe.vocab for model {}: {err}",
                    id.as_str()
                )
            })?;
            Ok(Some(dir))
        } else {
            Ok(None)
        }
    }

    /// Automatically resume any interrupted `.part` downloads found on disk at
    /// startup (from a network drop, app exit, or crash). User-initiated
    /// cancellations delete `.part`, so cancelled downloads are never resumed.
    pub fn resume_interrupted_downloads<F>(self: &Arc<Self>, emit: F)
    where
        F: Fn(VoiceModelState) + Send + Sync + 'static,
    {
        let emit = Arc::new(emit);
        for id in VoiceModelId::ALL {
            if is_model_installed(&self.models_dir, id) {
                continue;
            }
            let part_path = model_part_path(&self.models_dir, id);
            let Ok(meta) = fs::metadata(&part_path) else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            if meta.len() == 0 {
                let _ = fs::remove_file(&part_path);
                continue;
            }
            let emit_clone = Arc::clone(&emit);
            let _ = self.start_download(id, move |state| emit_clone(state));
        }
    }

    /// Start an asynchronous download for `id`. Idempotent if already running.
    pub fn start_download<F>(self: &Arc<Self>, id: VoiceModelId, emit: F) -> Result<(), String>
    where
        F: Fn(VoiceModelState) + Send + Sync + 'static,
    {
        self.start_download_with_spawner(id, emit, |thread_name, work| {
            std::thread::Builder::new()
                .name(thread_name)
                .spawn(work)
                .map(|_| ())
        })
    }

    /// Internal seam allowing contract tests to simulate thread-spawn failure
    /// and concurrent cancellation/replacement deterministically.
    pub(crate) fn start_download_with_spawner<F, S>(
        self: &Arc<Self>,
        id: VoiceModelId,
        emit: F,
        spawn_worker: S,
    ) -> Result<(), String>
    where
        F: Fn(VoiceModelState) + Send + Sync + 'static,
        S: FnOnce(String, Box<dyn FnOnce() + Send + 'static>) -> io::Result<()>,
    {
        let entry = self.catalog_for(id);
        let cancel = Arc::new(AtomicBool::new(false));
        let delete_part_on_cancel = Arc::new(AtomicBool::new(false));
        let run_id = self.next_run_id.fetch_add(1, Ordering::Relaxed);
        let emit = Arc::new(emit);

        let initial = {
            let mut map = self
                .active
                .lock()
                .map_err(|_| "Voice model manager state poisoned".to_string())?;
            if let Some(existing) = map.get(&id) {
                if matches!(
                    existing.state.phase,
                    VoiceModelPhase::Downloading
                        | VoiceModelPhase::Checking
                        | VoiceModelPhase::Unpacking
                ) {
                    return Ok(());
                }
            }
            let initial = VoiceModelState {
                id,
                phase: VoiceModelPhase::Downloading,
                bytes_downloaded: fs::metadata(model_part_path(&self.models_dir, id))
                    .map(|m| m.len().min(entry.download_bytes))
                    .unwrap_or(0),
                total_bytes: entry.download_bytes,
                bytes_per_second: None,
                error_code: None,
                required_bytes: None,
                error_message: None,
            };
            map.insert(
                id,
                ActiveDownload {
                    run_id,
                    cancel: Arc::clone(&cancel),
                    delete_part_on_cancel: Arc::clone(&delete_part_on_cancel),
                    state: initial.clone(),
                },
            );
            initial
        };
        emit(initial);

        let manager = Arc::clone(self);
        let worker_entry = entry.clone();
        let worker_emit = Arc::clone(&emit);
        let thread_name = format!("clio-voice-download-{}", id.as_str());
        let spawn_result = spawn_worker(
            thread_name,
            Box::new(move || {
                let guard = ManagedRunGuard {
                    manager: Arc::clone(&manager),
                    id,
                    run_id,
                };
                let outcome = download_and_install_entry_guarded(
                    &manager.models_dir,
                    &worker_entry,
                    &cancel,
                    &delete_part_on_cancel,
                    None,
                    &guard,
                    |state| {
                        let should_emit = if let Ok(mut map) = manager.active.lock() {
                            let is_same_run = map
                                .get(&id)
                                .map(|active| active.run_id == run_id)
                                .unwrap_or(false);
                            if is_same_run {
                                // Never let late progress or failure overwrite/emit
                                // after cancellation has been signaled for this run.
                                if cancel.load(Ordering::Acquire)
                                    && state.phase != VoiceModelPhase::NotInstalled
                                {
                                    false
                                } else {
                                    if matches!(
                                        state.phase,
                                        VoiceModelPhase::Ready | VoiceModelPhase::NotInstalled
                                    ) {
                                        map.remove(&id);
                                    } else if let Some(active) = map.get_mut(&id) {
                                        active.state = state.clone();
                                    }
                                    true
                                }
                            } else {
                                false
                            }
                        } else {
                            false
                        };
                        if should_emit {
                            worker_emit(state);
                        }
                    },
                );

                let mut emit_late_cancelled: Option<VoiceModelState> = None;
                if let Ok(mut map) = manager.active.lock() {
                    let is_same_run = map
                        .get(&id)
                        .map(|active| active.run_id == run_id)
                        .unwrap_or(false);
                    if is_same_run {
                        if outcome.final_state.phase == VoiceModelPhase::Ready {
                            map.remove(&id);
                        } else if cancel.load(Ordering::Acquire) {
                            let delete_part = delete_part_on_cancel.load(Ordering::Acquire);
                            if delete_part {
                                let part = model_part_path(&manager.models_dir, id);
                                if part.exists() {
                                    let _ = fs::remove_file(&part);
                                }
                            }
                            map.remove(&id);
                            if !outcome.cancelled
                                || (delete_part && outcome.final_state.bytes_downloaded > 0)
                            {
                                emit_late_cancelled =
                                    Some(disk_model_state(&manager.models_dir, &worker_entry));
                            }
                        } else if outcome.final_state.phase == VoiceModelPhase::NotInstalled {
                            map.remove(&id);
                        }
                    }
                }
                if let Some(state) = emit_late_cancelled {
                    worker_emit(state);
                }
            }),
        );

        match spawn_result {
            Ok(()) => Ok(()),
            Err(err) => {
                let err_msg = format!("Could not start model download worker: {err}");
                let mut post_emit: Option<VoiceModelState> = None;
                let mut cancelled_emit: Option<VoiceModelState> = None;

                if let Ok(mut map) = self.active.lock() {
                    if let Some(active) = map.get_mut(&id) {
                        if active.run_id == run_id {
                            if active.cancel.load(Ordering::Acquire) {
                                let delete_part =
                                    active.delete_part_on_cancel.load(Ordering::Acquire);
                                if delete_part {
                                    let part = model_part_path(&self.models_dir, id);
                                    if part.exists() {
                                        let _ = fs::remove_file(&part);
                                    }
                                }
                                map.remove(&id);
                                cancelled_emit = Some(disk_model_state(&self.models_dir, &entry));
                            } else {
                                let existing_part_bytes =
                                    fs::metadata(model_part_path(&self.models_dir, id))
                                        .map(|m| m.len().min(entry.download_bytes))
                                        .unwrap_or(0);
                                let failed = failed_state(
                                    &entry,
                                    existing_part_bytes,
                                    VoiceModelErrorCode::Unknown,
                                    None,
                                    err_msg.clone(),
                                );
                                active.state = failed.clone();
                                post_emit = Some(failed);
                            }
                        }
                    }
                }

                if let Some(state) = cancelled_emit {
                    emit(state);
                    return Ok(());
                }

                if let Some(failed) = post_emit {
                    emit(failed);
                }
                Err(err_msg)
            }
        }
    }

    /// User-initiated cancel: abort any active download and remove `<id>.part`
    /// so startup auto-resume will NOT restart a download the person cancelled.
    pub fn cancel_download<F>(&self, id: VoiceModelId, emit: F)
    where
        F: Fn(VoiceModelState),
    {
        let immediate_state = if let Ok(mut map) = self.active.lock() {
            let mut had_inflight_worker = false;
            if let Some(active) = map.get(&id) {
                if matches!(
                    active.state.phase,
                    VoiceModelPhase::Downloading
                        | VoiceModelPhase::Checking
                        | VoiceModelPhase::Unpacking
                ) {
                    active.delete_part_on_cancel.store(true, Ordering::Release);
                    active.cancel.store(true, Ordering::Release);
                    had_inflight_worker = true;
                } else {
                    map.remove(&id);
                }
            }
            if had_inflight_worker {
                None
            } else {
                let part = model_part_path(&self.models_dir, id);
                if part.exists() {
                    let _ = fs::remove_file(&part);
                }
                Some(disk_model_state(&self.models_dir, &self.catalog_for(id)))
            }
        } else {
            None
        };
        if let Some(state) = immediate_state {
            emit(state);
        }
    }

    /// App-shutdown pause: signal active downloads to stop while preserving
    /// `<id>.part` on disk so the next startup automatically resumes them.
    pub fn pause_all_for_shutdown(&self) {
        if let Ok(map) = self.active.lock() {
            for active in map.values() {
                if matches!(
                    active.state.phase,
                    VoiceModelPhase::Downloading
                        | VoiceModelPhase::Checking
                        | VoiceModelPhase::Unpacking
                ) {
                    active.cancel.store(true, Ordering::Release);
                }
            }
        }
    }

    pub fn remove_model<F>(&self, id: VoiceModelId, emit: F) -> Result<(), String>
    where
        F: Fn(VoiceModelState),
    {
        let state = {
            let mut map = self
                .active
                .lock()
                .map_err(|_| "Voice model manager state poisoned".to_string())?;
            if let Some(active) = map.remove(&id) {
                active.delete_part_on_cancel.store(true, Ordering::Release);
                active.cancel.store(true, Ordering::Release);
            }
            let dir = model_dir(&self.models_dir, id);
            if dir.exists() {
                fs::remove_dir_all(&dir)
                    .map_err(|err| format!("Could not remove model folder: {err}"))?;
            }
            let part = model_part_path(&self.models_dir, id);
            if part.exists() {
                let _ = fs::remove_file(&part);
            }
            disk_model_state(&self.models_dir, &self.catalog_for(id))
        };
        emit(state);
        Ok(())
    }
}
