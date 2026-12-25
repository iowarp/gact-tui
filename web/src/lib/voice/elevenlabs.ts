import type {
  VoiceCaptureChunk,
  VoiceElevenLabsTokenResult,
  VoiceProblem,
} from '@/tauri/voice';
import { buildElevenLabsKeyterms } from './engine-terms';
import { resolveElevenLabsLanguageCode } from './languages';
import type { VoiceEngine, VoiceEngineStartOptions } from './types';

export const ELEVENLABS_REALTIME_URL = 'wss://api.elevenlabs.io/v1/speech-to-text/realtime';
export const ELEVENLABS_MODEL_ID = 'scribe_v3_live';
export const ELEVENLABS_COMMIT_PAUSE_MIN_MS = 20_000;
export const ELEVENLABS_SILENCE_THRESHOLD = 0.04;
export const ELEVENLABS_SILENCE_DURATION_MS = 500;
export const ELEVENLABS_FINISH_TIMEOUT_MS = 4_000;
export const ELEVENLABS_HANDSHAKE_TIMEOUT_MS = 8_000;
export const ELEVENLABS_COMMIT_ACK_TIMEOUT_MS = 8_000;
export const ELEVENLABS_TOKEN_TIMEOUT_MS = 10_000;
export const ELEVENLABS_MAX_RECONNECT_ATTEMPTS = 3;

export interface WebSocketLike {
  readonly readyState: number;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  onclose: ((event: { code?: number; reason?: string }) => void) | null;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

export interface AudioSourceHandle {
  usingDefaultFallback: boolean;
  stop: (options?: { flush?: boolean }) => Promise<void>;
}

export type AudioSourceStarter = (
  onChunk: (chunk: VoiceCaptureChunk) => void,
  options?: { signal?: AbortSignal },
) => Promise<{ ok: true; handle: AudioSourceHandle } | { ok: false; problem: VoiceProblem }>;

export interface ElevenLabsEngineOptions {
  fetchToken: (options?: { signal?: AbortSignal }) => Promise<VoiceElevenLabsTokenResult>;
  startAudio: AudioSourceStarter;
  wsUrl?: string;
  createWebSocket?: WebSocketFactory;
  now?: () => number;
  commitMinIntervalMs?: number;
  silenceDurationMs?: number;
  finishTimeoutMs?: number;
  handshakeTimeoutMs?: number;
  commitAckTimeoutMs?: number;
  tokenTimeoutMs?: number;
  reconnectDelayMs?: number;
}

interface ElevenLabsIncomingMessage {
  message_type?: string;
  text?: string;
  error?: string;
  code?: string;
}

function defaultWebSocketFactory(url: string): WebSocketLike {
  return new WebSocket(url) as unknown as WebSocketLike;
}

function joinTranscript(committed: readonly string[], partial: string): string {
  const parts = [...committed.map((c) => c.trim()).filter(Boolean)];
  const p = partial.trim();
  if (p) parts.push(p);
  return parts.join(' ');
}

export function buildElevenLabsRealtimeUrl(params: {
  baseUrl: string;
  token: string;
  language?: string;
  keyterms: readonly string[];
}): string {
  const url = new URL(params.baseUrl);
  url.searchParams.set('model_id', ELEVENLABS_MODEL_ID);
  url.searchParams.set('audio_format', 'pcm_16000');
  url.searchParams.set('commit_strategy', 'manual');
  url.searchParams.set('token', params.token);
  const languageCode = resolveElevenLabsLanguageCode(params.language);
  if (languageCode) {
    url.searchParams.set('language_code', languageCode);
  }
  for (const term of params.keyterms) {
    url.searchParams.append('keyterms', term);
  }
  return url.toString();
}

export function mapTokenFailureToProblem(
  result: Extract<VoiceElevenLabsTokenResult, { ok: false }>,
): VoiceProblem {
  if (result.code === 'quota_exceeded') {
    return { code: 'elevenlabs_quota_exceeded', message: result.message };
  }
  if (result.code === 'key_rejected' || result.code === 'no_key') {
    return { code: 'elevenlabs_key_rejected', message: result.message };
  }
  return { code: 'elevenlabs_unreachable', message: result.message };
}

interface SequencedAudioFrame {
  seq: number;
  pcm16_base64: string;
}

/**
 * Shared ElevenLabs Scribe realtime client used identically on Desktop and Browser.
 * Captures immediately and buffers audio before `session_started` and since the
 * last acknowledged commit so reconnects replay only unacknowledged frames with
 * zero lost speech.
 */
export class ElevenLabsVoiceEngine implements VoiceEngine {
  private readonly fetchToken: (options?: {
    signal?: AbortSignal;
  }) => Promise<VoiceElevenLabsTokenResult>;
  private readonly startAudio: AudioSourceStarter;
  private readonly wsUrl: string;
  private readonly createWebSocket: WebSocketFactory;
  private readonly now: () => number;
  private readonly commitMinIntervalMs: number;
  private readonly silenceDurationMs: number;
  private readonly finishTimeoutMs: number;
  private readonly handshakeTimeoutMs: number;
  private readonly commitAckTimeoutMs: number;
  private readonly tokenTimeoutMs: number;
  private readonly reconnectDelayMs: number;

