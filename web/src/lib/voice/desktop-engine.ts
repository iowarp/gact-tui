import type { UnlistenFn } from '@tauri-apps/api/event';
import {
  listenVoiceLevel,
  listenVoiceLocalProblem,
  listenVoiceLocalText,
  voiceCaptureStart,
  voiceCaptureStop,
  voiceLocalDiscard,
  voiceLocalFinish,
  voiceLocalStart,
  type VoiceCaptureChunk,
  type VoiceModelId,
  type VoiceProblem,
} from '@/tauri/voice';
import { buildLocalHotwords } from './engine-terms';
import type { AudioSourceHandle } from './elevenlabs';
import { VOICE_STRENGTH_SCORE, type VoiceEngine, type VoiceEngineStartOptions } from './types';

export interface DesktopCaptureStartOptions {
  deviceId: string | null;
  pauseMedia: boolean;
  onChunk: (chunk: VoiceCaptureChunk) => void;
  signal?: AbortSignal;
  captureStart?: typeof voiceCaptureStart;
  captureStop?: typeof voiceCaptureStop;
  createCaptureId?: () => string;
}

/**
 * Starts native Tauri PCM audio capture for Desktop ElevenLabs mode with immediate
 * session-scoped abort propagation.
 *
 * - If `signal` aborts while `voiceCaptureStart` is awaiting OS permission, calls
 *   `voiceCaptureStop(captureId)` immediately to release native's Starting reservation,
 *   cleans up the abort listener, drops any late chunks, and stops any late handle
 *   strictly by its own `captureId` so a newer capture is unaffected.
 * - Normal Finish (`handle.stop({ flush: true })`) keeps forwarding chunks until
 *   `voiceCaptureStop(captureId)` completes so native's tail drain reaches ElevenLabs.
 * - Discard (`handle.stop({ flush: false })` or omitted) stops forwarding chunks
 *   immediately before calling `voiceCaptureStop(captureId)`.
 */
