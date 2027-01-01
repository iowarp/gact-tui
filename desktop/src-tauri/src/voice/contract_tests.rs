//! Local contract tests for Desktop voice dictation:
//! - Interrupted HTTP Range resume, slow/throttled cancellation, SHA-256 mismatch,
//!   and path-traversal-safe `tar.bz2` extraction + `bpe.vocab` generation.
//! - ElevenLabs single-use token exchange & key-save invariants (never overwrite
//!   stored key without a valid nonempty token; distinguish provider quota codes
//!   including on HTTP 401 vs generic 429 throttling vs auth rejection).
//! - Wire serialization alignment (`VoiceProblem.message`, nullable `bytes_per_second`,
//!   and redacted `Debug` for tokens and PCM audio).
//! - `PcmResampler` mono downmix + anti-aliased resampling to 16 kHz s16le PCM.

use crate::voice::capture::{PcmResampler, CHUNK_SAMPLES};
use crate::voice::elevenlabs::{exchange_single_use_token, save_api_key_at, TokenExchangeError};
use crate::voice::engine::{
    compute_wait_action, replay_text_caught_up, strength_to_boost_score, StallKind, WaitAction,
};
use crate::voice::media::{
    select_resumable_live_indices, should_pause_session, should_resume_session, PlaybackSnapshot,
    PlaybackState,
};
use crate::voice::models::{
    download_and_install_entry, model_dir, model_part_path, ModelCatalogEntry, ModelManager,
    REQUIRED_MODEL_FILES,
};
use crate::voice::types::{
    ElevenlabsSaveKeyErrorCode, VoiceCaptureChunk, VoiceElevenlabsSaveKeyResponse,
    VoiceElevenlabsTokenResponse, VoiceModelErrorCode, VoiceModelId, VoiceModelPhase,
    VoiceModelState, VoiceProblem, VoiceProblemCode,
};
use bzip2::write::BzEncoder;
use bzip2::Compression;
use sha2::{Digest, Sha256};
use std::cell::Cell;
use std::f64::consts::PI;
use std::fs;
use std::io::{self, BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

fn temp_test_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let dir = std::env::temp_dir().join(format!(
        "clio-voice-contract-{tag}-{}-{nanos}",
        std::process::id()
    ));
    fs::create_dir_all(&dir).expect("create temp test dir");
    dir
}

/// Build a real `tar.bz2` archive containing the 4 Nemotron model files (plus an
/// optional extra member for testing filtering / traversal defense) and return
/// `(archive_bytes, sha256_hex)`.
fn build_synthetic_model_archive(extra_entry: Option<(&str, &[u8])>) -> (Vec<u8>, String) {
    let mut tar_buf = Vec::new();
    {
        let mut builder = tar::Builder::new(&mut tar_buf);
        let files: &[(&str, &[u8])] = &[
            (
                "nemotron-test/encoder.int8.onnx",
                b"FAKE_ENCODER_BYTES_0123456789",
            ),
            (
                "nemotron-test/decoder.int8.onnx",
                b"FAKE_DECODER_BYTES_0123456789",
            ),
            (
                "nemotron-test/joiner.int8.onnx",
                b"FAKE_JOINER_BYTES_0123456789",
            ),
            (
                "nemotron-test/tokens.txt",
                b"<blk> 0\n\xe2\x96\x81hello 1\n\xe2\x96\x81world 2\n",
            ),
            ("nemotron-test/README.md", b"ignored extra file"),
        ];
        for (name, data) in files {
            let mut header = tar::Header::new_gnu();
            header.set_size(data.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            builder.append_data(&mut header, name, *data).unwrap();
        }
        if let Some((name, data)) = extra_entry {
            let mut header = tar::Header::new_gnu();
            header.set_size(data.len() as u64);
            header.set_mode(0o644);
            header.set_cksum();
            builder.append_data(&mut header, name, data).unwrap();
        }
        builder.finish().unwrap();
    }

    let mut encoder = BzEncoder::new(Vec::new(), Compression::fast());
    encoder.write_all(&tar_buf).unwrap();
    let bz2 = encoder.finish().unwrap();
    let sha256 = hex::encode(Sha256::digest(&bz2));
    (bz2, sha256)
}

fn spawn_range_server(
    payload: Arc<Vec<u8>>,
    drop_first_after: Option<usize>,
    chunk_delay_ms: u64,
) -> (String, Arc<AtomicUsize>, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let requests = Arc::new(AtomicUsize::new(0));
    let req_clone = Arc::clone(&requests);

    let handle = thread::spawn(move || {
        // Serve up to 3 connections (initial + resume + safety margin).
        let _ = listener.set_nonblocking(false);
        for _ in 0..3 {
            let Ok((mut stream, _)) = listener.accept() else {
                break;
            };
            let req_no = req_clone.fetch_add(1, Ordering::SeqCst);
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut range_start: Option<usize> = None;
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                    break;
                }
                let lower = line.to_ascii_lowercase();
                if let Some(rest) = lower.strip_prefix("range: bytes=") {
                    if let Some((start_str, _)) = rest.trim().split_once('-') {
                        range_start = start_str.parse::<usize>().ok();
                    }
                }
            }

            let total = payload.len();
            let start = range_start.unwrap_or(0).min(total);
            let slice = &payload[start..];

            let header = if range_start.is_some() && start > 0 {
                format!(
                    "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {}-{}/{}\r\nConnection: close\r\n\r\n",
                    slice.len(),
                    start,
                    total.saturating_sub(1),
                    total
                )
            } else {
                format!(
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n",
                    total
                )
            };
            if stream.write_all(header.as_bytes()).is_err() {
                continue;
            }

            let limit = if req_no == 0 {
                drop_first_after.unwrap_or(slice.len()).min(slice.len())
            } else {
                slice.len()
            };

            let mut sent = 0;
            while sent < limit {
                let end = (sent + 128).min(limit);
                if stream.write_all(&slice[sent..end]).is_err() {
                    break;
                }
                let _ = stream.flush();
                sent = end;
                if chunk_delay_ms > 0 {
                    thread::sleep(Duration::from_millis(chunk_delay_ms));
                }
            }
            // Abruptly close socket when simulating an interrupted transfer.
            drop(stream);
            if req_no >= 1 || drop_first_after.is_none() {
                break;
            }
        }
    });

    (format!("http://{addr}/model.tar.bz2"), requests, handle)
}

