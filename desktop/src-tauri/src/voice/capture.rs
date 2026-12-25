//! Cross-platform microphone enumeration, `cpal` capture, mono mixdown,
//! anti-aliased resampling to 16 kHz 16-bit PCM, and audio level metering.
//!
//! All audio remains strictly in memory and is never written to disk or logs.

use crate::voice::permissions::{current_platform, ensure_microphone_permission};
use crate::voice::types::{
    VoiceDeviceInfo, VoiceMicPermission, VoicePlatform, VoiceProblem, VoiceProblemCode,
};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{DeviceId, ErrorKind, SampleFormat, StreamConfig};
use std::f64::consts::PI;
use std::str::FromStr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};

/// Target sample rate for both Nemotron local models and ElevenLabs Scribe.
pub const TARGET_SAMPLE_RATE: u32 = 16_000;

/// Emit ~100 ms chunks (`1600` samples at 16 kHz) for smooth streaming & metering.
pub const CHUNK_SAMPLES: usize = 1_600;

/// Enumerate available audio input devices, marking the current system default.
pub fn list_input_devices() -> Vec<VoiceDeviceInfo> {
    let host = cpal::default_host();
    let default_id = host
        .default_input_device()
        .and_then(|d| d.id().ok())
        .map(|id| id.to_string());

    let Ok(devices) = host.input_devices() else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for device in devices {
        let Ok(id) = device.id() else {
            continue;
        };
        let id_str = id.to_string();
        let name = device
            .description()
            .map(|d| d.name().to_string())
            .unwrap_or_else(|_| id_str.clone());
        let is_default = default_id.as_deref() == Some(id_str.as_str());
        out.push(VoiceDeviceInfo {
            id: id_str,
            name,
            is_default,
        });
    }
    out
}

/// Stateful second-order Butterworth low-pass biquad filter used to suppress
/// frequencies above the target Nyquist limit before decimation.
#[derive(Debug, Clone)]
struct BiquadLowPass {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}

impl BiquadLowPass {
    fn new(sample_rate: f64, cutoff_hz: f64) -> Self {
        let clamped_cutoff = cutoff_hz.clamp(100.0, sample_rate * 0.45);
        let k = (PI * clamped_cutoff / sample_rate).tan();
        let q = std::f64::consts::FRAC_1_SQRT_2; // Butterworth Q = 1 / sqrt(2)
        let norm = 1.0 / (1.0 + k / q + k * k);
        let b0 = k * k * norm;
        let b1 = 2.0 * b0;
        let b2 = b0;
        let a1 = 2.0 * (k * k - 1.0) * norm;
        let a2 = (1.0 - k / q + k * k) * norm;
        Self {
            b0,
            b1,
            b2,
            a1,
            a2,
            z1: 0.0,
            z2: 0.0,
        }
    }

    #[inline]
    fn process(&mut self, input: f64) -> f64 {
        let out = self.b0 * input + self.z1;
        self.z1 = self.b1 * input - self.a1 * out + self.z2;
        self.z2 = self.b2 * input - self.a2 * out;
        out
    }
}

/// Stateful mono mixdown + anti-aliased resampler into 16 kHz `i16` PCM chunks.
pub struct PcmResampler {
    source_rate: u32,
    channels: usize,
    /// Two cascaded biquads give a 4th-order (-24 dB/oct) anti-aliasing roll-off.
    filter_stage_1: Option<BiquadLowPass>,
    filter_stage_2: Option<BiquadLowPass>,
    /// Fractional source sample phase for arbitrary rate ratios (e.g. 44.1 -> 16 kHz).
    step: f64,
    phase: f64,
    prev_sample: f64,
    has_prev: bool,
    pending_pcm: Vec<i16>,
}

