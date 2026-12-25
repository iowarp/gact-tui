import type { InlineReferenceSelection } from '@/lib/composer-reference-domain';
import type { VoiceProblem } from '@/tauri/voice';
import { fixTerms, type Term } from './fix-terms';
import type { VoiceEngine, VoiceEngineStartOptions } from './types';

export type DictationPhase = 'idle' | 'listening' | 'finishing';

export interface DictationTarget {
  /** Stable identifier for the composer/conversation that started dictation. */
  ownerKey: string;
  /** Plain text in the composer before dictation began. */
  beforeText: string;
  /** Inline references in the composer before dictation began. */
  beforeReferences: readonly InlineReferenceSelection[];
  /** Selection start offset where dictated text is inserted. */
  selectionStart: number;
  /** Selection end offset (replaced by dictated text). */
  selectionEnd: number;
  /** Applies the updated plain text and shifted inline references back to the owning composer. */
  apply: (text: string, references: readonly InlineReferenceSelection[]) => void;
  /** Restores caret focus after dictation finishes or discards. */
  focusAt?: (offset: number) => void;
}

export interface DictationUnsettledRange {
  start: number;
  end: number;
}

export interface DictationSnapshot {
  phase: DictationPhase;
  ownerKey: string | null;
  elapsedSeconds: number;
  /** 9 normalized bar heights in [0, 1] for the composer level meter. */
  bars: readonly number[];
  /** Range inside the current composer text that should render faint (unsettled). */
  unsettledRange: DictationUnsettledRange | null;
  /** Latest settled dictation text for screen-reader polite announcement. */
  settledAnnouncement: string;
  /** Current problem, if any (cleared on next start or dismiss). */
  problem: VoiceProblem | null;
  /** True when the preferred microphone was unavailable and System default is used. */
  usingDefaultFallback: boolean;
}

const BAR_COUNT = 9;
const ZERO_BARS: readonly number[] = Array.from({ length: BAR_COUNT }, () => 0);

/**
 * Inserts `inserted` into `beforeText` replacing `[start, end)`, adding spaces
 * where two words would otherwise run together, and shifting any inline
 * references that sit after the replaced region.
 */
export function spliceDictatedText(
  beforeText: string,
  beforeReferences: readonly InlineReferenceSelection[],
  start: number,
  end: number,
  inserted: string,
): {
  text: string;
  references: InlineReferenceSelection[];
  insertStart: number;
  insertEnd: number;
} {
  const safeStart = Math.max(0, Math.min(start, beforeText.length));
  const safeEnd = Math.max(safeStart, Math.min(end, beforeText.length));
  const prefix = beforeText.slice(0, safeStart);
  const suffix = beforeText.slice(safeEnd);

  const trimmed = inserted.trim();
  if (!trimmed) {
    // Nothing spoken yet: keep surrounding text intact until speech arrives.
    return {
      text: beforeText,
      references: beforeReferences.map((r) => ({ ...r })),
      insertStart: safeStart,
      insertEnd: safeStart,
    };
  }

  const needLeadingSpace =
    prefix.length > 0 && !/\s$/u.test(prefix) && /^[\p{L}\p{N}]/u.test(trimmed);
  const needTrailingSpace =
    suffix.length > 0 && !/^\s/u.test(suffix) && /[\p{L}\p{N}]$/u.test(trimmed);

  const lead = needLeadingSpace ? ' ' : '';
  const trail = needTrailingSpace ? ' ' : '';
  const replacement = `${lead}${trimmed}${trail}`;
  const text = `${prefix}${replacement}${suffix}`;
  const delta = replacement.length - (safeEnd - safeStart);

  const references = beforeReferences.map((ref) => {
    if (ref.offset <= safeStart) return { ...ref };
    if (ref.offset >= safeEnd) return { ...ref, offset: Math.max(0, ref.offset + delta) };
    // Reference inside replaced range moves to the end of the replacement.
    return { ...ref, offset: safeStart + replacement.length };
  });

  const insertStart = safeStart + lead.length;
  const insertEnd = insertStart + trimmed.length;
  return { text, references, insertStart, insertEnd };
}