#[test]
fn interrupted_download_resumes_via_http_range_and_extracts_with_bpe_vocab() {
    let (archive, sha256) = build_synthetic_model_archive(None);
    let cut_point = archive.len() / 2;
    let (url, requests, server) = spawn_range_server(Arc::new(archive.clone()), Some(cut_point), 0);

    let root = temp_test_dir("resume");
    let entry = ModelCatalogEntry {
        id: VoiceModelId::En,
        url,
        download_bytes: archive.len() as u64,
        unpacked_bytes: 1024,
        sha256,
    };

    // Attempt 1: server drops mid-body -> NetworkInterrupted, `.part` retained.
    let cancel1 = AtomicBool::new(false);
    let mut phases1 = Vec::new();
    let out1 = download_and_install_entry(&root, &entry, &cancel1, Some(1024 * 1024 * 1024), |s| {
        phases1.push(s)
    });
    assert!(!out1.cancelled);
    assert_eq!(out1.final_state.phase, VoiceModelPhase::Failed);
    assert_eq!(
        out1.final_state.error_code,
        Some(VoiceModelErrorCode::NetworkInterrupted)
    );
    let part_path = model_part_path(&root, VoiceModelId::En);
    assert!(part_path.is_file(), ".part file must remain for resume");
    let partial_len = fs::metadata(&part_path).unwrap().len();
    assert!(partial_len > 0 && partial_len < archive.len() as u64);

    // Attempt 2: resumes with HTTP Range 206, verifies SHA-256, extracts, builds bpe.vocab.
    let cancel2 = AtomicBool::new(false);
    let mut phases2 = Vec::new();
    let out2 = download_and_install_entry(&root, &entry, &cancel2, Some(1024 * 1024 * 1024), |s| {
        phases2.push(s)
    });
    assert_eq!(
        out2.final_state.phase,
        VoiceModelPhase::Ready,
        "resume install failed: {:?}",
        out2.final_state
    );
    assert!(requests.load(Ordering::SeqCst) >= 2);
    assert!(
        !part_path.exists(),
        ".part file must be removed after install"
    );

    let installed = root.join("en");
    for req in REQUIRED_MODEL_FILES {
        assert!(installed.join(req).is_file(), "missing {req}");
    }
    assert!(
        !installed.join("README.md").exists(),
        "non-required archive files must not be extracted"
    );
    let bpe = fs::read_to_string(installed.join("bpe.vocab")).unwrap();
    assert!(bpe.contains("\u{2581}hello\t-2"));
    assert!(bpe.contains("\u{2581}world\t-3"));
    assert!(!bpe.contains("<blk>"));

    let _ = server.join();
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn startup_auto_resumes_interrupted_part_but_not_user_cancelled_download() {
    let (archive, sha256) = build_synthetic_model_archive(None);
    let cut_point = archive.len() / 2;
    let (url, requests, server) = spawn_range_server(Arc::new(archive.clone()), Some(cut_point), 0);

    let storage_root = temp_test_dir("auto-resume");
    let entry = ModelCatalogEntry {
        id: VoiceModelId::En,
        url: url.clone(),
        download_bytes: archive.len() as u64,
        unpacked_bytes: 1024,
        sha256: sha256.clone(),
    };

    // Simulate an interrupted download leaving `<storage_root>/voice/models/en.part`.
    let manager1 = Arc::new(ModelManager::new_with_catalog(
        &storage_root,
        vec![entry.clone()],
    ));
    let cancel = AtomicBool::new(false);
    let out1 = download_and_install_entry(
        manager1.models_dir(),
        &entry,
        &cancel,
        Some(1024 * 1024 * 1024),
        |_| {},
    );
    assert_eq!(out1.final_state.phase, VoiceModelPhase::Failed);
    let part_path = model_part_path(manager1.models_dir(), VoiceModelId::En);
    assert!(part_path.is_file());

    // A fresh manager on next startup automatically resumes `en.part` to Ready.
    let manager2 = Arc::new(ModelManager::new_with_catalog(
        &storage_root,
        vec![entry.clone()],
    ));
    let (done_tx, done_rx) = std::sync::mpsc::channel();
    manager2.launch_prepared_downloads(manager2.prepare_interrupted_downloads(), move |state| {
        if matches!(
            state.phase,
            VoiceModelPhase::Ready | VoiceModelPhase::Failed
        ) {
            let _ = done_tx.send(state);
        }
    });
    let resumed = done_rx
        .recv_timeout(Duration::from_secs(10))
        .expect("startup auto-resume finishes");
    assert_eq!(resumed.phase, VoiceModelPhase::Ready);
    assert!(requests.load(Ordering::SeqCst) >= 2);
    assert!(!part_path.exists());
    let _ = server.join();

    // User cancellation must delete `.part` so next startup does NOT auto-resume it.
    let cancel_root = temp_test_dir("cancel-no-resume");
    let cancel_entry = ModelCatalogEntry {
        id: VoiceModelId::Ml,
        url: "http://127.0.0.1:1/must-not-be-called".to_string(),
        download_bytes: archive.len() as u64,
        unpacked_bytes: 1024,
        sha256,
    };
    let manager_cancel = Arc::new(ModelManager::new_with_catalog(
        &cancel_root,
        vec![cancel_entry.clone()],
    ));
    fs::create_dir_all(manager_cancel.models_dir()).unwrap();
    let ml_part = model_part_path(manager_cancel.models_dir(), VoiceModelId::Ml);
    fs::write(&ml_part, &archive[..cut_point]).unwrap();
    assert!(ml_part.is_file());

    let cancelled_state = Cell::new(None);
    manager_cancel
        .cancel_download(VoiceModelId::Ml, |s| cancelled_state.set(Some(s)))
        .expect("cancel_download succeeds");
    assert_eq!(
        cancelled_state.take().expect("emitted cancel state").phase,
        VoiceModelPhase::NotInstalled
    );
    assert!(
        !ml_part.exists(),
        "user cancel must remove .part so startup does not resume it"
    );

    let manager_after_cancel = Arc::new(ModelManager::new_with_catalog(
        &cancel_root,
        vec![cancel_entry],
    ));
    let resumed_any = Arc::new(AtomicBool::new(false));
    let resumed_flag = Arc::clone(&resumed_any);
    manager_after_cancel.launch_prepared_downloads(manager_after_cancel.prepare_interrupted_downloads(), move |_| {
        resumed_flag.store(true, Ordering::SeqCst);
    });
    assert!(
        !resumed_any.load(Ordering::SeqCst),
        "cancelled download must not be auto-resumed on startup"
    );

    let _ = fs::remove_dir_all(&storage_root);
    let _ = fs::remove_dir_all(&cancel_root);
}

#[test]
fn installed_model_dir_propagates_bpe_vocab_creation_failure() {
    let storage_root = temp_test_dir("bpe-fail");
    let manager = ModelManager::new(&storage_root);
    let dir = model_dir(manager.models_dir(), VoiceModelId::En);
    fs::create_dir_all(&dir).unwrap();
    for file in REQUIRED_MODEL_FILES {
        fs::write(dir.join(file), b"<unk> 0\n\xe2\x96\x81th 1\n").unwrap();
    }
    // Block `bpe.vocab` with a directory so writing/renaming into `bpe.vocab` fails.
    fs::create_dir(dir.join("bpe.vocab")).unwrap();

    let res = manager.installed_model_dir(VoiceModelId::En);
    assert!(
        res.is_err(),
        "bpe.vocab creation failure must propagate instead of silently disabling hotwords"
    );

    let _ = fs::remove_dir_all(&storage_root);
}

#[test]
fn slow_download_cancel_preserves_partial_file() {
    let (archive, sha256) = build_synthetic_model_archive(None);
    let (url, _requests, server) = spawn_range_server(Arc::new(archive.clone()), None, 250);

    let root = temp_test_dir("slow-cancel");
    let entry = ModelCatalogEntry {
        id: VoiceModelId::En,
        url,
        download_bytes: archive.len() as u64,
        unpacked_bytes: 1024,
        sha256,
    };

    let cancel = Arc::new(AtomicBool::new(false));
    let cancel_trigger = Arc::clone(&cancel);
    // Cancel once the first chunk is on disk. The archive is only a few chunks long,
    // so a fixed delay can let the whole download finish before the cancel.
    let watched_part = model_part_path(&root, VoiceModelId::En);
    let canceller = thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline
            && fs::metadata(&watched_part).map_or(0, |part| part.len()) == 0
        {
            thread::sleep(Duration::from_millis(5));
        }
        cancel_trigger.store(true, Ordering::SeqCst);
    });

    let mut last_state: Option<VoiceModelState> = None;
    let out = download_and_install_entry(&root, &entry, &cancel, Some(1024 * 1024 * 1024), |s| {
        last_state = Some(s)
    });
    assert!(out.cancelled, "cancel exits cleanly");
    assert_eq!(
        last_state.expect("emitted state").phase,
        VoiceModelPhase::NotInstalled
    );
    let kept = fs::metadata(model_part_path(&root, VoiceModelId::En))
        .expect("cancelled download must retain .part for resume")
        .len();
    assert!(
        kept > 0 && kept < archive.len() as u64,
        "the retained .part holds the part received before the cancel, got {kept} bytes"
    );

    canceller.join().unwrap();
    let _ = server.join();
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn corrupt_download_deletes_part_and_reports_checksum_mismatch() {
    let (archive, _real_sha) = build_synthetic_model_archive(None);
    let (url, _requests, server) = spawn_range_server(Arc::new(archive.clone()), None, 0);

    let root = temp_test_dir("corrupt");
    let entry = ModelCatalogEntry {
        id: VoiceModelId::Ml,
        url,
        download_bytes: archive.len() as u64,
        unpacked_bytes: 1024,
        sha256: "0000000000000000000000000000000000000000000000000000000000000000".to_string(),
    };

    let cancel = AtomicBool::new(false);
    let mut last_state = None;
    let out = download_and_install_entry(&root, &entry, &cancel, Some(1024 * 1024 * 1024), |s| {
        last_state = Some(s)
    });
    assert!(!out.cancelled);
    let state = last_state.expect("emitted failure");
    assert_eq!(state.phase, VoiceModelPhase::Failed);
    assert_eq!(
        state.error_code,
        Some(VoiceModelErrorCode::ChecksumMismatch)
    );
    assert!(
        !model_part_path(&root, VoiceModelId::Ml).exists(),
        "corrupt .part must be deleted immediately"
    );

    let _ = server.join();
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn insufficient_space_reports_required_bytes_before_downloading() {
    let root = temp_test_dir("low-space");
    let entry = ModelCatalogEntry {
        id: VoiceModelId::En,
        url: "http://127.0.0.1:1/never-reached".to_string(),
        download_bytes: 500_000_000,
        unpacked_bytes: 600_000_000,
        sha256: "unused".to_string(),
    };

    let cancel = AtomicBool::new(false);
    let out = download_and_install_entry(&root, &entry, &cancel, Some(10_000), |_| {});
    assert_eq!(out.final_state.phase, VoiceModelPhase::Failed);
    assert_eq!(
        out.final_state.error_code,
        Some(VoiceModelErrorCode::InsufficientSpace)
    );
    assert!(out.final_state.required_bytes.unwrap_or(0) >= 1_100_000_000);
    let _ = fs::remove_dir_all(&root);
}

fn spawn_single_http_response(status: &str, body: &str) -> (String, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let addr = listener.local_addr().unwrap();
    let status = status.to_string();
    let body = body.to_string();

    let handle = thread::spawn(move || {
        if let Ok((mut stream, _)) = listener.accept() {
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            loop {
                let mut line = String::new();
                if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" {
                    break;
                }
            }
            let resp = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(resp.as_bytes());
            let _ = stream.flush();
        }
    });

    (
        format!("http://{addr}/v1/single-use-token/realtime_scribe"),
        handle,
    )
}