impl PcmResampler {
    pub fn new(source_rate: u32, channels: u16) -> Self {
        let channels = usize::from(channels.max(1));
        let needs_lowpass = source_rate > TARGET_SAMPLE_RATE;
        let cutoff = (f64::from(TARGET_SAMPLE_RATE) * 0.45).min(7_200.0);
        Self {
            source_rate: source_rate.max(1),
            channels,
            filter_stage_1: needs_lowpass
                .then(|| BiquadLowPass::new(f64::from(source_rate), cutoff)),
            filter_stage_2: needs_lowpass
                .then(|| BiquadLowPass::new(f64::from(source_rate), cutoff)),
            step: f64::from(source_rate.max(1)) / f64::from(TARGET_SAMPLE_RATE),
            phase: 0.0,
            prev_sample: 0.0,
            has_prev: false,
            pending_pcm: Vec::with_capacity(CHUNK_SAMPLES * 2),
        }
    }

    /// Push interleaved `f32` samples in `[-1.0, 1.0]` and emit any complete
    /// 100 ms (`CHUNK_SAMPLES`) 16 kHz mono `i16` chunks with their level (`0..=1`).
    pub fn push_interleaved_f32<F>(&mut self, interleaved: &[f32], mut on_chunk: F)
    where
        F: FnMut(Vec<i16>, f32),
    {
        let ch = self.channels;
        if ch == 0 || interleaved.len() < ch {
            return;
        }
        let inv_ch = 1.0 / (ch as f64);

        for frame in interleaved.chunks_exact(ch) {
            let mut sum = 0.0f64;
            for &sample in frame {
                sum += f64::from(sample);
            }
            let mut mono = (sum * inv_ch).clamp(-1.0, 1.0);

            if let (Some(ref mut s1), Some(ref mut s2)) =
                (&mut self.filter_stage_1, &mut self.filter_stage_2)
            {
                mono = s2.process(s1.process(mono));
            }

            if self.source_rate == TARGET_SAMPLE_RATE {
                self.pending_pcm.push(f64_to_i16(mono));
            } else if !self.has_prev {
                self.prev_sample = mono;
                self.has_prev = true;
                self.pending_pcm.push(f64_to_i16(mono));
                self.phase = self.step;
            } else {
                // `prev_sample` sits at index 0, `mono` sits at index 1.
                while self.phase <= 1.0 {
                    let interp = self.prev_sample + (mono - self.prev_sample) * self.phase;
                    self.pending_pcm.push(f64_to_i16(interp));
                    self.phase += self.step;
                }
                self.phase -= 1.0;
                self.prev_sample = mono;
            }

            if self.pending_pcm.len() >= CHUNK_SAMPLES {
                let chunk: Vec<i16> = self.pending_pcm.drain(..CHUNK_SAMPLES).collect();
                let level = compute_audio_level(&chunk);
                on_chunk(chunk, level);
            }
        }
    }

    /// Flush any remaining buffered tail samples (`< CHUNK_SAMPLES`) when
    /// capture finishes cleanly so the end of the utterance is never clipped.
    pub fn flush<F>(&mut self, mut on_chunk: F)
    where
        F: FnMut(Vec<i16>, f32),
    {
        if !self.pending_pcm.is_empty() {
            let tail: Vec<i16> = self.pending_pcm.drain(..).collect();
            let level = compute_audio_level(&tail);
            on_chunk(tail, level);
        }
    }
}

#[inline]
fn f64_to_i16(sample: f64) -> i16 {
    let scaled = (sample.clamp(-1.0, 1.0) * 32767.0).round();
    scaled.clamp(f64::from(i16::MIN), f64::from(i16::MAX)) as i16
}

/// Compute a smooth normalized audio level in `[0.0, 1.0]` from 16-bit PCM.
pub fn compute_audio_level(samples: &[i16]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let mut sum_sq = 0.0f64;
    for &s in samples {
        let norm = f64::from(s) / 32768.0;
        sum_sq += norm * norm;
    }
    let rms = (sum_sq / (samples.len() as f64)).sqrt();
    // Apply gentle sqrt compression so normal speech fills ~0.25..0.85 cleanly.
    let boosted = (rms * 4.0).sqrt().clamp(0.0, 1.0);
    boosted as f32
}