/**
 * Computes the unsettled range to render faint in the editor:
 * - For local streaming (`faintTailWords = 3`), the last 3 words of the inserted span.
 * - For ElevenLabs (`faintTailWords = undefined`), the trailing unsettled portion when not settled.
 */
function computeUnsettledRange(
  insertedText: string,
  insertStart: number,
  settled: boolean,
  faintTailWords: number | undefined,
  lastSettledLength: number,
): DictationUnsettledRange | null {
  if (settled || !insertedText.trim()) return null;
  if (faintTailWords && faintTailWords > 0) {
    const words = [...insertedText.matchAll(/\S+/gu)];
    if (words.length === 0) return null;
    const firstFaint = words[Math.max(0, words.length - faintTailWords)]!;
    const relStart = firstFaint.index ?? 0;
    return {
      start: insertStart + relStart,
      end: insertStart + insertedText.length,
    };
  }
  if (lastSettledLength < insertedText.length) {
    return {
      start: insertStart + lastSettledLength,
      end: insertStart + insertedText.length,
    };
  }
  return null;
}

/**
 * Single app-wide dictation session controller.
 * Ensures only one dictation runs at a time, owns the recording timer and
 * level-bar history, applies `fixTerms` on every update, and preserves
 * surrounding text & references on finish, discard, problem, or conversation switch.
 */
export class VoiceDictationController {
  private snapshot: DictationSnapshot = {
    phase: 'idle',
    ownerKey: null,
    elapsedSeconds: 0,
    bars: ZERO_BARS,
    unsettledRange: null,
    settledAnnouncement: '',
    problem: null,
    usingDefaultFallback: false,
  };

  private listeners = new Set<() => void>();
  private sessionToken = 0;
  private engine: VoiceEngine | null = null;
  private target: DictationTarget | null = null;
  private fixList: readonly Term[] = [];
  private unsubscribers: (() => void)[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private startedAt = 0;
  private lastRawText = '';
  private lastSettledLength = 0;
  private latestLevel = 0;
  private levelFrame: number | null = null;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): DictationSnapshot => this.snapshot;

  private update(patch: Partial<DictationSnapshot>): void {
    this.snapshot = { ...this.snapshot, ...patch };
    for (const listener of this.listeners) listener();
  }

  clearProblem(): void {
    if (this.snapshot.problem) {
      this.update({ problem: null });
    }
  }

  reportProblem(problem: VoiceProblem): void {
    this.update({ problem });
  }

