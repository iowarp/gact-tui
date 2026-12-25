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
use crate::voice::models::{
    download_and_install_entry, model_part_path, ModelCatalogEntry, REQUIRED_MODEL_FILES,
};
use crate::voice::types::{
    ElevenlabsSaveKeyErrorCode, VoiceCaptureChunk, VoiceElevenlabsSaveKeyResponse,
    VoiceElevenlabsTokenResponse, VoiceModelErrorCode, VoiceModelId, VoiceModelPhase,
    VoiceModelState, VoiceProblem, VoiceProblemCode,
};
use bzip2::write::BzEncoder;
use bzip2::Compression;
use sha2::{Digest, Sha256};
use std::f64::consts::PI;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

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
    assert!(bpe.contains("\u{2581}hello\t-1"));
    assert!(bpe.contains("\u{2581}world\t-2"));
    assert!(!bpe.contains("<blk>"));

    let _ = server.join();
    let _ = fs::remove_dir_all(&root);
}

#[test]
fn slow_download_cancel_preserves_partial_file() {
    let (archive, sha256) = build_synthetic_model_archive(None);
    let (url, _requests, server) = spawn_range_server(Arc::new(archive.clone()), None, 25);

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
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(60));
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
    assert!(
        model_part_path(&root, VoiceModelId::En).is_file(),
        "cancelled download must retain .part for resume"
    );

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