enum CaptureStopMode {
    Flush,
    Discard,
    DiscardThen(Box<dyn FnOnce() + Send + 'static>),
    Failed(VoiceProblem),
}

/// Running capture handle. Stopping cleanly releases the microphone and either
/// flushes remaining buffered tail samples (`stop_and_flush`) or discards them
/// (`stop_discard`).
pub struct CaptureHandle {
    stop_tx: Option<mpsc::Sender<CaptureStopMode>>,
    join: Option<std::thread::JoinHandle<()>>,
}

impl CaptureHandle {
    /// Stop the stream and synchronously flush any remaining buffered tail
    /// samples through `on_chunk` before returning.
    pub fn stop_and_flush(mut self) {
        self.stop_inner(CaptureStopMode::Flush, true);
    }

    /// Stop the stream without flushing pending tail samples.
    pub fn stop_discard(mut self) {
        self.stop_inner(CaptureStopMode::Discard, true);
    }

    /// Signal the stream to stop without joining synchronously on the caller's
    /// thread (safe from audio, error, or supervisor callbacks), running
    /// `on_stopped` on the capture worker thread once the stream is dropped.
    /// If the capture worker has already closed its control channel, runs
    /// `on_stopped` inline so cleanup and notifications are never lost.
    pub fn detach_stop_then(mut self, on_stopped: impl FnOnce() + Send + 'static) {
        let mut fallback: Option<Box<dyn FnOnce() + Send + 'static>> = Some(Box::new(on_stopped));
        if let Some(tx) = self.stop_tx.take() {
            let cb = fallback.take().expect("cleanup callback present");
            if let Err(mpsc::SendError(CaptureStopMode::DiscardThen(cb))) =
                tx.send(CaptureStopMode::DiscardThen(cb))
            {
                fallback = Some(cb);
            }
        }
        // Detach the handle so Drop will not synchronously join the capture
        // thread (which may be the caller itself during error teardown).
        let _ = self.join.take();
        if let Some(cb) = fallback {
            cb();
        }
    }

