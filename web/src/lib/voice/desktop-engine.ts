import type { UnlistenFn } from '@tauri-apps/api/event';
import {
  listenVoiceLevel,
  listenVoiceLocalProblem,
  listenVoiceLocalText,
  voiceLocalDiscard,
  voiceLocalFinish,
  voiceLocalStart,
  type VoiceModelId,
  type VoiceProblem,
} from '@/tauri/voice';
import { buildLocalHotwords } from './engine-terms';
import { VOICE_STRENGTH_SCORE, type VoiceEngine, type VoiceEngineStartOptions } from './types';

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