  private textListeners = new Set<(text: string, settled: boolean) => void>();
  private levelListeners = new Set<(level: number) => void>();
  private problemListeners = new Set<(problem: VoiceProblem) => void>();

  private runId = 0;
  private audioHandle: AudioSourceHandle | null = null;
  private audioAbortController: AbortController | null = null;
  private pendingAudioStart: Promise<void> | null = null;
  private startupWake: (() => void) | null = null;
  private tokenAbortController: AbortController | null = null;
  private tokenTimer: ReturnType<typeof setTimeout> | null = null;
  private startupSettled = false;
  private captureStopped = false;
  private pendingFinishToken: string | null = null;
  private pendingFinishRunId = 0;
  private terminalProblem: VoiceProblem | null = null;
  private ws: WebSocketLike | null = null;
  private active = false;
  private finishing = false;
  private discarded = false;
  private sessionStarted = false;
  private reconnectScheduled = false;
  private reconnectAttempts = 0;
  private bestPartialLengthOnUncommitted = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private handshakeTimer: ReturnType<typeof setTimeout> | null = null;
  private commitAckTimer: ReturnType<typeof setTimeout> | null = null;
  private replayPendingCommitOnReconnect = false;

  private language: string | undefined;
  private keyterms: string[] = [];

  private committedSegments: string[] = [];
  private partialText = '';
  private nextFrameSeq = 1;
  /** Audio frames captured since the last acknowledged `committed_transcript`. */
  private uncommittedAudio: SequencedAudioFrame[] = [];
  /** Highest frame seq sent on the current WebSocket connection. */
  private lastSentFrameSeq = 0;
  /** FIFO queue of frame seq watermarks for in-flight commits awaiting `committed_transcript`. */
  private pendingCommitWatermarks: number[] = [];
  /** True once the final finish commit has been sent on the current socket. */
  private finalCommitSent = false;