  async start(params: {
    engine: VoiceEngine;
    target: DictationTarget;
    startOptions: VoiceEngineStartOptions;
    fixList: readonly Term[];
  }): Promise<boolean> {
    if (this.snapshot.phase === 'listening') {
      await this.finish();
    } else if (this.snapshot.phase === 'finishing') {
      const previousEngine = this.engine;
      this.sessionToken += 1;
      this.cleanupSession();
      if (previousEngine) {
        await previousEngine.discard().catch(() => undefined);
      }
    }

    const token = ++this.sessionToken;
    this.engine = params.engine;
    this.target = params.target;
    this.fixList = params.fixList;
    this.lastRawText = '';
    this.lastSettledLength = 0;
    this.latestLevel = 0;
    this.startedAt = Date.now();

    this.update({
      phase: 'listening',
      ownerKey: params.target.ownerKey,
      elapsedSeconds: 0,
      bars: ZERO_BARS,
      unsettledRange: null,
      settledAnnouncement: '',
      problem: null,
      usingDefaultFallback: false,
    });

    this.unsubscribers = [
      params.engine.onText((text, settled) => {
        if (this.sessionToken !== token) return;
        this.handleEngineText(text, settled);
      }),
      params.engine.onLevel((level) => {
        if (this.sessionToken !== token) return;
        this.handleEngineLevel(level);
      }),
      params.engine.onProblem((problem) => {
        if (this.sessionToken !== token) return;
        this.handleEngineProblem(problem);
      }),
    ];

    this.startClock();

    try {
      const { usingDefaultFallback } = await params.engine.start(params.startOptions);
      if (this.sessionToken !== token || this.engine !== params.engine) {
        // Superseded or discarded while starting: ensure this engine does not leak capture.
        await params.engine.discard().catch(() => undefined);
        return false;
      }
      if (this.snapshot.phase === 'listening') {
        this.update({ usingDefaultFallback });
      }
      return true;
    } catch (error) {
      // Never let a stale startup rejection tear down a newer session owner,
      // and if finish() is already running for this token, let finish() settle it.
      if (this.sessionToken !== token || this.engine !== params.engine) {
        await params.engine.discard().catch(() => undefined);
        return false;
      }
      if (this.snapshot.phase === 'finishing') {
        return false;
      }
      const problem: VoiceProblem =
        error && typeof error === 'object' && 'code' in error
          ? (error as VoiceProblem)
          : { code: 'capture_failed' };
      const target = this.target;
      const fixList = this.fixList;
      const lastText = this.lastRawText.trim();
      this.cleanupSession();
      if (target && lastText) {
        const corrected = fixTerms(lastText, fixList);
        const spliced = spliceDictatedText(
          target.beforeText,
          target.beforeReferences,
          target.selectionStart,
          target.selectionEnd,
          corrected,
        );
        target.apply(spliced.text, spliced.references);
      }
      this.update({
        phase: 'idle',
        ownerKey: null,
        elapsedSeconds: 0,
        bars: ZERO_BARS,
        unsettledRange: null,
        problem: problem.code === 'capture_superseded' ? null : problem,
      });
      return false;
    }
  }

  async finish(): Promise<void> {
    if (this.snapshot.phase !== 'listening' || !this.engine || !this.target) return;
    const token = this.sessionToken;
    const engine = this.engine;
    const target = this.target;
    const fixList = this.fixList;

    this.stopClock();
    this.update({ phase: 'finishing', bars: ZERO_BARS });

    let finalRaw = this.lastRawText;
    let finishProblem: VoiceProblem | null = null;
    try {
      finalRaw = await engine.finish();
    } catch (error) {
      // Keep whatever was already transcribed, and surface the problem instead of silent success.
      finalRaw = this.lastRawText;
      finishProblem =
        error && typeof error === 'object' && 'code' in error
          ? (error as VoiceProblem)
          : { code: 'capture_failed' };
    }

    // If discarded or superseded while finishing, do not overwrite the new owner.
    if (this.sessionToken !== token || this.engine !== engine) return;

    const corrected = fixTerms(finalRaw.trim(), fixList);
    this.cleanupSession();

    if (!corrected) {
      target.apply(target.beforeText, target.beforeReferences);
      target.focusAt?.(target.selectionStart);
      this.update({
        phase: 'idle',
        ownerKey: null,
        elapsedSeconds: 0,
        bars: ZERO_BARS,
        unsettledRange: null,
        problem:
          finishProblem && finishProblem.code !== 'capture_superseded'
            ? finishProblem
            : { code: 'nothing_heard' },
      });
      return;
    }

    const spliced = spliceDictatedText(
      target.beforeText,
      target.beforeReferences,
      target.selectionStart,
      target.selectionEnd,
      corrected,
    );
    target.apply(spliced.text, spliced.references);
    target.focusAt?.(spliced.insertEnd);
    this.update({
      phase: 'idle',
      ownerKey: null,
      elapsedSeconds: 0,
      bars: ZERO_BARS,
      unsettledRange: null,
      settledAnnouncement: corrected,
      problem:
        finishProblem && finishProblem.code !== 'capture_superseded' ? finishProblem : null,
    });
  }

