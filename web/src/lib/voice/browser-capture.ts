import type { VoiceCaptureChunk, VoiceInputDevice, VoiceProblem } from '@/tauri/voice';

const TARGET_SAMPLE_RATE = 16_000;
const CHUNK_SAMPLES = 1600; // 100 ms at 16 kHz
const DEFAULT_FLUSH_TIMEOUT_MS = 250;
const DEFAULT_SETUP_TIMEOUT_MS = 5_000;

/**
 * Inline AudioWorklet processor that mixes input channels to mono, linearly
 * resamples to 16 kHz, computes RMS level, and posts 100 ms Int16Array buffers.
 * Supports `{ kind: 'flush' }` (drains any trailing partial chunk < 1600 samples
 * and replies `{ kind: 'flushed' }` in FIFO order) and `{ kind: 'abort' }`
 * (drops buffered audio immediately on Discard).
 */
export const WORKLET_SOURCE = `
class ClioPcm16Processor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.targetRate = (options.processorOptions && options.processorOptions.targetRate) || 16000;
    this.mode = (options.processorOptions && options.processorOptions.mode) || 'pcm';
    this.chunkSize = (options.processorOptions && options.processorOptions.chunkSize) || 1600;
    this.ratio = sampleRate / this.targetRate;
    this.phase = 0;
    this.out = new Int16Array(this.chunkSize);
    this.outIndex = 0;
    this.sumSq = 0;
    this.sumCount = 0;
    this.closed = false;

    this.port.onmessage = (event) => {
      const msg = event && event.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.kind === 'abort') {
        this.closed = true;
        this.outIndex = 0;
        this.sumSq = 0;
        this.sumCount = 0;
        return;
      }
      if (msg.kind === 'flush') {
        if (this.closed) return;
        this.closed = true;
        if (this.mode === 'pcm' && this.outIndex > 0) {
          const rms = this.sumCount > 0 ? Math.sqrt(this.sumSq / this.sumCount) : 0;
          const level = Math.min(1, rms * 3.5);
          const partial = this.out.slice(0, this.outIndex);
          this.port.postMessage({ kind: 'audio', pcm16: partial.buffer, level }, [partial.buffer]);
        }
        this.outIndex = 0;
        this.sumSq = 0;
        this.sumCount = 0;
        this.port.postMessage({ kind: 'flushed' });
      }
    };
  }

  process(inputs) {
    if (this.closed) return false;
    const input = inputs[0];
    if (!input || input.length === 0 || !input[0]) return true;
    const channels = input.length;
    const frames = input[0].length;
    const mono = new Float32Array(frames);
    for (let i = 0; i < frames; i += 1) {
      let sum = 0;
      for (let ch = 0; ch < channels; ch += 1) {
        sum += input[ch][i] || 0;
      }
      mono[i] = sum / channels;
    }

    let pos = this.phase;
    while (pos < frames) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = mono[idx] || 0;
      const s1 = idx + 1 < frames ? mono[idx + 1] : s0;
      const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
      this.sumSq += sample * sample;
      this.sumCount += 1;
      if (this.mode === 'pcm') {
        this.out[this.outIndex] = sample < 0 ? Math.round(sample * 32768) : Math.round(sample * 32767);
      }
      this.outIndex += 1;
      if (this.outIndex >= this.chunkSize) {
        const rms = this.sumCount > 0 ? Math.sqrt(this.sumSq / this.sumCount) : 0;
        const level = Math.min(1, rms * 3.5);
        if (this.mode === 'pcm') {
          const copy = this.out.slice();
          this.port.postMessage({ kind: 'audio', pcm16: copy.buffer, level }, [copy.buffer]);
        } else {
          this.port.postMessage({ kind: 'level', level });
        }
        this.outIndex = 0;
        this.sumSq = 0;
        this.sumCount = 0;
      }
      pos += this.ratio;
    }
    this.phase = pos - frames;
    return true;
  }
}
registerProcessor('clio-pcm16-processor', ClioPcm16Processor);
`;

export function encodeInt16Base64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

export function isBrowserSecureContext(): boolean {
  if (typeof window === 'undefined') return true;
  if (window.isSecureContext) return true;
  const host = window.location?.hostname ?? '';
  return host === 'localhost' || host === '127.0.0.1' || host === '::1';
}

export async function listBrowserAudioDevices(): Promise<VoiceInputDevice[]> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return [];
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return devices
      .filter((d) => d.kind === 'audioinput' && d.deviceId)
      .map((d, index) => ({
        id: d.deviceId,
        name: d.label || (d.deviceId === 'default' ? 'System default' : `Microphone ${index + 1}`),
        is_default: d.deviceId === 'default' || index === 0,
      }));
  } catch {
    return [];
  }
}