    fn stop_inner(&mut self, mode: CaptureStopMode, join_thread: bool) {
        if let Some(tx) = self.stop_tx.take() {
            let _ = tx.send(mode);
        }
        if let Some(handle) = self.join.take() {
            if join_thread && std::thread::current().id() != handle.thread().id() {
                let _ = handle.join();
            }
        }
    }
}

impl Drop for CaptureHandle {
    fn drop(&mut self) {
        self.stop_inner(CaptureStopMode::Discard, true);
    }
}

pub struct StartedCapture {
    pub handle: CaptureHandle,
    pub using_default_fallback: bool,
}

/// Start capturing from `requested_device_id` (or system default when `None`).
///
/// The `cpal::Stream` is kept on a dedicated capture thread because `Stream` is
/// `!Send` on some platforms; stopping `CaptureHandle` cleanly drops the stream
/// on that same thread and optionally flushes final buffered samples.
pub fn start_capture<FChunk, FProblem>(
    requested_device_id: Option<&str>,
    on_chunk: FChunk,
    on_problem: FProblem,
) -> Result<StartedCapture, VoiceProblem>
where
    FChunk: FnMut(Vec<i16>, f32) + Send + 'static,
    FProblem: Fn(VoiceProblem) + Send + Sync + 'static,
{
    // Pre-check macOS / Windows permissions so denied access never captures silence.
    match ensure_microphone_permission() {
        VoiceMicPermission::Denied => {
            return Err(VoiceProblem::new(VoiceProblemCode::MicPermissionDenied));
        }
        VoiceMicPermission::Granted
        | VoiceMicPermission::Undetermined
        | VoiceMicPermission::Unsupported => {}
    }

    let requested = requested_device_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    let (ready_tx, ready_rx) = mpsc::channel::<Result<bool, VoiceProblem>>();
    let (stop_tx, stop_rx) = mpsc::channel::<CaptureStopMode>();
    let stop_tx_for_err = stop_tx.clone();

    let join = std::thread::Builder::new()
        .name("clio-voice-capture".to_string())
        .spawn(move || {
            let host = cpal::default_host();
            let mut using_default_fallback = false;

            let device = if let Some(ref req_id) = requested {
                let matched = DeviceId::from_str(req_id)
                    .ok()
                    .and_then(|parsed| host.device_by_id(&parsed));
                match matched {
                    Some(dev) => dev,
                    None => match host.default_input_device() {
                        Some(default_dev) => {
                            using_default_fallback = true;
                            default_dev
                        }
                        None => {
                            let _ = ready_tx
                                .send(Err(VoiceProblem::new(VoiceProblemCode::NoMicrophone)));
                            return;
                        }
                    },
                }
            } else {
                match host.default_input_device() {
                    Some(default_dev) => default_dev,
                    None => {
                        let _ =
                            ready_tx.send(Err(VoiceProblem::new(VoiceProblemCode::NoMicrophone)));
                        return;
                    }
                }
            };

            let supported_config = match device.default_input_config() {
                Ok(cfg) => cfg,
                Err(err) => {
                    let _ = ready_tx.send(Err(map_cpal_error(&err)));
                    return;
                }
            };

            let sample_format = supported_config.sample_format();
            let sample_rate = supported_config.sample_rate();
            let channels = supported_config.channels();
            let stream_config: StreamConfig = supported_config.into();

            let shared_sink = Arc::new(Mutex::new((
                PcmResampler::new(sample_rate, channels),
                on_chunk,
            )));

            let stream_result = build_typed_input_stream(
                &device,
                stream_config,
                sample_format,
                Arc::clone(&shared_sink),
                stop_tx_for_err,
            );

            let stream = match stream_result {
                Ok(s) => s,
                Err(err) => {
                    let _ = ready_tx.send(Err(map_cpal_error(&err)));
                    return;
                }
            };

            if let Err(err) = stream.play() {
                let _ = ready_tx.send(Err(map_cpal_error(&err)));
                return;
            }

            let _ = ready_tx.send(Ok(using_default_fallback));

            // Keep stream alive until stop signal arrives.
            let stop_mode = stop_rx.recv().unwrap_or(CaptureStopMode::Discard);
            // Drop stream first so no further cpal audio callbacks can execute
            // while we flush tail samples or run post-stop cleanup.
            drop(stream);

            let mut deferred_cleanups = Vec::new();
            let mut stream_problem = None;
            match stop_mode {
                CaptureStopMode::Flush => {
                    if let Ok(mut guard) = shared_sink.lock() {
                        let (ref mut resampler, ref mut chunk_cb) = *guard;
                        resampler.flush(chunk_cb);
                    }
                }
                CaptureStopMode::Discard => {}
                CaptureStopMode::DiscardThen(cb) => deferred_cleanups.push(cb),
                CaptureStopMode::Failed(problem) => stream_problem = Some(problem),
            }
            // Drain any DiscardThen callbacks already queued before closing
            // `stop_rx` so cleanup/notifications sent concurrently with a
            // stream error or stop are never dropped.
            while let Ok(extra) = stop_rx.try_recv() {
                if let CaptureStopMode::DiscardThen(cb) = extra {
                    deferred_cleanups.push(cb);
                }
            }
            // Close the receiver before running callbacks so any nested
            // `detach_stop_then` invoked by `on_problem` sees a closed channel
            // and runs its cleanup inline on this worker thread.
            drop(stop_rx);

            if let Some(problem) = stream_problem {
                on_problem(problem);
            }
            for cb in deferred_cleanups {
                cb();
            }
        })
        .map_err(|err| {
            VoiceProblem::with_message(
                VoiceProblemCode::CaptureFailed,
                format!("Could not start capture thread: {err}"),
            )
        })?;

    match ready_rx.recv() {
        Ok(Ok(using_default_fallback)) => Ok(StartedCapture {
            handle: CaptureHandle {
                stop_tx: Some(stop_tx),
                join: Some(join),
            },
            using_default_fallback,
        }),
        Ok(Err(problem)) => {
            let _ = join.join();
            Err(problem)
        }
        Err(_) => {
            let _ = join.join();
            Err(VoiceProblem::new(VoiceProblemCode::CaptureFailed))
        }
    }
}

fn build_typed_input_stream<FChunk>(
    device: &cpal::Device,
    config: StreamConfig,
    sample_format: SampleFormat,
    shared_sink: Arc<Mutex<(PcmResampler, FChunk)>>,
    stop_tx_for_err: mpsc::Sender<CaptureStopMode>,
) -> Result<cpal::Stream, cpal::Error>
where
    FChunk: FnMut(Vec<i16>, f32) + Send + 'static,
{
    let problem_sent = Arc::new(AtomicBool::new(false));
    let err_cb = move |err: cpal::Error| {
        if matches!(err.kind(), ErrorKind::DeviceChanged | ErrorKind::Xrun) {
            return;
        }
        if problem_sent.swap(true, Ordering::AcqRel) {
            return;
        }
        // Hand the error to the existing capture worker thread so it drops the
        // stream and delivers `on_problem` without spawning another thread or
        // blocking/joining from cpal's audio/error callback thread.
        let _ = stop_tx_for_err.send(CaptureStopMode::Failed(map_cpal_error(&err)));
    };

    match sample_format {
        SampleFormat::F32 => device.build_input_stream(
            config,
            move |data: &[f32], _| {
                if let Ok(mut guard) = shared_sink.lock() {
                    let (ref mut resampler, ref mut on_chunk) = *guard;
                    resampler.push_interleaved_f32(data, on_chunk);
                }
            },
            err_cb,
            None,
        ),
        SampleFormat::I16 => {
            let mut f32_buf = Vec::new();
            device.build_input_stream(
                config,
                move |data: &[i16], _| {
                    f32_buf.clear();
                    f32_buf.reserve(data.len());
                    for &s in data {
                        f32_buf.push(f32::from(s) / 32768.0);
                    }
                    if let Ok(mut guard) = shared_sink.lock() {
                        let (ref mut resampler, ref mut on_chunk) = *guard;
                        resampler.push_interleaved_f32(&f32_buf, on_chunk);
                    }
                },
                err_cb,
                None,
            )
        }
        SampleFormat::I32 => {
            let mut f32_buf = Vec::new();
            device.build_input_stream(
                config,
                move |data: &[i32], _| {
                    f32_buf.clear();
                    f32_buf.reserve(data.len());
                    for &s in data {
                        f32_buf.push((f64::from(s) / 2_147_483_648.0) as f32);
                    }
                    if let Ok(mut guard) = shared_sink.lock() {
                        let (ref mut resampler, ref mut on_chunk) = *guard;
                        resampler.push_interleaved_f32(&f32_buf, on_chunk);
                    }
                },
                err_cb,
                None,
            )
        }
        SampleFormat::U16 => {
            let mut f32_buf = Vec::new();
            device.build_input_stream(
                config,
                move |data: &[u16], _| {
                    f32_buf.clear();
                    f32_buf.reserve(data.len());
                    for &s in data {
                        f32_buf.push((f32::from(s) - 32768.0) / 32768.0);
                    }
                    if let Ok(mut guard) = shared_sink.lock() {
                        let (ref mut resampler, ref mut on_chunk) = *guard;
                        resampler.push_interleaved_f32(&f32_buf, on_chunk);
                    }
                },
                err_cb,
                None,
            )
        }
        other => Err(cpal::Error::with_message(
            ErrorKind::UnsupportedConfig,
            format!("unsupported microphone sample format: {other:?}"),
        )),
    }
}

fn map_cpal_error(err: &cpal::Error) -> VoiceProblem {
    let msg = err.to_string();
    let lower = msg.to_ascii_lowercase();
    match err.kind() {
        ErrorKind::PermissionDenied => {
            if current_platform() == VoicePlatform::Linux {
                VoiceProblem::with_message(VoiceProblemCode::NoMicrophone, msg)
            } else {
                VoiceProblem::with_message(VoiceProblemCode::MicPermissionDenied, msg)
            }
        }
        ErrorKind::DeviceNotAvailable | ErrorKind::HostUnavailable => {
            VoiceProblem::with_message(VoiceProblemCode::NoMicrophone, msg)
        }
        _ => {
            if lower.contains("access is denied")
                || lower.contains("e_accessdenied")
                || lower.contains("0x80070005")
                || lower.contains("permission")
            {
                if current_platform() == VoicePlatform::Linux {
                    VoiceProblem::with_message(VoiceProblemCode::NoMicrophone, msg)
                } else {
                    VoiceProblem::with_message(VoiceProblemCode::MicPermissionDenied, msg)
                }
            } else {
                VoiceProblem::with_message(VoiceProblemCode::CaptureFailed, msg)
            }
        }
    }
}
