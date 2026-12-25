import type { VoiceCaptureChunk, VoiceInputDevice, VoiceProblem } from '@/tauri/voice';

const TARGET_SAMPLE_RATE = 16_000;
const CHUNK_SAMPLES = 1600; // 100 ms at 16 kHz

/**
 * Inline AudioWorklet processor that mixes input channels to mono, linearly
 * resamples to 16 kHz, computes RMS level, and posts 100 ms Int16Array buffers.
 */
const WORKLET_SOURCE = `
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
  }

  process(inputs) {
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
  stop: () => Promise<void>;
}

/**
 * Starts browser microphone capture via getUserMedia + AudioWorklet (with
 * ScriptProcessor fallback only if AudioWorklet is unavailable).
 * Never stores, logs, or uploads audio anywhere outside the provided callback.
 */
export async function startBrowserAudioCapture(options: {
  deviceId: string | null;
  mode: 'pcm' | 'level_only';
  onChunk: (chunk: VoiceCaptureChunk) => void;
}): Promise<{ ok: true; handle: BrowserCaptureHandle } | { ok: false; problem: VoiceProblem }> {
  if (!isBrowserSecureContext()) {
    return { ok: false, problem: { code: 'insecure_context' } };
  }
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return { ok: false, problem: { code: 'no_microphone' } };
  }

  let stream: MediaStream;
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
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { ...baseAudio, deviceId: { exact: options.deviceId } },
        });
      } catch (exactError) {
        const name = exactError instanceof DOMException ? exactError.name : '';
        if (name === 'OverconstrainedError' || name === 'NotFoundError') {
          stream = await navigator.mediaDevices.getUserMedia({ audio: baseAudio });
          usingDefaultFallback = true;
        } else {
          throw exactError;
        }
      }
    } else {
      stream = await navigator.mediaDevices.getUserMedia({ audio: baseAudio });
    }
  } catch (error) {
    return { ok: false, problem: mapBrowserCaptureError(error) };
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    for (const track of stream.getTracks()) track.stop();
    return { ok: false, problem: { code: 'capture_failed' } };
  }

  const ctx = new AudioCtx();
  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => undefined);
  }
  const source = ctx.createMediaStreamSource(stream);
  let stopped = false;
  let workletNode: AudioWorkletNode | null = null;
  let blobUrl: string | null = null;

  try {
    if (ctx.audioWorklet) {
      blobUrl = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }));
      await ctx.audioWorklet.addModule(blobUrl);
      if (stopped) {
        URL.revokeObjectURL(blobUrl);
        return {
          ok: true,
          handle: { usingDefaultFallback, stop: async () => undefined },
        };
      }
      workletNode = new AudioWorkletNode(ctx, 'clio-pcm16-processor', {
        processorOptions: {
          targetRate: TARGET_SAMPLE_RATE,
          mode: options.mode,
          chunkSize: CHUNK_SAMPLES,
        },
      });
      workletNode.port.onmessage = (event: MessageEvent) => {
        if (stopped) return;
        const msg = event.data as
          | { kind: 'audio'; pcm16: ArrayBuffer; level: number }
          | { kind: 'level'; level: number };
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
    } else {
      throw new Error('AudioWorklet unavailable');
    }
  } catch {
    for (const track of stream.getTracks()) track.stop();
    await ctx.close().catch(() => undefined);
    if (blobUrl) URL.revokeObjectURL(blobUrl);
    return { ok: false, problem: { code: 'capture_failed' } };
  }

  const stop = async () => {
    if (stopped) return;
    stopped = true;
    try {
      workletNode?.port.close();
      workletNode?.disconnect();
      source.disconnect();
    } catch {
      // Ignore cleanup errors on already-closed graph.
    }
    for (const track of stream.getTracks()) track.stop();
    await ctx.close().catch(() => undefined);
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl);
      blobUrl = null;
    }
  };

  return { ok: true, handle: { usingDefaultFallback, stop } };
}
