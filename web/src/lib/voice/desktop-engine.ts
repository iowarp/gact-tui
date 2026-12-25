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
  mode?: 'pcm' | 'level_only';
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
    mode = 'pcm',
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
      mode,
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

interface LocalVoiceSession {
  readonly id: string;
  cancelled: boolean;
  finishStarted: boolean;
  finishCompleted: boolean;
  closed: boolean;
  nativeStartCalled: boolean;
  nativeStartSettled: boolean;
  unlisteners: UnlistenFn[];
}

function safeUnlisten(unlisten: UnlistenFn): void {
  try {
    unlisten();
  } catch {
    // Ignore unlisten errors.
  }
}

/**
 * Local speech recognition engine backed by Tauri commands and the `clio-voice` helper.
 * Exposes `faintTailWords = 3` so the composer renders the last three words faint
 * while the local streaming model may still revise them.
 */
export class DesktopLocalVoiceEngine implements VoiceEngine {
  readonly faintTailWords = 3;

  private readonly config: DesktopLocalEngineConfig;
  private activeSession: LocalVoiceSession | null = null;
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
    const previous = this.activeSession;
    if (previous) {
      this.cancelSession(previous);
      if (previous.nativeStartCalled) {
        await voiceLocalDiscard(previous.id).catch(() => undefined);
      }
    }

    const session: LocalVoiceSession = {
      id: `voice-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      cancelled: false,
      finishStarted: false,
      finishCompleted: false,
      closed: false,
      nativeStartCalled: false,
      nativeStartSettled: false,
      unlisteners: [],
    };
    this.activeSession = session;
    this.lastText = '';

    const isLive = () =>
      !session.cancelled &&
      !session.finishStarted &&
      !session.closed &&
      this.activeSession === session;

    const attach = (promise: Promise<UnlistenFn>): Promise<void> =>
      promise.then((unlisten) => {
        if (!isLive()) {
          safeUnlisten(unlisten);
          return;
        }
        session.unlisteners.push(unlisten);
      });

    try {
      await Promise.all([
        attach(
          listenVoiceLocalText((payload) => {
            if (payload.session_id !== session.id || !isLive()) return;
            this.lastText = payload.text;
            for (const listener of this.textListeners) listener(payload.text, false);
          }),
        ),
        attach(
          listenVoiceLevel((payload) => {
            if (payload.session_id !== session.id || !isLive()) return;
            for (const listener of this.levelListeners) listener(payload.level);
          }),
        ),
        attach(
          listenVoiceLocalProblem((payload) => {
            if (payload.session_id !== session.id || !isLive()) return;
            this.teardownSession(session);
            for (const listener of this.problemListeners) listener(payload.problem);
          }),
        ),
      ]);
    } catch (error) {
      this.teardownSession(session);
      throw error;
    }

    if (!isLive()) {
      this.teardownSession(session);
      return { usingDefaultFallback: false };
    }

    session.nativeStartCalled = true;
    let result: Awaited<ReturnType<typeof voiceLocalStart>>;
    try {
      result = await voiceLocalStart({
        sessionId: session.id,
        modelId: this.config.modelId,
        language: options.language ?? null,
        hotwords: buildLocalHotwords(options.terms, options.strength),
        strength: VOICE_STRENGTH_SCORE[options.strength],
        deviceId: this.config.deviceId,
        pauseMedia: this.config.pauseMedia,
        threads: this.config.threads,
        keepLoadedMinutes: this.config.keepLoadedMinutes,
      });
    } catch (error) {
      session.nativeStartSettled = true;
      const finishInFlight =
        session.finishStarted &&
        !session.finishCompleted &&
        !session.cancelled &&
        this.activeSession === session;
      if (finishInFlight) {
        return { usingDefaultFallback: false };
      }
      const alreadyTerminated =
        session.cancelled ||
        session.finishStarted ||
        session.finishCompleted ||
        session.closed ||
        this.activeSession !== session;
      this.teardownSession(session);
      if (alreadyTerminated) {
        return { usingDefaultFallback: false };
      }
      throw error;
    }

    session.nativeStartSettled = true;

    const finishInFlight =
      session.finishStarted &&
      !session.finishCompleted &&
      !session.cancelled &&
      this.activeSession === session;
    if (finishInFlight) {
      // Finish is already in flight on Rust for this exact session ID.
      // Do NOT send voiceLocalDiscard here: Rust EngineCmd::Discard actively resolves
      // an in-progress finishing_reply with an empty string, which would erase the
      // dictated sentence when Start's IPC reply merely lagged behind Finish.
      // finish()'s finally block owns teardown once voiceLocalFinish settles.
      return { usingDefaultFallback: false };
    }

    if (
      session.cancelled ||
      session.finishCompleted ||
      session.closed ||
      this.activeSession !== session
    ) {
      this.teardownSession(session);
      if (result.ok) {
        // Truly late native start resolved after Discard or after Finish already completed:
        // discard by this exact session ID so capture cannot remain open or affect a newer session.
        await voiceLocalDiscard(session.id).catch(() => undefined);
      }
      return { usingDefaultFallback: false };
    }

    if (!result.ok) {
      this.teardownSession(session);
      for (const listener of this.problemListeners) listener(result.problem);
      throw result.problem;
    }

    return { usingDefaultFallback: result.using_default_fallback };
  }

  async finish(): Promise<string> {
    const session = this.activeSession;
    if (!session || session.cancelled || session.closed) return this.lastText;

    if (!session.nativeStartCalled) {
      // Finish arrived before native start was invoked; cancel cleanly without starting mic.
      session.finishStarted = true;
      session.finishCompleted = true;
      this.teardownSession(session);
      return this.lastText;
    }

    session.finishStarted = true;
    try {
      // Send voiceLocalFinish immediately by session ID without awaiting an unresolved
      // voiceLocalStart: Rust reserves its Starting slot before the first await and
      // releases it immediately on voice_local_finish(session_id), preventing a delayed
      // permission/storage prompt from opening the mic after push-to-talk release, while
      // still flushing and returning final text for normal running dictation.
      const response = await voiceLocalFinish(session.id);
      if (session.cancelled) {
        return this.lastText;
      }
      const finalText = response?.text ?? this.lastText;
      this.lastText = finalText;
      for (const listener of this.textListeners) listener(finalText, true);
      return finalText;
    } finally {
      session.finishCompleted = true;
      this.teardownSession(session);
    }
  }

  async discard(): Promise<void> {
    const session = this.activeSession;
    if (!session) return;
    const shouldDiscardNative = session.nativeStartCalled;
    this.cancelSession(session);
    if (shouldDiscardNative) {
      await voiceLocalDiscard(session.id).catch(() => undefined);
    }
  }

  private cancelSession(session: LocalVoiceSession): void {
    session.cancelled = true;
    this.teardownSession(session);
  }

  private teardownSession(session: LocalVoiceSession): void {
    session.closed = true;
    if (this.activeSession === session) {
      this.activeSession = null;
    }
    const current = session.unlisteners;
    session.unlisteners = [];
    for (const unlisten of current) {
      safeUnlisten(unlisten);
    }
  }
}