  private lastCommitAt = 0;
  private silenceStartAt: number | null = null;
  private finishResolve: ((text: string) => void) | null = null;
  private finishReject: ((problem: VoiceProblem) => void) | null = null;
  private finishTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: ElevenLabsEngineOptions) {
    this.fetchToken = options.fetchToken;
    this.startAudio = options.startAudio;
    this.wsUrl = options.wsUrl ?? ELEVENLABS_REALTIME_URL;
    this.createWebSocket = options.createWebSocket ?? defaultWebSocketFactory;
    this.now = options.now ?? (() => Date.now());
    this.commitMinIntervalMs = options.commitMinIntervalMs ?? ELEVENLABS_COMMIT_PAUSE_MIN_MS;
    this.silenceDurationMs = options.silenceDurationMs ?? ELEVENLABS_SILENCE_DURATION_MS;
    this.finishTimeoutMs = options.finishTimeoutMs ?? ELEVENLABS_FINISH_TIMEOUT_MS;
    this.handshakeTimeoutMs = options.handshakeTimeoutMs ?? ELEVENLABS_HANDSHAKE_TIMEOUT_MS;
    this.commitAckTimeoutMs = options.commitAckTimeoutMs ?? ELEVENLABS_COMMIT_ACK_TIMEOUT_MS;
    this.tokenTimeoutMs = options.tokenTimeoutMs ?? ELEVENLABS_TOKEN_TIMEOUT_MS;
    this.reconnectDelayMs = options.reconnectDelayMs ?? 150;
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

  private emitText(settled: boolean): void {
    const combined = joinTranscript(this.committedSegments, settled ? '' : this.partialText);
    for (const listener of this.textListeners) listener(combined, settled);
  }

  private emitLevel(level: number): void {
    for (const listener of this.levelListeners) listener(level);
  }

  private emitProblem(problem: VoiceProblem): void {
    for (const listener of this.problemListeners) listener(problem);
  }

  async start(options: VoiceEngineStartOptions): Promise<{ usingDefaultFallback: boolean }> {
    const myRunId = ++this.runId;
    this.startupWake?.();
    this.startupWake = null;
    this.audioAbortController?.abort();
    this.audioAbortController = new AbortController();
    const audioSignal = this.audioAbortController.signal;
    this.clearTokenWait();
    this.clearReconnectTimer();
    this.cleanupSocket();
    await this.stopAudio({ flush: false });

    this.active = true;
    this.finishing = false;
    this.discarded = false;
    this.startupSettled = false;
    this.captureStopped = false;
    this.pendingFinishToken = null;
    this.pendingFinishRunId = 0;
    this.terminalProblem = null;
    this.sessionStarted = false;
    this.reconnectScheduled = false;
    this.reconnectAttempts = 0;
    this.bestPartialLengthOnUncommitted = 0;
    this.replayPendingCommitOnReconnect = false;
    this.committedSegments = [];
    this.partialText = '';
    this.nextFrameSeq = 1;
    this.uncommittedAudio = [];
    this.lastSentFrameSeq = 0;
    this.pendingCommitWatermarks = [];
    this.finalCommitSent = false;
    this.lastCommitAt = this.now();
    this.silenceStartAt = null;
    this.language = options.language;
    this.keyterms = buildElevenLabsKeyterms(options.terms, options.strength);

    let audioResult:
      | { ok: true; handle: AudioSourceHandle }
      | { ok: false; problem: VoiceProblem }
      | null = null;
    let tokenResult: VoiceElevenLabsTokenResult | null = null;
    let firstFailure: 'audio' | 'token' | null = null;
    let audioSettled = false;
    let tokenSettled = false;
    let resolveStartup!: () => void;
    const startupDone = new Promise<void>((resolve) => {
      resolveStartup = resolve;
    });
    const settleStartup = () => {
      if (this.startupWake === settleStartup) this.startupWake = null;
      resolveStartup();
    };
    this.startupWake = settleStartup;

    // Start audio capture and token fetch concurrently, settling each independently so:
    // - A healthy permission prompt has no artificial deadline while token is already ok.
    // - Whichever arm fails first surfaces immediately (even if a non-cooperative browser
    //   getUserMedia permission prompt ignores abort) while any late handle is disposed
    //   without affecting a newer session.
    const audioTask = this.startAudio(
      (chunk) => {
        if (this.runId !== myRunId) return;
        this.handleAudioChunk(chunk);
      },
      { signal: audioSignal },
    )
      .then(async (res) => {
        audioResult = res;
        audioSettled = true;
        if (res.ok) {
          // If finish() is actively awaiting startup (not timed out, aborted, or discarded),
          // hand the handle over so finish() owns the flush/drain. Otherwise stop immediately.
          if (
            this.runId !== myRunId ||
            this.discarded ||
            !this.active ||
            this.captureStopped ||
            audioSignal.aborted
          ) {
            await res.handle.stop({ flush: false }).catch(() => undefined);
          } else {
            this.audioHandle = res.handle;
          }
          if (tokenSettled || this.runId !== myRunId || this.discarded) {
            settleStartup();
          }
        } else {
          if (firstFailure === null) firstFailure = 'audio';
          if (this.runId === myRunId) {
            this.clearTokenWait();
          }
          settleStartup();
        }
      })
      .catch((error: unknown) => {
        audioResult = {
          ok: false,
          problem:
            error && typeof error === 'object' && 'code' in error
              ? (error as VoiceProblem)
              : { code: 'capture_failed' },
        };
        audioSettled = true;
        if (firstFailure === null) firstFailure = 'audio';
        if (this.runId === myRunId) {
          this.clearTokenWait();
        }
        settleStartup();
      });
    const startupAudioWait = Promise.race([audioTask, startupDone]);
    this.pendingAudioStart = startupAudioWait;

    const tokenTask = this.fetchTokenBounded(myRunId)
      .then((res) => {
        tokenResult = res;
        tokenSettled = true;
        if (!res.ok) {
          if (firstFailure === null) firstFailure = 'token';
          if (
            firstFailure === 'token' &&
            !this.audioHandle &&
            !this.discarded &&
            this.runId === myRunId
          ) {
            this.audioAbortController?.abort();
          }
          settleStartup();
        } else if (audioSettled || this.runId !== myRunId || this.discarded) {
          settleStartup();
        }
      })
      .catch(() => {
        tokenResult = { ok: false, code: 'unreachable' };
        tokenSettled = true;
        if (firstFailure === null) firstFailure = 'token';
        if (
          firstFailure === 'token' &&
          !this.audioHandle &&
          !this.discarded &&
          this.runId === myRunId
        ) {
          this.audioAbortController?.abort();
        }
        settleStartup();
      });
    void tokenTask;

    await startupDone;

    if (this.pendingAudioStart === startupAudioWait) this.pendingAudioStart = null;
    if (this.runId === myRunId) {
      this.startupSettled = true;
    }

    if (this.runId !== myRunId || this.discarded || !this.active) {
      if (this.runId === myRunId) {
        await this.stopAudio({ flush: false });
      }
      return { usingDefaultFallback: false };
    }

    const resolvedAudio = audioResult as
      | { ok: true; handle: AudioSourceHandle }
      | { ok: false; problem: VoiceProblem }
      | null;
    const resolvedToken = tokenResult as VoiceElevenLabsTokenResult | null;

    if (firstFailure === 'token' && resolvedToken && !resolvedToken.ok) {
      const problem = mapTokenFailureToProblem(resolvedToken);
      this.failWithProblem(problem);
      throw problem;
    }

    if (!resolvedAudio || !resolvedAudio.ok) {
      const problem: VoiceProblem =
        resolvedAudio?.ok === false ? resolvedAudio.problem : { code: 'capture_failed' };
      this.failWithProblem(problem);
      throw problem;
    }

    if (!resolvedToken || !resolvedToken.ok) {
      const problem = mapTokenFailureToProblem(
        resolvedToken ?? { ok: false, code: 'unreachable' },
      );
      this.failWithProblem(problem);
      throw problem;
    }

    // If finish() is already running:
    // - While capture is still draining (!captureStopped), defer the no-data decision to
    //   finish() by stashing the token so trailing partial audio is never dropped.
    // - Once captureStopped is true, we know every drained frame has arrived: resolve
    //   immediately without opening a socket if nothing was captured.
    if (this.finishing) {
      if (!this.captureStopped) {
        this.pendingFinishToken = resolvedToken.token;
        this.pendingFinishRunId = myRunId;
        return { usingDefaultFallback: resolvedAudio.handle.usingDefaultFallback };
      }
      const hasData =
        this.uncommittedAudio.length > 0 ||
        this.partialText.trim().length > 0 ||
        this.pendingCommitWatermarks.length > 0;
      if (!hasData) {
        const final = this.finalizeTranscript();
        this.resolveFinish(final);
        return { usingDefaultFallback: resolvedAudio.handle.usingDefaultFallback };
      }
    }

    if (!this.openSocket(resolvedToken.token, myRunId)) {
      throw { code: 'elevenlabs_unreachable' } satisfies VoiceProblem;
    }
    return { usingDefaultFallback: resolvedAudio.handle.usingDefaultFallback };
  }

  async finish(): Promise<string> {
    if (!this.active || this.discarded) {
      return joinTranscript(this.committedSegments, this.partialText);
    }
    const myRunId = this.runId;
    this.finishing = true;

    // Wait for an in-flight audio start up to finishTimeoutMs (so a stuck browser mic
    // permission dialog or stalled AudioContext.resume() can never hang finish() forever),
    // then stop capture with flush=true so any trailing partial worklet chunk drains into
    // uncommittedAudio BEFORE sending the final commit.
    if (this.pendingAudioStart) {
      let timedOut = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      await Promise.race([
        this.pendingAudioStart.catch(() => undefined),
        new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            timedOut = true;
            resolve();
          }, this.finishTimeoutMs);
        }),
      ]);
      if (timer) clearTimeout(timer);
      if (this.runId !== myRunId || this.discarded || !this.active) {
        return joinTranscript(this.committedSegments, this.partialText);
      }
      if (timedOut) {
        this.captureStopped = true;
        this.audioAbortController?.abort();
        const problem: VoiceProblem = { code: 'capture_failed' };
        this.failWithProblem(problem);
        throw problem;
      }
    }
    await this.stopAudio({ flush: true });
    if (this.runId !== myRunId) {
      return joinTranscript(this.committedSegments, this.partialText);
    }
    this.captureStopped = true;

    if (this.terminalProblem && !this.discarded) {
      throw this.terminalProblem;
    }

    if (!this.active || this.discarded) {
      return joinTranscript(this.committedSegments, this.partialText);
    }

    const pendingToken = this.pendingFinishToken;
    const pendingTokenRunId = this.pendingFinishRunId;
    this.pendingFinishToken = null;

    const hasOpenReadySocket = Boolean(
      this.ws && this.ws.readyState === 1 && this.sessionStarted,
    );
    const hasPendingConnection =
      !this.startupSettled ||
      Boolean(pendingToken) ||
      this.reconnectScheduled ||
      Boolean(
        this.ws &&
          (this.ws.readyState === 0 || (this.ws.readyState === 1 && !this.sessionStarted)),
      );
    const hasUncommitted =
      this.uncommittedAudio.length > 0 ||
      this.partialText.trim().length > 0 ||
      this.pendingCommitWatermarks.length > 0;

    // Nothing captured and startup has already settled (capture is already drained).
    if (!hasUncommitted && this.startupSettled) {
      const final = this.finalizeTranscript();
      this.replayPendingCommitOnReconnect = false;
      this.clearTokenWait();
      this.clearReconnectTimer();
      this.cleanupSocket();
      this.active = false;
      this.finishing = false;
      return final;
    }

    if (!hasOpenReadySocket && !hasPendingConnection) {
      // Uncommitted audio exists but no socket or reconnect is alive — surface error cleanly.
      const problem: VoiceProblem = { code: 'elevenlabs_unreachable' };
      this.failWithProblem(problem);
      throw problem;
    }

    return new Promise<string>((resolve, reject) => {
      this.finishResolve = resolve;
      this.finishReject = reject;

      this.finishTimer = setTimeout(() => {
        if (!this.finishReject && !this.finishResolve) return;
        const problem: VoiceProblem = { code: 'elevenlabs_unreachable' };
        this.failWithProblem(problem);
      }, this.finishTimeoutMs);

      if (hasOpenReadySocket) {
        this.flushPendingFramesAndFinalCommit();
      } else if (pendingToken && !this.ws) {
        this.openSocket(pendingToken, pendingTokenRunId);
      }
      // Otherwise startup or session_started (including after reconnect) will flush and send
      // the final commit as soon as the socket becomes ready.
    });
  }

  async discard(): Promise<void> {
    this.runId += 1;
    this.discarded = true;
    this.active = false;
    this.finishing = false;
    this.captureStopped = true;
    this.pendingFinishToken = null;
    this.terminalProblem = null;
    this.reconnectScheduled = false;
    this.replayPendingCommitOnReconnect = false;
    this.pendingAudioStart = null;
    this.startupWake?.();
    this.startupWake = null;
    this.audioAbortController?.abort();
    this.audioAbortController = null;
    this.clearTokenWait();
    this.clearReconnectTimer();
    this.clearFinishWaiter(true);
    this.cleanupSocket();
    // Do NOT await an in-flight startAudio() (it may be blocked indefinitely on a browser
    // microphone permission prompt); aborting audioAbortController plus the runId/discarded
    // check in start()'s audioTask.then() guarantees any late-resolving handle is stopped
    // immediately without flushing discarded audio.
    await this.stopAudio({ flush: false });
    this.committedSegments = [];
    this.partialText = '';
    this.bestPartialLengthOnUncommitted = 0;
    this.uncommittedAudio = [];
    this.pendingCommitWatermarks = [];
    this.finalCommitSent = false;
  }

  private finalizeTranscript(): string {
    if (this.partialText.trim()) {
      this.committedSegments.push(this.partialText.trim());
      this.partialText = '';
    }
    const final = joinTranscript(this.committedSegments, '');
    this.emitText(true);
    return final;
  }

  private resolveFinish(finalText: string): void {
    if (this.finishTimer) {
      clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
    const resolve = this.finishResolve;
    this.finishResolve = null;
    this.finishReject = null;
    this.replayPendingCommitOnReconnect = false;
    this.clearTokenWait();
    this.clearReconnectTimer();
    this.cleanupSocket();
    this.active = false;
    this.finishing = false;
    if (resolve) resolve(finalText);
  }

  private clearFinishWaiter(resolveWithCurrent: boolean): void {
    if (this.finishTimer) {
      clearTimeout(this.finishTimer);
      this.finishTimer = null;
    }
    const resolve = this.finishResolve;
    this.finishResolve = null;
    this.finishReject = null;
    if (resolveWithCurrent && resolve) {
      resolve(joinTranscript(this.committedSegments, this.partialText));
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.reconnectScheduled = false;
  }

  private clearTokenWait(): void {
    if (this.tokenTimer) {
      clearTimeout(this.tokenTimer);
      this.tokenTimer = null;
    }
    if (this.tokenAbortController) {
      this.tokenAbortController.abort();
      this.tokenAbortController = null;
    }
  }

  private fetchTokenBounded(expectedRunId: number): Promise<VoiceElevenLabsTokenResult> {
    this.clearTokenWait();
    if (this.runId !== expectedRunId || !this.active || this.discarded) {
      return Promise.resolve({ ok: false, code: 'unreachable' });
    }
    const controller = new AbortController();
    this.tokenAbortController = controller;

    return new Promise<VoiceElevenLabsTokenResult>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const finish = (result: VoiceElevenLabsTokenResult) => {
        if (settled) return;
        settled = true;
        if (timer !== null) {
          clearTimeout(timer);
          if (this.tokenTimer === timer) this.tokenTimer = null;
        }
        if (this.tokenAbortController === controller) {
          this.tokenAbortController = null;
        }
        resolve(result);
      };

      if (this.tokenTimeoutMs > 0 && Number.isFinite(this.tokenTimeoutMs)) {
        timer = setTimeout(() => {
          controller.abort();
          finish({ ok: false, code: 'unreachable' });
        }, this.tokenTimeoutMs);
        this.tokenTimer = timer;
      }

      const onAbort = () => finish({ ok: false, code: 'unreachable' });
      controller.signal.addEventListener('abort', onAbort, { once: true });

      let pending: Promise<VoiceElevenLabsTokenResult>;
      try {
        pending = Promise.resolve(this.fetchToken({ signal: controller.signal }));
      } catch {
        controller.signal.removeEventListener('abort', onAbort);
        finish({ ok: false, code: 'unreachable' });
        return;
      }
      pending.then(
        (res) => {
          controller.signal.removeEventListener('abort', onAbort);
          finish(res);
        },
        () => {
          controller.signal.removeEventListener('abort', onAbort);
          finish({ ok: false, code: 'unreachable' });
        },
      );
    });
  }

  private clearHandshakeTimer(): void {
    if (this.handshakeTimer) {
      clearTimeout(this.handshakeTimer);
      this.handshakeTimer = null;
    }
  }

  private startHandshakeTimer(ws: WebSocketLike, expectedRunId: number): void {
    this.clearHandshakeTimer();
    if (!(this.handshakeTimeoutMs > 0 && Number.isFinite(this.handshakeTimeoutMs))) return;
    this.handshakeTimer = setTimeout(() => {
      this.handshakeTimer = null;
      if (
        this.ws !== ws ||
        this.runId !== expectedRunId ||
        !this.active ||
        this.discarded ||
        this.sessionStarted
      ) {
        return;
      }
      this.cleanupSocket();
      void this.reconnect(expectedRunId);
    }, this.handshakeTimeoutMs);
  }

  private clearCommitAckTimer(): void {
    if (this.commitAckTimer) {
      clearTimeout(this.commitAckTimer);
      this.commitAckTimer = null;
    }
  }

  private startCommitAckTimer(ws: WebSocketLike, expectedRunId: number): void {
    this.clearCommitAckTimer();
    if (!(this.commitAckTimeoutMs > 0 && Number.isFinite(this.commitAckTimeoutMs))) return;
    this.commitAckTimer = setTimeout(() => {
      this.commitAckTimer = null;
      if (
        this.ws !== ws ||
        this.runId !== expectedRunId ||
        !this.active ||
        this.discarded ||
        this.pendingCommitWatermarks.length === 0
      ) {
        return;
      }
      if (!this.finishing) {
        this.replayPendingCommitOnReconnect = true;
      }
      this.cleanupSocket();
      void this.reconnect(expectedRunId);
    }, this.commitAckTimeoutMs);
  }

  private async stopAudio(options?: { flush?: boolean }): Promise<void> {
    const handle = this.audioHandle;
    this.audioHandle = null;
    if (handle) {
      await handle.stop(options).catch(() => undefined);
    }
  }

  private cleanupSocket(): void {
    this.clearHandshakeTimer();
    this.clearCommitAckTimer();
    const ws = this.ws;
    this.ws = null;
    this.sessionStarted = false;
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onerror = null;
      ws.onclose = null;
      try {
        if (ws.readyState === 0 || ws.readyState === 1) {
          ws.close(1000, 'done');
        }
      } catch {
        // Ignore close errors.
      }
    }
  }

  private openSocket(token: string, expectedRunId: number): boolean {
    if (this.runId !== expectedRunId || !this.active || this.discarded) return false;
    this.cleanupSocket();
    // Each new connection starts with no sent frames or in-flight commits on this socket;
    // all remaining `uncommittedAudio` frames will be flushed on `session_started`.
    this.lastSentFrameSeq = 0;
    this.pendingCommitWatermarks = [];
    this.finalCommitSent = false;

    let ws: WebSocketLike;
    try {
      const url = buildElevenLabsRealtimeUrl({
        baseUrl: this.wsUrl,
        token,
        language: this.language,
        keyterms: this.keyterms,
      });
      ws = this.createWebSocket(url);
    } catch {
      this.failWithProblem({ code: 'elevenlabs_unreachable' });
      return false;
    }

    this.ws = ws;
    this.sessionStarted = false;

    ws.onmessage = (event) => {
      if (this.ws !== ws || this.runId !== expectedRunId || this.discarded) return;
      this.handleSocketMessage(event.data, expectedRunId);
    };

    ws.onerror = () => {
      // Actual recovery runs in onclose so errors + closes don't double-trigger reconnect.
    };

    ws.onclose = (event) => {
      if (this.ws !== ws || this.runId !== expectedRunId || this.discarded) return;
      this.clearHandshakeTimer();
      this.clearCommitAckTimer();
      this.ws = null;
      this.sessionStarted = false;
      this.handleSocketClose(event?.code, expectedRunId);
    };

    // Bound waiting for `session_started` so an open or connecting socket that never
    // completes the protocol handshake recovers via the bounded reconnect path.
    this.startHandshakeTimer(ws, expectedRunId);

    return true;
  }

  private flushUnsentFrames(): boolean {
    for (const frame of this.uncommittedAudio) {
      if (frame.seq > this.lastSentFrameSeq) {
        if (!this.sendAudioChunk(frame.pcm16_base64, false)) {
          return false;
        }
        this.lastSentFrameSeq = frame.seq;
      }
    }
    return true;
  }

  private flushPendingFramesAndFinalCommit(): void {
    // Wait until stopAudio() has finished flushing tail frames before sending the final commit.
    if (!this.captureStopped) return;
    if (!this.flushUnsentFrames()) return;
    if (!this.finalCommitSent) {
      const hasUnackedData =
        this.uncommittedAudio.length > 0 || this.partialText.trim().length > 0;
      const latestWatermark =
        this.pendingCommitWatermarks[this.pendingCommitWatermarks.length - 1] ?? 0;
      const hasFramesAfterLastCommit = this.lastSentFrameSeq > latestWatermark;

      if (
        hasFramesAfterLastCommit ||
        (this.pendingCommitWatermarks.length === 0 && hasUnackedData)
      ) {
        if (!this.sendCommit()) return;
      }
      this.finalCommitSent = true;
    }

    // If no commits are in flight (all frames were already committed before Finish), resolve now.
    if (this.finalCommitSent && this.pendingCommitWatermarks.length === 0) {
      const final = this.finalizeTranscript();
      this.resolveFinish(final);
    }
  }

  private handleSocketMessage(raw: unknown, expectedRunId: number): void {
    if (typeof raw !== 'string') return;
    let msg: ElevenLabsIncomingMessage;
    try {
      msg = JSON.parse(raw) as ElevenLabsIncomingMessage;
    } catch {
      return;
    }

    const type = msg.message_type;
    if (type === 'session_started') {
      this.clearHandshakeTimer();
      this.sessionStarted = true;
      // Do NOT reset reconnectAttempts on bare handshake: reset only once the server
      // makes meaningful transcription progress (committed_transcript or new non-empty
      // partial_transcript), so repeated immediate post-handshake drops/rate_limited
      // errors stay strictly bounded.

      // Flush every unacknowledged frame in order (works identically for initial startup
      // pre-session_started frames and for mid-stream reconnect replay).
      if (!this.flushUnsentFrames()) {
        return;
      }

      if (this.finishing) {
        this.replayPendingCommitOnReconnect = false;
        this.flushPendingFramesAndFinalCommit();
      } else if (this.replayPendingCommitOnReconnect && this.uncommittedAudio.length > 0) {
        if (this.sendCommit()) {
          this.replayPendingCommitOnReconnect = false;
        }
      }
      return;
    }

    if (type === 'partial_transcript') {
      const nextPartial = typeof msg.text === 'string' ? msg.text : '';
      const trimmed = nextPartial.trim();
      const hasOutstandingCommit =
        this.pendingCommitWatermarks.length > 0 || this.replayPendingCommitOnReconnect;
      if (!hasOutstandingCommit && trimmed.length > this.bestPartialLengthOnUncommitted) {
        this.reconnectAttempts = 0;
        this.bestPartialLengthOnUncommitted = trimmed.length;
      }
      this.partialText = nextPartial;
      this.emitText(false);
      return;
    }

    if (type === 'committed_transcript' || type === 'committed_transcript_with_timestamps') {
      this.clearCommitAckTimer();
      this.replayPendingCommitOnReconnect = false;
      this.reconnectAttempts = 0;
      this.bestPartialLengthOnUncommitted = 0;
      const committed = typeof msg.text === 'string' ? msg.text.trim() : '';
      if (committed) {
        this.committedSegments.push(committed);
      }
      this.partialText = '';

      // Drop ONLY audio frames up through the watermark of the commit being acknowledged,
      // preserving any newer frames captured after that commit was sent.
      const ackedWatermark = this.pendingCommitWatermarks.shift();
      if (ackedWatermark !== undefined) {
        this.uncommittedAudio = this.uncommittedAudio.filter(
          (frame) => frame.seq > ackedWatermark,
        );
      } else {
        this.uncommittedAudio = [];
      }
      if (this.pendingCommitWatermarks.length > 0 && this.ws) {
        this.startCommitAckTimer(this.ws, expectedRunId);
      }
      this.lastCommitAt = this.now();
      this.emitText(true);

      // Only resolve Finish once the final commit has been sent AND every commit
      // (including any earlier in-flight pause commit) has been acknowledged.
      if (
        this.finishing &&
        this.finalCommitSent &&
        this.pendingCommitWatermarks.length === 0
      ) {
        const final = joinTranscript(this.committedSegments, '');
        this.resolveFinish(final);
      }
      return;
    }

    if (type === 'auth_error' || type === 'invalid_api_key') {
      this.failWithProblem({ code: 'elevenlabs_key_rejected', message: msg.error });
      return;
    }

    if (type === 'quota_exceeded') {
      this.failWithProblem({ code: 'elevenlabs_quota_exceeded', message: msg.error });
      return;
    }

    if (type === 'session_time_limit_exceeded') {
      if (!this.finishing && this.pendingCommitWatermarks.length > 0) {
        this.replayPendingCommitOnReconnect = true;
      }
      this.cleanupSocket();
      void this.reconnect(expectedRunId);
      return;
    }

    if (
      type === 'error' ||
      type === 'input_error' ||
      type === 'transcriber_error' ||
      type === 'commit_throttled' ||
      type === 'rate_limited'
    ) {
      const code = msg.code ?? '';
      if (code.includes('auth') || code.includes('key')) {
        this.failWithProblem({ code: 'elevenlabs_key_rejected', message: msg.error });
        return;
      }
      if (code.includes('quota')) {
        this.failWithProblem({ code: 'elevenlabs_quota_exceeded', message: msg.error });
        return;
      }
      // Recover transient provider errors via bounded reconnect + replay of unacknowledged
      // frames so speech is never silently lost.
      if (!this.finishing && this.pendingCommitWatermarks.length > 0) {
        this.replayPendingCommitOnReconnect = true;
      }
      this.cleanupSocket();
      void this.reconnect(expectedRunId);
    }
  }

  private handleSocketClose(closeCode: number | undefined, expectedRunId: number): void {
    if (this.runId !== expectedRunId || !this.active || this.discarded) return;
    if (closeCode === 4001 || closeCode === 4003) {
      this.failWithProblem({ code: 'elevenlabs_key_rejected' });
      return;
    }
    if (closeCode === 4002) {
      this.failWithProblem({ code: 'elevenlabs_quota_exceeded' });
      return;
    }
    if (!this.finishing && this.pendingCommitWatermarks.length > 0) {
      this.replayPendingCommitOnReconnect = true;
    }
    // Even during finishing, if unacknowledged frames/commits remain, reconnect to drain
    // rather than silently dropping speech or reporting false success.
    void this.reconnect(expectedRunId);
  }

  private async reconnect(expectedRunId: number): Promise<void> {
    if (
      this.reconnectScheduled ||
      this.runId !== expectedRunId ||
      !this.active ||
      this.discarded
    ) {
      return;
    }
    this.reconnectAttempts += 1;

    if (this.reconnectAttempts > ELEVENLABS_MAX_RECONNECT_ATTEMPTS) {
      this.failWithProblem({ code: 'elevenlabs_unreachable' });
      return;
    }

    this.reconnectScheduled = true;
    if (this.reconnectDelayMs > 0) {
      await new Promise<void>((resolve) => {
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          resolve();
        }, this.reconnectDelayMs);
      });
    }
    if (this.runId !== expectedRunId || !this.active || this.discarded) {
      this.reconnectScheduled = false;
      return;
    }

    const tokenResult = await this.fetchTokenBounded(expectedRunId);
    if (this.runId !== expectedRunId || !this.active || this.discarded) {
      this.reconnectScheduled = false;
      return;
    }
    if (!tokenResult.ok) {
      this.reconnectScheduled = false;
      if (tokenResult.code === 'unreachable' || tokenResult.code === 'rate_limited') {
        void this.reconnect(expectedRunId);
        return;
      }
      this.failWithProblem(mapTokenFailureToProblem(tokenResult));
      return;
    }

    // Clear `reconnectScheduled` BEFORE opening the new socket so if this socket fails
    // before `session_started`, its `onclose` can trigger the next bounded retry attempt.
    this.reconnectScheduled = false;
    this.openSocket(tokenResult.token, expectedRunId);
  }

  private failWithProblem(problem: VoiceProblem): void {
    const rejectFinish = this.finishReject;
    this.terminalProblem = problem;
    this.active = false;
    this.finishing = false;
    this.captureStopped = true;
    this.pendingFinishToken = null;
    this.replayPendingCommitOnReconnect = false;
    this.startupWake?.();
    this.startupWake = null;
    this.audioAbortController?.abort();
    this.audioAbortController = null;
    this.clearTokenWait();
    this.clearReconnectTimer();
    this.clearFinishWaiter(false);
    void this.stopAudio({ flush: false });
    this.cleanupSocket();

    // Emit already-settled/partial text so listeners keep everything transcribed so far.
    if (this.committedSegments.length > 0 || this.partialText.trim()) {
      this.finalizeTranscript();
    }

    if (rejectFinish) {
      rejectFinish(problem);
    } else {
      this.emitProblem(problem);
    }
  }

  private handleAudioChunk(chunk: VoiceCaptureChunk): void {
    // Allow tail frames flushed by stopAudio() during finish() until captureStopped is set.
    if (!this.active || this.discarded || this.captureStopped) return;
    if (chunk.kind === 'problem') {
      this.failWithProblem(chunk.problem);
      return;
    }
    if (chunk.kind === 'level') {
      this.emitLevel(chunk.level);
      return;
    }

    this.emitLevel(chunk.level);
    const frame: SequencedAudioFrame = {
      seq: this.nextFrameSeq++,
      pcm16_base64: chunk.pcm16_base64,
    };
    this.uncommittedAudio.push(frame);

    if (this.sessionStarted && this.ws && this.ws.readyState === 1) {
      if (this.sendAudioChunk(frame.pcm16_base64, false)) {
        this.lastSentFrameSeq = frame.seq;
        this.maybeCommitOnPause(chunk.level);
      }
    }
  }

  private maybeCommitOnPause(level: number): void {
    if (this.finishing || this.pendingCommitWatermarks.length > 0) return;
    const now = this.now();
    if (now - this.lastCommitAt < this.commitMinIntervalMs) {
      this.silenceStartAt = null;
      return;
    }
    if (level < ELEVENLABS_SILENCE_THRESHOLD) {
      if (this.silenceStartAt === null) {
        this.silenceStartAt = now;
      } else if (
        now - this.silenceStartAt >= this.silenceDurationMs &&
        this.uncommittedAudio.length > 0
      ) {
        this.silenceStartAt = null;
        this.sendCommit();
      }
    } else {
      this.silenceStartAt = null;
    }
  }

  private sendAudioChunk(pcm16Base64: string, commit: boolean): boolean {
    if (!this.ws || this.ws.readyState !== 1) return false;
    try {
      this.ws.send(
        JSON.stringify({
          message_type: 'input_audio_chunk',
          audio_base_64: pcm16Base64,
          commit,
          sample_rate: 16000,
        }),
      );
      return true;
    } catch {
      // Do not advance lastSentFrameSeq or silently drop audio: close the broken socket
      // and trigger bounded reconnect + replay of all unacknowledged frames.
      const runId = this.runId;
      if (!this.finishing && (commit || this.pendingCommitWatermarks.length > 0)) {
        this.replayPendingCommitOnReconnect = true;
      }
      this.cleanupSocket();
      void this.reconnect(runId);
      return false;
    }
  }

  private sendCommit(): boolean {
    if (!this.ws || this.ws.readyState !== 1) return false;
    const ws = this.ws;
    if (!this.sendAudioChunk('', true)) return false;
    this.pendingCommitWatermarks.push(this.lastSentFrameSeq);
    if (this.commitAckTimer === null && this.ws === ws) {
      this.startCommitAckTimer(ws, this.runId);
    }
    return true;
  }
}