export async function startDesktopCaptureAudio(
  options: DesktopCaptureStartOptions,
): Promise<{ ok: true; handle: AudioSourceHandle } | { ok: false; problem: VoiceProblem }> {
  const {
    deviceId,
    pauseMedia,
    onChunk,
    signal,
    captureStart = voiceCaptureStart,
    captureStop = voiceCaptureStop,
    createCaptureId = () => `cap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  } = options;

  if (signal?.aborted) {
    return { ok: false, problem: { code: 'capture_failed' } };
  }

  const captureId = createCaptureId();
  let aborted = false;
  let stopped = false;
  let stopPromise: Promise<void> | null = null;

  const stopSession = (flush: boolean): Promise<void> => {
    if (!flush) {
      stopped = true;
    }
    if (!stopPromise) {
      stopPromise = captureStop(captureId)
        .catch(() => undefined)
        .finally(() => {
          stopped = true;
        });
    }
    return stopPromise;
  };

  const handleAbort = () => {
    if (aborted) return;
    aborted = true;
    stopped = true;
    void stopSession(false);
  };

  signal?.addEventListener('abort', handleAbort, { once: true });

  let started: Awaited<ReturnType<typeof voiceCaptureStart>>;
  try {
    started = await captureStart({
      sessionId: captureId,
      deviceId,
      pauseMedia,
      mode: 'pcm',
      onChunk: (chunk) => {
        if (aborted || stopped) return;
        onChunk(chunk);
      },
    });
  } catch (error) {
    signal?.removeEventListener('abort', handleAbort);
    if (aborted || signal?.aborted) {
      await stopSession(false);
      return { ok: false, problem: { code: 'capture_failed' } };
    }
    const problem: VoiceProblem =
      error && typeof error === 'object' && 'code' in error
        ? (error as VoiceProblem)
        : { code: 'capture_failed' };
    return { ok: false, problem };
  }

  signal?.removeEventListener('abort', handleAbort);

  if (aborted || signal?.aborted) {
    // Late start resolved after cancellation: ensure native does not stay active
    // even if activation happened after the initial abort stop. Scoped strictly to
    // this old captureId so any subsequent capture is untouched.
    if (started.ok) {
      await captureStop(captureId).catch(() => undefined);
    }
    return { ok: false, problem: { code: 'capture_failed' } };
  }

  if (!started.ok) {
    return { ok: false, problem: started.problem };
  }

  const handle: AudioSourceHandle = {
    usingDefaultFallback: started.using_default_fallback,
    stop: (stopOptions) => stopSession(stopOptions?.flush === true),
  };
  return { ok: true, handle };
}

export interface DesktopLocalEngineConfig {
  modelId: VoiceModelId;
  deviceId: string | null;
  pauseMedia: boolean;
  threads: number;
  keepLoadedMinutes: number;
}

/**
 * Local speech recognition engine backed by Tauri commands and the `clio-voice` helper.
 * Exposes `faintTailWords = 3` so the composer renders the last three words faint
 * while the local streaming model may still revise them.
 */
export class DesktopLocalVoiceEngine implements VoiceEngine {
  readonly faintTailWords = 3;

  private readonly config: DesktopLocalEngineConfig;
  private sessionId = '';
  private unlisteners: UnlistenFn[] = [];
  private textListeners = new Set<(text: string, settled: boolean) => void>();
  private levelListeners = new Set<(level: number) => void>();
  private problemListeners = new Set<(problem: VoiceProblem) => void>();
  private lastText = '';

  constructor(config: DesktopLocalEngineConfig) {
    this.config = config;
  }

  onText(handler: (text: string, settled: boolean) => void): () => void {
    this.textListeners.add(handler);
    return () => this.textListeners.delete(handler);
  }

  onLevel(handler: (level: number) => void): () => void {
    this.levelListeners.add(handler);
    return () => this.levelListeners.delete(handler);
  }

  onProblem(handler: (problem: VoiceProblem) => void): () => void {
    this.problemListeners.add(handler);
    return () => this.problemListeners.delete(handler);
  }

  async start(options: VoiceEngineStartOptions): Promise<{ usingDefaultFallback: boolean }> {
    this.sessionId = `voice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    this.lastText = '';
    await this.cleanupListeners();

    const currentSessionId = this.sessionId;
    this.unlisteners = await Promise.all([
      listenVoiceLocalText((payload) => {
        if (payload.session_id !== currentSessionId) return;
        this.lastText = payload.text;
        for (const listener of this.textListeners) listener(payload.text, false);
      }),
      listenVoiceLevel((payload) => {
        if (payload.session_id !== currentSessionId) return;
        for (const listener of this.levelListeners) listener(payload.level);
      }),
      listenVoiceLocalProblem((payload) => {
        if (payload.session_id !== currentSessionId) return;
        for (const listener of this.problemListeners) listener(payload.problem);
      }),
    ]);

    const result = await voiceLocalStart({
      sessionId: currentSessionId,
      modelId: this.config.modelId,
      language: options.language ?? null,
      hotwords: buildLocalHotwords(options.terms, options.strength),
      strength: VOICE_STRENGTH_SCORE[options.strength],
      deviceId: this.config.deviceId,
      pauseMedia: this.config.pauseMedia,
      threads: this.config.threads,
      keepLoadedMinutes: this.config.keepLoadedMinutes,
    });

    if (!result.ok) {
      await this.cleanupListeners();
      for (const listener of this.problemListeners) listener(result.problem);
      throw result.problem;
    }

    return { usingDefaultFallback: result.using_default_fallback };
  }

  async finish(): Promise<string> {
    const id = this.sessionId;
    if (!id) return this.lastText;
    try {
      const response = await voiceLocalFinish(id);
      const finalText = response?.text ?? this.lastText;
      this.lastText = finalText;
      for (const listener of this.textListeners) listener(finalText, true);
      return finalText;
    } finally {
      this.sessionId = '';
      await this.cleanupListeners();
    }
  }

  async discard(): Promise<void> {
    const id = this.sessionId;
    this.sessionId = '';
    await this.cleanupListeners();
    if (id) {
      await voiceLocalDiscard(id).catch(() => undefined);
    }
  }

  private async cleanupListeners(): Promise<void> {
    const current = this.unlisteners;
    this.unlisteners = [];
    for (const unlisten of current) {
      try {
        unlisten();
      } catch {
        // Ignore unlisten errors.
      }
    }
  }
}