export function mapBrowserCaptureError(error: unknown): VoiceProblem {
  if (!isBrowserSecureContext()) {
    return { code: 'insecure_context' };
  }
  const name = error instanceof DOMException ? error.name : (error as { name?: string })?.name;
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return { code: 'mic_permission_denied' };
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return { code: 'no_microphone' };
  }
  return { code: 'capture_failed' };
}

export interface BrowserCaptureHandle {
  usingDefaultFallback: boolean;
  stop: (options?: { flush?: boolean }) => Promise<void>;
}

function raceWithAbortAndTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new Error('capture_aborted'));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('capture_aborted'));
    };
    let timer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('capture_setup_timeout'));
    }, timeoutMs);

    signal?.addEventListener('abort', onAbort, { once: true });

    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      },
    );
  });
}

function stopStreamTracks(stream: MediaStream | null): void {
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore individual track stop failures.
    }
  }
}

function getStreamAudioTracks(stream: MediaStream | null): MediaStreamTrack[] {
  if (!stream) return [];
  if (typeof stream.getAudioTracks === 'function') {
    return stream.getAudioTracks();
  }
  return typeof stream.getTracks === 'function' ? stream.getTracks() : [];
}

/**
 * Races an async operation (such as `getUserMedia` awaiting a permission dialog)
 * against an optional `AbortSignal` with no artificial deadline. If the promise
 * resolves after abort, `onLateResolve` disposes the late resource immediately.
 */
function awaitWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  onLateResolve?: (value: T) => void,
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    promise.then(
      (value) => onLateResolve?.(value),
      () => undefined,
    );
    return Promise.reject(new Error('capture_aborted'));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(new Error('capture_aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        if (settled) {
          onLateResolve?.(value);
          return;
        }
        settled = true;
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        if (settled) return;
        settled = true;
        reject(error);
      },
    );
  });
}

/**
 * Starts browser microphone capture via getUserMedia + AudioWorklet.
 * Never stores, logs, or uploads audio anywhere outside the provided callback.
 * Every startup failure, stall, or abort cleans up all acquired tracks, graph
 * nodes, AudioContext, and blob URLs. Unexpected track termination or worklet
 * processor errors during active capture tear down resources and report once
 * via `onChunk({ kind: 'problem', problem: { code: 'capture_failed' } })`.
 */