  async discard(): Promise<void> {
    if (this.snapshot.phase === 'idle') return;
    this.sessionToken += 1;
    const engine = this.engine;
    const target = this.target;
    this.cleanupSession();

    if (engine) {
      await engine.discard().catch(() => undefined);
    }
    if (target) {
      target.apply(target.beforeText, target.beforeReferences);
      target.focusAt?.(target.selectionStart);
    }
    this.update({
      phase: 'idle',
      ownerKey: null,
      elapsedSeconds: 0,
      bars: ZERO_BARS,
      unsettledRange: null,
      problem: null,
    });
  }

  /**
   * Called when a composer's draft scope departs (conversation/workspace switch
   * or unmount): finishes ONLY if that departing scope owns the active dictation,
   * leaving any unrelated composer's dictation running undisturbed.
   */
  async finishIfOwner(ownerKey: string): Promise<void> {
    if (this.snapshot.phase === 'listening' && this.snapshot.ownerKey === ownerKey) {
      await this.finish();
    }
  }

  private handleEngineText(rawText: string, settled: boolean): void {
    if (!this.target || !this.engine) return;
    this.lastRawText = rawText;
    const corrected = fixTerms(rawText.trim(), this.fixList);
    if (!corrected) return;

    const spliced = spliceDictatedText(
      this.target.beforeText,
      this.target.beforeReferences,
      this.target.selectionStart,
      this.target.selectionEnd,
      corrected,
    );
    this.target.apply(spliced.text, spliced.references);

    if (settled) {
      this.lastSettledLength = corrected.length;
    }
    const unsettledRange = computeUnsettledRange(
      corrected,
      spliced.insertStart,
      settled,
      this.engine.faintTailWords,
      this.lastSettledLength,
    );
    this.update({
      unsettledRange,
      ...(settled ? { settledAnnouncement: corrected } : {}),
    });
  }

  private handleEngineLevel(level: number): void {
    this.latestLevel = Math.max(0, Math.min(1, level));
    if (this.levelFrame !== null || typeof window === 'undefined') return;
    this.levelFrame = window.requestAnimationFrame(() => {
      this.levelFrame = null;
      if (this.snapshot.phase !== 'listening') return;
      const next = [...this.snapshot.bars.slice(1), this.latestLevel];
      this.update({ bars: next });
    });
  }

  private handleEngineProblem(problem: VoiceProblem): void {
    const target = this.target;
    const fixList = this.fixList;
    const lastText = this.lastRawText.trim();
    this.sessionToken += 1;
    this.cleanupSession();

    // Always keep any text that was already transcribed, with term fixes applied.
    if (target && lastText) {
      const corrected = fixTerms(lastText, fixList);
      const spliced = spliceDictatedText(
        target.beforeText,
        target.beforeReferences,
        target.selectionStart,
        target.selectionEnd,
        corrected,
      );
      target.apply(spliced.text, spliced.references);
    }

    this.update({
      phase: 'idle',
      ownerKey: null,
      elapsedSeconds: 0,
      bars: ZERO_BARS,
      unsettledRange: null,
      problem: problem.code === 'capture_superseded' ? null : problem,
    });
  }

  private startClock(): void {
    this.stopClock();
    this.timer = setInterval(() => {
      if (this.snapshot.phase !== 'listening') return;
      const elapsedSeconds = Math.floor((Date.now() - this.startedAt) / 1000);
      if (elapsedSeconds !== this.snapshot.elapsedSeconds) {
        this.update({ elapsedSeconds });
      }
    }, 250);
  }

  private stopClock(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.levelFrame !== null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(this.levelFrame);
      this.levelFrame = null;
    }
  }

  private cleanupSession(): void {
    this.stopClock();
    for (const unsub of this.unsubscribers) unsub();
    this.unsubscribers = [];
    this.engine = null;
    this.target = null;
    this.fixList = [];
  }
}

export const voiceDictationController = new VoiceDictationController();