#[test]
fn elevenlabs_quota_and_throttling_never_overwrite_stored_key() {
    // 1. Generic 429 rate-limit must map to Unreachable and NEVER persist key.
    let (url, h) = spawn_single_http_response(
        "429 Too Many Requests",
        r#"{"detail":{"status":"rate_limit_exceeded","message":"Slow down"}}"#,
    );
    let mut persisted = false;
    let res = save_api_key_at(&url, "sk_test_dummy", |_| {
        persisted = true;
        Ok(())
    })
    .unwrap();
    assert!(!persisted, "429 throttling must not overwrite stored key");
    assert!(matches!(
        res,
        VoiceElevenlabsSaveKeyResponse::Err {
            ok: false,
            code: ElevenlabsSaveKeyErrorCode::Unreachable,
            ..
        }
    ));
    let _ = h.join();

    // 2. HTTP 401 with provider quota_exceeded code must classify as QuotaExceeded
    //    and NEVER overwrite stored key.
    let (url, h) = spawn_single_http_response(
        "401 Unauthorized",
        r#"{"detail":{"status":"quota_exceeded","message":"No credits left"}}"#,
    );
    let mut persisted = false;
    let res = save_api_key_at(&url, "sk_test_dummy", |_| {
        persisted = true;
        Ok(())
    })
    .unwrap();
    assert!(!persisted, "quota_exceeded must not overwrite stored key");
    assert!(matches!(
        res,
        VoiceElevenlabsSaveKeyResponse::Err {
            ok: false,
            code: ElevenlabsSaveKeyErrorCode::QuotaExceeded,
            ..
        }
    ));
    let _ = h.join();

    // 3. HTTP 401 with invalid_api_key classifies as KeyRejected.
    let (url, h) = spawn_single_http_response(
        "401 Unauthorized",
        r#"{"detail":{"status":"invalid_api_key","message":"Invalid key"}}"#,
    );
    assert_eq!(
        exchange_single_use_token(&url, "sk_bad"),
        Err(TokenExchangeError::KeyRejected)
    );
    let _ = h.join();

    // 4. HTTP 200 with empty token must NOT overwrite stored key.
    let (url, h) = spawn_single_http_response("200 OK", r#"{"token":"   "}"#);
    let mut persisted = false;
    let res = save_api_key_at(&url, "sk_test_dummy", |_| {
        persisted = true;
        Ok(())
    })
    .unwrap();
    assert!(!persisted, "empty token must not overwrite stored key");
    assert!(matches!(
        res,
        VoiceElevenlabsSaveKeyResponse::Err {
            ok: false,
            code: ElevenlabsSaveKeyErrorCode::Unreachable,
            ..
        }
    ));
    let _ = h.join();

    // 5. HTTP 200 with valid nonempty token persists key and returns ok: true.
    let (url, h) = spawn_single_http_response("200 OK", r#"{"token":"sut_valid_12345"}"#);
    let mut saved_value = String::new();
    let res = save_api_key_at(&url, "sk_valid_dummy", |k| {
        saved_value = k.to_string();
        Ok(())
    })
    .unwrap();
    assert_eq!(saved_value, "sk_valid_dummy");
    assert!(matches!(
        res,
        VoiceElevenlabsSaveKeyResponse::Ok { ok: true }
    ));
    let _ = h.join();
}

#[test]
fn wire_shapes_and_debug_redaction_match_contract() {
    // VoiceProblem serializes `message`, not `detail`.
    let problem = VoiceProblem::with_message(VoiceProblemCode::HelperStopped, "engine exited");
    let json = serde_json::to_value(&problem).unwrap();
    assert_eq!(json["code"], "helper_stopped");
    assert_eq!(json["message"], "engine exited");
    assert!(json.get("detail").is_none());

    // Debug output must never leak tokens or raw PCM base64 audio.
    let token_resp = VoiceElevenlabsTokenResponse::ok("SUPER_SECRET_TOKEN_XYZ".to_string());
    let token_dbg = format!("{token_resp:?}");
    assert!(!token_dbg.contains("SUPER_SECRET_TOKEN_XYZ"));

    let audio_chunk = VoiceCaptureChunk::Audio {
        pcm16_base64: "RAW_AUDIO_BASE64_PAYLOAD".to_string(),
        level: 0.4,
    };
    let audio_dbg = format!("{audio_chunk:?}");
    assert!(!audio_dbg.contains("RAW_AUDIO_BASE64_PAYLOAD"));
}

#[test]
fn resampler_downmixes_and_attenuates_above_nyquist() {
    // 48 kHz stereo -> 16 kHz mono: 1 second of 1 kHz sine should produce 10 chunks
    // (16000 samples) with strong RMS energy.
    let mut resampler = PcmResampler::new(48_000, 2);
    let mut interleaved = Vec::with_capacity(48_000 * 2);
    for i in 0..48_000 {
        let s = (2.0 * PI * 1000.0 * (i as f64) / 48_000.0).sin() as f32 * 0.5;
        interleaved.push(s);
        interleaved.push(s);
    }
    let mut chunks = Vec::new();
    resampler.push_interleaved_f32(&interleaved, |pcm, level| chunks.push((pcm, level)));
    assert_eq!(chunks.len(), 10);
    assert_eq!(chunks[0].0.len(), CHUNK_SAMPLES);
    assert!(
        chunks[5].1 > 0.4,
        "1 kHz speech-band tone should pass cleanly"
    );

    // 14 kHz tone at 48 kHz (above 8 kHz Nyquist for 16 kHz) must be strongly attenuated.
    let mut alias_resampler = PcmResampler::new(48_000, 1);
    let mut high_tone = Vec::with_capacity(48_000);
    for i in 0..48_000 {
        let s = (2.0 * PI * 14_000.0 * (i as f64) / 48_000.0).sin() as f32 * 0.5;
        high_tone.push(s);
    }
    let mut alias_chunks = Vec::new();
    alias_resampler.push_interleaved_f32(&high_tone, |pcm, level| alias_chunks.push((pcm, level)));
    let max_abs_high: i32 = alias_chunks[5]
        .0
        .iter()
        .map(|&s| i32::from(s).abs())
        .max()
        .unwrap_or(0);
    let max_abs_pass: i32 = chunks[5]
        .0
        .iter()
        .map(|&s| i32::from(s).abs())
        .max()
        .unwrap_or(0);
    assert!(
        max_abs_high * 4 < max_abs_pass,
        "anti-aliasing low-pass must attenuate 14 kHz tone well below 1 kHz tone ({max_abs_high} vs {max_abs_pass})"
    );
}

#[test]
fn resampler_flush_delivers_final_partial_tail_samples() {
    // 16 kHz mono: push 400 samples (< CHUNK_SAMPLES = 1600) so nothing emits
    // yet, then flush() and confirm all 400 tail samples are delivered.
    let mut resampler = PcmResampler::new(16_000, 1);
    let tail_in: Vec<f32> = (0..400)
        .map(|i| if i % 2 == 0 { 0.25 } else { -0.25 })
        .collect();
    let mut chunks = Vec::new();
    resampler.push_interleaved_f32(&tail_in, |pcm, level| chunks.push((pcm, level)));
    assert!(
        chunks.is_empty(),
        "sub-chunk input stays buffered until flush"
    );

    resampler.flush(|pcm, level| chunks.push((pcm, level)));
    assert_eq!(chunks.len(), 1);
    assert_eq!(chunks[0].0.len(), 400);
    assert!(chunks[0].1 > 0.0);

    // Flushing again with empty buffer emits nothing.
    resampler.flush(|pcm, level| chunks.push((pcm, level)));
    assert_eq!(chunks.len(), 1);
}

#[test]
fn boost_strength_and_replay_regression_guard_match_plan() {
    assert_eq!(strength_to_boost_score(0), 0.0);
    assert_eq!(strength_to_boost_score(1), 1.0);
    assert_eq!(strength_to_boost_score(2), 2.0);
    assert_eq!(strength_to_boost_score(3), 3.0);

    // Empty floor always passes.
    assert!(replay_text_caught_up("hello", ""));
    // Shorter prefix during restart replay must not overwrite already-shown text.
    assert!(!replay_text_caught_up("hello", "hello world from clio"));
    // Once replay reaches or exceeds prior length, updates resume.
    assert!(replay_text_caught_up(
        "hello world from clio",
        "hello world from clio"
    ));
    assert!(replay_text_caught_up(
        "hello world from clio desktop",
        "hello world from clio"
    ));
}

#[test]
fn engine_wait_action_handles_write_stall_without_false_timeouts_on_healthy_speech() {
    let now = Instant::now();

    // Long healthy speech: helper is ready, active utterance running, no pending writes ->
    // wait indefinitely (no false timeout no matter how long the utterance runs).
    assert_eq!(
        compute_wait_action(
            now,
            true,
            false,
            true,
            true,
            Some(now),
            0,
            None,
            Some(now),
            None
        ),
        WaitAction::Block
    );

    // Frame queued in writer channel but writer has not marked active_write_started yet ->
    // short poll so we never sleep forever missing a stalled write.
    assert!(matches!(
        compute_wait_action(
            now,
            true,
            false,
            true,
            true,
            Some(now),
            1,
            None,
            Some(now),
            None
        ),
        WaitAction::Poll(_)
    ));

    // Writer blocked inside write_all -> bounded WriteStall watchdog fires even while active.
    assert!(matches!(
        compute_wait_action(
            now,
            true,
            false,
            true,
            true,
            Some(now),
            2,
            Some(now),
            Some(now),
            None
        ),
        WaitAction::Stall {
            kind: StallKind::WriteStall,
            ..
        }
    ));

    // After Finish has sent TAG_END, while TAG_END is still writing, WriteStall leads;
    // once all writes drain (pending_writes == 0), FinishStall guards helper Done reply.
    assert!(matches!(
        compute_wait_action(
            now,
            true,
            true,
            true,
            true,
            Some(now),
            1,
            Some(now),
            Some(now),
            None
        ),
        WaitAction::Stall {
            kind: StallKind::WriteStall,
            ..
        }
    ));
    assert!(matches!(
        compute_wait_action(
            now,
            true,
            true,
            true,
            true,
            Some(now),
            0,
            None,
            Some(now),
            None
        ),
        WaitAction::Stall {
            kind: StallKind::FinishStall,
            ..
        }
    ));

    // Model still loading without pending writes -> LoadStall guards Ready reply.
    assert!(matches!(
        compute_wait_action(
            now,
            true,
            false,
            true,
            false,
            Some(now),
            0,
            None,
            Some(now),
            None
        ),
        WaitAction::Stall {
            kind: StallKind::LoadStall,
            ..
        }
    ));
}

#[test]
fn v16_media_resumes_only_exact_paused_eligible_sessions() {
    #[derive(Clone, Debug)]
    struct FakeSession {
        com_id: u64,
        _app_id: &'static str,
        snapshot: Option<PlaybackSnapshot>,
    }

    let paused_playable = Some(PlaybackSnapshot {
        status: PlaybackState::Paused,
        is_pause_enabled: false,
        is_play_enabled: true,
    });
    let playing_pausable = Some(PlaybackSnapshot {
        status: PlaybackState::Playing,
        is_pause_enabled: true,
        is_play_enabled: false,
    });

    assert!(should_pause_session(playing_pausable));
    assert!(!should_pause_session(paused_playable));
    assert!(!should_pause_session(Some(PlaybackSnapshot {
        status: PlaybackState::Playing,
        is_pause_enabled: false,
        is_play_enabled: false,
    })));
    assert!(!should_pause_session(None));

    assert!(should_resume_session(true, paused_playable));
    assert!(!should_resume_session(false, paused_playable));
    assert!(!should_resume_session(true, playing_pausable));
    assert!(!should_resume_session(
        true,
        Some(PlaybackSnapshot {
            status: PlaybackState::Paused,
            is_pause_enabled: false,
            is_play_enabled: false,
        })
    ));
    for state in [
        PlaybackState::Closed,
        PlaybackState::Opened,
        PlaybackState::Changing,
        PlaybackState::Stopped,
        PlaybackState::Playing,
        PlaybackState::Other,
    ] {
        assert!(!should_resume_session(
            true,
            Some(PlaybackSnapshot {
                status: state,
                is_pause_enabled: true,
                is_play_enabled: true,
            })
        ));
    }

    // CLIO paused Chrome tab 1 (com_id 101), Chrome tab 2 (com_id 102) was already paused
    // (never tracked), Spotify session (com_id 201) was paused by CLIO then removed,
    // VLC session (com_id 301) was paused by CLIO then manually resumed by user,
    // Edge session (com_id 401) was paused by CLIO then stopped,
    // Firefox session (com_id 501) was paused by CLIO then play control disabled.
    let tracked = vec![
        FakeSession {
            com_id: 101,
            _app_id: "Chrome",
            snapshot: paused_playable,
        },
        FakeSession {
            com_id: 201,
            _app_id: "Spotify",
            snapshot: paused_playable,
        },
        FakeSession {
            com_id: 301,
            _app_id: "VLC",
            snapshot: paused_playable,
        },
        FakeSession {
            com_id: 401,
            _app_id: "Edge",
            snapshot: paused_playable,
        },
        FakeSession {
            com_id: 501,
            _app_id: "Firefox",
            snapshot: paused_playable,
        },
    ];

    let live = vec![
        // Unrelated already-paused tab from the SAME app ("Chrome"): must NOT resume.
        FakeSession {
            com_id: 102,
            _app_id: "Chrome",
            snapshot: paused_playable,
        },
        // Exact Chrome tab CLIO paused, still Paused and play-enabled: MUST resume.
        FakeSession {
            com_id: 101,
            _app_id: "Chrome",
            snapshot: paused_playable,
        },
        // Replacement Spotify session with same app_id ("Spotify") but new com_id: must NOT resume.
        FakeSession {
            com_id: 202,
            _app_id: "Spotify",
            snapshot: paused_playable,
        },
        // Already playing VLC session: must NOT resume.
        FakeSession {
            com_id: 301,
            _app_id: "VLC",
            snapshot: playing_pausable,
        },
        // Stopped Edge session: must NOT resume.
        FakeSession {
            com_id: 401,
            _app_id: "Edge",
            snapshot: Some(PlaybackSnapshot {
                status: PlaybackState::Stopped,
                is_pause_enabled: false,
                is_play_enabled: true,
            }),
        },
        // Ineligible Firefox session (play control disabled): must NOT resume.
        FakeSession {
            com_id: 501,
            _app_id: "Firefox",
            snapshot: Some(PlaybackSnapshot {
                status: PlaybackState::Paused,
                is_pause_enabled: false,
                is_play_enabled: false,
            }),
        },
    ];

    let resumable =
        select_resumable_live_indices(&tracked, &live, |a, b| a.com_id == b.com_id, |s| s.snapshot);
    assert_eq!(resumable, vec![1]);
}

#[test]
fn models_spawn_failure_clears_busy_preserves_part_and_allows_retry_and_cancel() {
    let dir = temp_test_dir("spawn-failure");
    let entry = ModelCatalogEntry {
        id: VoiceModelId::En,
        url: "http://127.0.0.1:1/unused.tar.bz2".to_string(),
        download_bytes: 1024,
        unpacked_bytes: 2048,
        sha256: "0".repeat(64),
    };
    let manager = Arc::new(ModelManager::new_with_catalog(&dir, vec![entry]));
    fs::create_dir_all(manager.models_dir()).expect("create models dir");

    // Seed a resumable .part file that must be preserved across a spawn failure.
    let part_path = model_part_path(manager.models_dir(), VoiceModelId::En);
    let partial_payload = b"partial-resumable-bytes";
    fs::write(&part_path, partial_payload).expect("seed part file");

    let events: Arc<Mutex<Vec<VoiceModelState>>> = Arc::new(Mutex::new(Vec::new()));
    let events_for_run1 = Arc::clone(&events);
    let err = manager
        .start_download_with_spawner(
            VoiceModelId::En,
            move |state| events_for_run1.lock().unwrap().push(state),
            |_name, _work| Err(io::Error::new(io::ErrorKind::WouldBlock, "thread limit")),
        )
        .expect_err("spawn failure must be surfaced");
    assert!(err.contains("thread limit"));

    // Emitted Downloading then Failed with preserved bytes_downloaded.
    let recorded = events.lock().unwrap().clone();
    assert_eq!(recorded.len(), 2);
    assert_eq!(recorded[0].phase, VoiceModelPhase::Downloading);
    assert_eq!(recorded[1].phase, VoiceModelPhase::Failed);
    assert_eq!(recorded[1].error_code, Some(VoiceModelErrorCode::Unknown));
    assert_eq!(recorded[1].bytes_downloaded, partial_payload.len() as u64);

    // Status reflects Failed (not stuck Downloading), and .part is intact on disk.
    let status = manager
        .status_all()
        .into_iter()
        .find(|s| s.id == VoiceModelId::En)
        .expect("en status");
    assert_eq!(status.phase, VoiceModelPhase::Failed);
    assert_eq!(
        fs::read(&part_path).expect("part preserved"),
        partial_payload
    );

    // Retry is NOT blocked after spawn failure.
    let retry_spawned = Arc::new(AtomicBool::new(false));
    let retry_spawned_clone = Arc::clone(&retry_spawned);
    manager
        .start_download_with_spawner(
            VoiceModelId::En,
            |_| {},
            move |_name, _work| {
                retry_spawned_clone.store(true, Ordering::SeqCst);
                Ok(())
            },
        )
        .expect("retry after spawn failure must proceed");
    assert!(retry_spawned.load(Ordering::SeqCst));

    // Simulate another spawn failure, then verify cancel_download clears it immediately
    // without waiting on a nonexistent worker.
    let _ = manager.remove_model(VoiceModelId::En, |_| {});
    fs::write(&part_path, partial_payload).expect("re-seed part");
    let _ = manager.start_download_with_spawner(
        VoiceModelId::En,
        |_| {},
        |_name, _work| Err(io::Error::new(io::ErrorKind::WouldBlock, "thread limit")),
    );
    let cancel_events: Arc<Mutex<Vec<VoiceModelState>>> = Arc::new(Mutex::new(Vec::new()));
    let cancel_events_clone = Arc::clone(&cancel_events);
    manager
        .cancel_download(VoiceModelId::En, move |state| {
            cancel_events_clone.lock().unwrap().push(state);
        })
        .expect("cancel_download succeeds");
    let cancelled = cancel_events.lock().unwrap().clone();
    assert_eq!(cancelled.len(), 1);
    assert_eq!(cancelled[0].phase, VoiceModelPhase::NotInstalled);
    assert!(!part_path.exists());

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn models_spawn_failure_clears_only_own_run_and_handles_concurrent_cancel() {
    let dir = temp_test_dir("spawn-failure-races");
    let entry = ModelCatalogEntry {
        id: VoiceModelId::En,
        url: "http://127.0.0.1:1/unused.tar.bz2".to_string(),
        download_bytes: 1024,
        unpacked_bytes: 2048,
        sha256: "0".repeat(64),
    };
    let manager = Arc::new(ModelManager::new_with_catalog(&dir, vec![entry]));
    fs::create_dir_all(manager.models_dir()).expect("create models dir");
    let part_path = model_part_path(manager.models_dir(), VoiceModelId::En);
    fs::write(&part_path, b"resumable").expect("seed part");

    // Case 1: Run 1 is replaced by Run 2 before Run 1's spawner returns Err.
    // Run 1's cleanup must NOT overwrite Run 2's Downloading state or emit stale Failed.
    let run1_events: Arc<Mutex<Vec<VoiceModelState>>> = Arc::new(Mutex::new(Vec::new()));
    let run1_events_clone = Arc::clone(&run1_events);
    let manager_in_spawner = Arc::clone(&manager);
    let err = manager
        .start_download_with_spawner(
            VoiceModelId::En,
            move |state| run1_events_clone.lock().unwrap().push(state),
            move |_name, _work| {
                // Remove Run 1 and start Run 2 (leaves Run 2 in Downloading).
                let _ = manager_in_spawner.remove_model(VoiceModelId::En, |_| {});
                manager_in_spawner
                    .start_download_with_spawner(VoiceModelId::En, |_| {}, |_, _| Ok(()))
                    .expect("run 2 starts");
                Err(io::Error::new(
                    io::ErrorKind::WouldBlock,
                    "run1 spawn failed",
                ))
            },
        )
        .expect_err("run 1 spawn error returned");
    assert!(err.contains("run1 spawn failed"));
    assert_eq!(run1_events.lock().unwrap().len(), 1); // only Run 1's initial Downloading
    let status = manager
        .status_all()
        .into_iter()
        .find(|s| s.id == VoiceModelId::En)
        .expect("en status");
    assert_eq!(status.phase, VoiceModelPhase::Downloading);

    // Case 2: Concurrent cancel_download fires while Run 3's spawn fails.
    // Cleanup must remove Run 3, delete .part, and emit NotInstalled so cancel never hangs.
    let _ = manager.remove_model(VoiceModelId::En, |_| {});
    fs::write(&part_path, b"resumable").expect("re-seed part");
    let run3_events: Arc<Mutex<Vec<VoiceModelState>>> = Arc::new(Mutex::new(Vec::new()));
    let run3_events_clone = Arc::clone(&run3_events);
    let manager_for_cancel = Arc::clone(&manager);
    manager
        .start_download_with_spawner(
            VoiceModelId::En,
            move |state| run3_events_clone.lock().unwrap().push(state),
            move |_name, _work| {
                manager_for_cancel
                    .cancel_download(VoiceModelId::En, |_| {})
                    .expect("cancel_download succeeds");
                Err(io::Error::new(
                    io::ErrorKind::WouldBlock,
                    "run3 spawn failed",
                ))
            },
        )
        .expect("concurrently cancelled run completes cleanly");
    let run3_recorded = run3_events.lock().unwrap().clone();
    assert_eq!(run3_recorded.len(), 2);
    assert_eq!(run3_recorded[0].phase, VoiceModelPhase::Downloading);
    assert_eq!(run3_recorded[1].phase, VoiceModelPhase::NotInstalled);
    assert!(!part_path.exists());
    let status_after_cancel = manager
        .status_all()
        .into_iter()
        .find(|s| s.id == VoiceModelId::En)
        .expect("en status");
    assert_eq!(status_after_cancel.phase, VoiceModelPhase::NotInstalled);

    let _ = fs::remove_dir_all(&dir);
}