export async function startBrowserAudioCapture(options: {
  deviceId: string | null;
  mode: 'pcm' | 'level_only';
  onChunk: (chunk: VoiceCaptureChunk) => void;
  signal?: AbortSignal;
  flushTimeoutMs?: number;
  setupTimeoutMs?: number;
}): Promise<{ ok: true; handle: BrowserCaptureHandle } | { ok: false; problem: VoiceProblem }> {
  if (options.signal?.aborted) {
    return { ok: false, problem: { code: 'capture_failed' } };
  }
  if (!isBrowserSecureContext()) {
    return { ok: false, problem: { code: 'insecure_context' } };
  }
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return { ok: false, problem: { code: 'no_microphone' } };
  }

  const flushTimeoutMs = options.flushTimeoutMs ?? DEFAULT_FLUSH_TIMEOUT_MS;
  const setupTimeoutMs = options.setupTimeoutMs ?? DEFAULT_SETUP_TIMEOUT_MS;

  let stream: MediaStream | null = null;
  let usingDefaultFallback = false;

  const baseAudio: MediaTrackConstraints = {
    channelCount: 1,
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };

  try {
    if (options.deviceId && options.deviceId !== 'default') {
      try {
        stream = await awaitWithAbort(
          navigator.mediaDevices.getUserMedia({
            audio: { ...baseAudio, deviceId: { exact: options.deviceId } },
          }),
          options.signal,
          stopStreamTracks,
        );
      } catch (exactError) {
        if (options.signal?.aborted) {
          return { ok: false, problem: { code: 'capture_failed' } };
        }
        const name = exactError instanceof DOMException ? exactError.name : '';
        if (name === 'OverconstrainedError' || name === 'NotFoundError') {
          stream = await awaitWithAbort(
            navigator.mediaDevices.getUserMedia({ audio: baseAudio }),
            options.signal,
            stopStreamTracks,
          );
          usingDefaultFallback = true;
        } else {
          throw exactError;
        }
      }
    } else {
      stream = await awaitWithAbort(
        navigator.mediaDevices.getUserMedia({ audio: baseAudio }),
        options.signal,
        stopStreamTracks,
      );
    }
  } catch (error) {
    if (options.signal?.aborted) {
      return { ok: false, problem: { code: 'capture_failed' } };
    }
    return { ok: false, problem: mapBrowserCaptureError(error) };
  }

  if (options.signal?.aborted) {
    stopStreamTracks(stream);
    return { ok: false, problem: { code: 'capture_failed' } };
  }

  const audioTracks = getStreamAudioTracks(stream);
  if (audioTracks.length === 0 || audioTracks.some((track) => track.readyState === 'ended')) {
    stopStreamTracks(stream);
    return { ok: false, problem: { code: 'capture_failed' } };
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    stopStreamTracks(stream);
    return { ok: false, problem: { code: 'capture_failed' } };
  }

  let ctx: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let workletNode: AudioWorkletNode | null = null;
  let blobUrl: string | null = null;
  let phase: 'starting' | 'running' | 'flushing' | 'stopped' = 'starting';
  let lossReported = false;
  let lostDuringSetup = false;
  let flushResolve: (() => void) | null = null;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let cleanupPromise: Promise<void> | null = null;

  const trackCleanups: Array<() => void> = [];
  let workletCleanup: (() => void) | null = null;

  const detachTrackListeners = () => {
    for (const remove of trackCleanups.splice(0, trackCleanups.length)) {
      try {
        remove();
      } catch {
        // Ignore listener removal errors.
      }
    }
  };

  const detachWorkletListener = () => {
    const remove = workletCleanup;
    workletCleanup = null;
    if (!remove) return;
    try {
      remove();
    } catch {
      // Ignore listener removal errors.
    }
  };

  const detachLossListeners = () => {
    detachTrackListeners();
    detachWorkletListener();
  };

  const finishFlushWait = () => {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    const resolve = flushResolve;
    flushResolve = null;
    resolve?.();
  };

  const cleanupResources = async () => {
    phase = 'stopped';
    detachLossListeners();
    finishFlushWait();
    if (workletNode) {
      try {
        workletNode.port.onmessage = null;
        workletNode.port.postMessage?.({ kind: 'abort' });
      } catch {
        // Ignore port messaging errors during teardown.
      }
      try {
        workletNode.port.close();
      } catch {
        // Ignore port close errors.
      }
      try {
        workletNode.disconnect();
      } catch {
        // Ignore node disconnect errors.
      }
      workletNode = null;
    }
    if (source) {
      try {
        source.disconnect();
      } catch {
        // Ignore source disconnect errors.
      }
      source = null;
    }
    stopStreamTracks(stream);
    stream = null;
    if (ctx) {
      const toClose = ctx;
      ctx = null;
      await toClose.close().catch(() => undefined);
    }
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl);
      blobUrl = null;
    }
  };

  const setupAbortController = new AbortController();
  const forwardExternalAbort = () => {
    setupAbortController.abort();
  };
  options.signal?.addEventListener('abort', forwardExternalAbort, { once: true });

  const handleUnexpectedLoss = () => {
    if (lossReported || phase !== 'running') return;
    lossReported = true;
    phase = 'stopped';
    detachLossListeners();
    if (!cleanupPromise) {
      cleanupPromise = cleanupResources();
    }
    options.onChunk({ kind: 'problem', problem: { code: 'capture_failed' } });
  };

  const onTrackEnded = () => {
    if (phase === 'starting') {
      lostDuringSetup = true;
      setupAbortController.abort();
      return;
    }
    handleUnexpectedLoss();
  };

  const onProcessorError = () => {
    if (phase === 'starting') {
      lostDuringSetup = true;
      setupAbortController.abort();
      return;
    }
    if (phase === 'flushing') {
      finishFlushWait();
      return;
    }
    handleUnexpectedLoss();
  };

  for (const track of audioTracks) {
    if (typeof track.addEventListener === 'function') {
      track.addEventListener('ended', onTrackEnded);
      trackCleanups.push(() => track.removeEventListener('ended', onTrackEnded));
    } else if ('onended' in track) {
      const previousOnEnded = track.onended;
      track.onended = onTrackEnded;
      trackCleanups.push(() => {
        if (track.onended === onTrackEnded) {
          track.onended = previousOnEnded ?? null;
        }
      });
    }
  }

  try {
    ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      await raceWithAbortAndTimeout(ctx.resume(), setupTimeoutMs, setupAbortController.signal);
      if (ctx.state === 'suspended') {
        throw new Error('audio_context_suspended');
      }
    }
    if (lostDuringSetup || options.signal?.aborted) {
      throw new Error('capture_aborted');
    }
    source = ctx.createMediaStreamSource(stream);
    if (!ctx.audioWorklet) {
      throw new Error('AudioWorklet unavailable');
    }

    blobUrl = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }));
    await raceWithAbortAndTimeout(
      ctx.audioWorklet.addModule(blobUrl),
      setupTimeoutMs,
      setupAbortController.signal,
    );
    if (lostDuringSetup || options.signal?.aborted) {
      throw new Error('capture_aborted');
    }

    workletNode = new AudioWorkletNode(ctx, 'clio-pcm16-processor', {
      processorOptions: {
        targetRate: TARGET_SAMPLE_RATE,
        mode: options.mode,
        chunkSize: CHUNK_SAMPLES,
      },
    });
    const node = workletNode;
    if (typeof node.addEventListener === 'function') {
      node.addEventListener('processorerror', onProcessorError);
      workletCleanup = () => node.removeEventListener('processorerror', onProcessorError);
    } else if ('onprocessorerror' in node) {
      const previousOnError = node.onprocessorerror;
      node.onprocessorerror = onProcessorError;
      workletCleanup = () => {
        if (node.onprocessorerror === onProcessorError) {
          node.onprocessorerror = previousOnError ?? null;
        }
      };
    }

    workletNode.port.onmessage = (event: MessageEvent) => {
      if (phase === 'stopped') return;
      const msg = event.data as
        | { kind: 'audio'; pcm16: ArrayBuffer; level: number }
        | { kind: 'level'; level: number }
        | { kind: 'flushed' }
        | null;
      if (!msg || typeof msg !== 'object') return;
      if (msg.kind === 'flushed') {
        finishFlushWait();
        return;
      }
      if (msg.kind === 'audio') {
        options.onChunk({
          kind: 'audio',
          pcm16_base64: encodeInt16Base64(msg.pcm16),
          level: msg.level,
        });
      } else if (msg.kind === 'level') {
        options.onChunk({ kind: 'level', level: msg.level });
      }
    };
    source.connect(workletNode);
    workletNode.connect(ctx.destination);

    if (
      lostDuringSetup ||
      options.signal?.aborted ||
      audioTracks.some((track) => track.readyState === 'ended')
    ) {
      throw new Error('capture_lost_during_setup');
    }
    phase = 'running';
  } catch {
    options.signal?.removeEventListener('abort', forwardExternalAbort);
    await cleanupResources();
    return { ok: false, problem: { code: 'capture_failed' } };
  }

  options.signal?.removeEventListener('abort', forwardExternalAbort);

  const stop = async (stopOptions?: { flush?: boolean }) => {
    const shouldFlush = stopOptions?.flush === true;
    if (!shouldFlush) {
      // Discard/abort/Stop must immediately detach loss listeners and stop delivering
      // any queued or buffered audio without reporting normal stop as a capture error.
      detachLossListeners();
      if (phase === 'flushing') {
        phase = 'stopped';
        finishFlushWait();
      } else {
        phase = 'stopped';
      }
      if (!cleanupPromise) {
        cleanupPromise = cleanupResources();
      }
      await cleanupPromise;
      return;
    }

    if (phase === 'stopped') {
      if (cleanupPromise) await cleanupPromise;
      return;
    }

    if (phase === 'running') {
      // Detach track ended listeners before disconnecting the source for Finish drain
      // so intentional Finish teardown is never misreported as capture loss.
      detachTrackListeners();
      phase = 'flushing';
      // Disconnect source first so no further live mic samples enter the worklet while
      // any queued full chunks and the trailing partial chunk flush out in FIFO order.
      try {
        source?.disconnect();
      } catch {
        // Ignore disconnect errors.
      }
      if (
        options.mode === 'pcm' &&
        workletNode &&
        ctx &&
        ctx.state === 'running' &&
        typeof workletNode.port.postMessage === 'function'
      ) {
        await new Promise<void>((resolve) => {
          flushResolve = resolve;
          flushTimer = setTimeout(() => {
            finishFlushWait();
          }, flushTimeoutMs);
          try {
            workletNode?.port.postMessage({ kind: 'flush' });
          } catch {
            finishFlushWait();
          }
        });
      }
    }

    if (!cleanupPromise) {
      cleanupPromise = cleanupResources();
    }
    await cleanupPromise;
  };

  return { ok: true, handle: { usingDefaultFallback, stop } };
}
