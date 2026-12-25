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
  /**
   * Optional live reader for the owning draft's current text & references.
   * Return `null` if a transient draft has been closed/switched away so late
   * completions neither overwrite newer edits nor leak into another workspace.
   */
  readCurrent?: () => {
    text: string;
    references: readonly InlineReferenceSelection[];
  } | null;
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
  private startTicket = 0;
  private pendingStart: { ticket: number; ownerKey: string; cancelled: boolean } | null = null;
  private activeFinishPromise: Promise<void> | null = null;
  private engine: VoiceEngine | null = null;
  private target: DictationTarget | null = null;
  private fixList: readonly Term[] = [];
  private unsubscribers: (() => void)[] = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private startedAt = 0;
  private lastRawText = '';
  private lastSettledLength = 0;
  private lastAppliedText = '';
  private lastAppliedSpan: { start: number; end: number } = { start: 0, end: 0 };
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
    /**
     * Optional intent check re-evaluated right when a queued start wakes up
     * after a prior session finishes (e.g. still mounted, same owner, not disabled).
     */
    shouldStart?: () => boolean;
  }): Promise<boolean> {
    // Serialize competing starts and ALWAYS let an in-flight finish() complete so
    // switching A -> B and pressing mic in B preserves A's final words.
    const ticket = ++this.startTicket;
    const pending = { ticket, ownerKey: params.target.ownerKey, cancelled: false };
    this.pendingStart = pending;
    while (this.snapshot.phase !== 'idle') {
      if (this.snapshot.phase === 'listening') {
        await this.finish();
      } else if (this.activeFinishPromise) {
        await this.activeFinishPromise;
      } else {
        break;
      }
      if (
        this.startTicket !== ticket ||
        pending.cancelled ||
        params.shouldStart?.() === false
      ) {
        if (this.pendingStart === pending) this.pendingStart = null;
        return false;
      }
    }
    if (this.pendingStart === pending) this.pendingStart = null;
    if (
      this.startTicket !== ticket ||
      pending.cancelled ||
      params.shouldStart?.() === false
    ) {
      return false;
    }

    const token = ++this.sessionToken;
    this.engine = params.engine;
    this.target = params.target;
    this.fixList = params.fixList;
    this.lastRawText = '';
    this.lastSettledLength = 0;
    this.lastAppliedText = params.target.beforeText;
    this.lastAppliedSpan = {
      start: Math.max(0, Math.min(params.target.selectionStart, params.target.beforeText.length)),
      end: Math.max(
        Math.max(0, Math.min(params.target.selectionStart, params.target.beforeText.length)),
        Math.min(params.target.selectionEnd, params.target.beforeText.length),
      ),
    };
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
      if (this.getSnapshot().phase === 'listening') {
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
      if (this.getSnapshot().phase === 'finishing') {
        return false;
      }
      const problem: VoiceProblem =
        error && typeof error === 'object' && 'code' in error
          ? (error as VoiceProblem)
          : { code: 'capture_failed' };
      const target = this.target;
      const fixList = this.fixList;
      const lastText = this.lastRawText.trim();
      const lastAppliedText = this.lastAppliedText;
      const lastAppliedSpan = { ...this.lastAppliedSpan };
      this.cleanupSession();
      if (target && lastText) {
        const corrected = fixTerms(lastText, fixList);
        this.applyToTarget(target, corrected, lastAppliedText, lastAppliedSpan, false);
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
    if (this.snapshot.phase === 'finishing' && this.activeFinishPromise) {
      return this.activeFinishPromise;
    }
    if (this.snapshot.phase !== 'listening' || !this.engine || !this.target) return;
    const token = this.sessionToken;
    const engine = this.engine;
    const target = this.target;
    const fixList = this.fixList;

    this.stopClock();
    this.update({ phase: 'finishing', bars: ZERO_BARS });

    const finishWork = (async () => {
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

      // If discarded while finishing, do not apply text or clobber a newer session.
      if (this.sessionToken !== token || this.engine !== engine) return;

      const corrected = fixTerms(finalRaw.trim(), fixList);
      const lastAppliedText = this.lastAppliedText;
      const lastAppliedSpan = { ...this.lastAppliedSpan };
      this.cleanupSession();

      if (!corrected) {
        const outcome = this.applyToTarget(target, '', lastAppliedText, lastAppliedSpan, true);
        if (outcome.applied) {
          target.focusAt?.(outcome.insertStart);
        }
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

      const outcome = this.applyToTarget(
        target,
        corrected,
        lastAppliedText,
        lastAppliedSpan,
        false,
      );
      if (outcome.applied) {
        target.focusAt?.(outcome.insertEnd);
      }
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
    })();

    this.activeFinishPromise = finishWork;
    try {
      await finishWork;
    } finally {
      if (this.activeFinishPromise === finishWork) {
        this.activeFinishPromise = null;
      }
    }
  }

  async discard(): Promise<void> {
    if (this.snapshot.phase === 'idle') return;
    this.sessionToken += 1;
    const engine = this.engine;
    const target = this.target;
    const lastAppliedText = this.lastAppliedText;
    const lastAppliedSpan = { ...this.lastAppliedSpan };
    this.cleanupSession();

    if (engine) {
      await engine.discard().catch(() => undefined);
    }
    if (target) {
      const outcome = this.applyToTarget(target, '', lastAppliedText, lastAppliedSpan, true);
      if (outcome.applied) {
        target.focusAt?.(outcome.insertStart);
      }
    }
    this.update({
      phase: 'idle',
      ownerKey: null,
      elapsedSeconds: 0,
      bars: ZERO_BARS,
      unsettledRange: null,
      settledAnnouncement: '',
      problem: null,
    });
  }

  /**
   * Cancels a queued start for `ownerKey` (for example if B unmounts or releases
   * a held shortcut while A is still finishing) without disturbing A's finish or
   * any newer C request.
   */
  cancelPendingStart(ownerKey: string): boolean {
    if (this.pendingStart && this.pendingStart.ownerKey === ownerKey) {
      this.pendingStart.cancelled = true;
      this.pendingStart = null;
      return true;
    }
    return false;
  }

  hasPendingStart(ownerKey: string): boolean {
    return this.pendingStart !== null && !this.pendingStart.cancelled && this.pendingStart.ownerKey === ownerKey;
  }

  /**
   * Called when a composer's draft scope departs (conversation/workspace switch
   * or unmount): cancels any queued start for that departing scope, and finishes
   * ONLY if that departing scope owns the active dictation, leaving any unrelated
   * composer's dictation or newer queued request undisturbed.
   */
  async finishIfOwner(ownerKey: string): Promise<void> {
    this.cancelPendingStart(ownerKey);
    if (
      (this.snapshot.phase === 'listening' || this.snapshot.phase === 'finishing') &&
      this.snapshot.ownerKey === ownerKey
    ) {
      await this.finish();
    }
  }

  /**
   * Applies dictated text to `target` without overwriting newer user edits if the
   * user reopened or continued editing the draft while dictation was settling.
   */
  private applyToTarget(
    target: DictationTarget,
    corrected: string,
    lastAppliedText: string,
    lastAppliedSpan: { start: number; end: number },
    revertIfEmpty: boolean,
  ): { applied: boolean; insertStart: number; insertEnd: number } {
    if (target.readCurrent) {
      const current = target.readCurrent();
      if (current === null) {
        // Transient draft scope is no longer active; never leak or persist.
        return { applied: false, insertStart: target.selectionStart, insertEnd: target.selectionStart };
      }
      if (current.text !== lastAppliedText) {
        if (!corrected) {
          // Never wipe newer user edits back to beforeText on nothing_heard or discard.
          return { applied: false, insertStart: current.text.length, insertEnd: current.text.length };
        }
        const { start, end } = lastAppliedSpan;
        const spanText = lastAppliedText.slice(start, end);
        // Case 1: prefix + previously applied dictation span remain intact (user typed after it).
        if (
          current.text.slice(0, start) === lastAppliedText.slice(0, start) &&
          current.text.slice(start, end) === spanText
        ) {
          const spliced = spliceDictatedText(
            current.text,
            current.references,
            start,
            end,
            corrected,
          );
          target.apply(spliced.text, spliced.references);
          this.lastAppliedText = spliced.text;
          this.lastAppliedSpan = { start: spliced.insertStart, end: spliced.insertEnd };
          return { applied: true, insertStart: spliced.insertStart, insertEnd: spliced.insertEnd };
        }
        // Case 2: dictation span + suffix remain intact (user typed before it).
        const suffixFromSpan = lastAppliedText.slice(start);
        if (suffixFromSpan.length > 0 && current.text.endsWith(suffixFromSpan)) {
          const shiftedStart = current.text.length - suffixFromSpan.length;
          const shiftedEnd = shiftedStart + (end - start);
          const spliced = spliceDictatedText(
            current.text,
            current.references,
            shiftedStart,
            shiftedEnd,
            corrected,
          );
          target.apply(spliced.text, spliced.references);
          this.lastAppliedText = spliced.text;
          this.lastAppliedSpan = { start: spliced.insertStart, end: spliced.insertEnd };
          return { applied: true, insertStart: spliced.insertStart, insertEnd: spliced.insertEnd };
        }
        // User edited over or replaced the draft after reopening it: preserve their newer edits.
        return { applied: false, insertStart: current.text.length, insertEnd: current.text.length };
      }
    }

    if (!corrected) {
      if (!revertIfEmpty) {
        return { applied: false, insertStart: target.selectionStart, insertEnd: target.selectionStart };
      }
      target.apply(target.beforeText, target.beforeReferences);
      this.lastAppliedText = target.beforeText;
      this.lastAppliedSpan = { start: target.selectionStart, end: target.selectionEnd };
      return { applied: true, insertStart: target.selectionStart, insertEnd: target.selectionStart };
    }

    const spliced = spliceDictatedText(
      target.beforeText,
      target.beforeReferences,
      target.selectionStart,
      target.selectionEnd,
      corrected,
    );
    target.apply(spliced.text, spliced.references);
    this.lastAppliedText = spliced.text;
    this.lastAppliedSpan = { start: spliced.insertStart, end: spliced.insertEnd };
    return { applied: true, insertStart: spliced.insertStart, insertEnd: spliced.insertEnd };
  }

  private handleEngineText(rawText: string, settled: boolean): void {
    if (!this.target || !this.engine) return;
    this.lastRawText = rawText;
    const corrected = fixTerms(rawText.trim(), this.fixList);
    if (!corrected) return;

    const outcome = this.applyToTarget(
      this.target,
      corrected,
      this.lastAppliedText,
      this.lastAppliedSpan,
      false,
    );
    if (!outcome.applied) return;

    if (settled) {
      this.lastSettledLength = corrected.length;
    }
    const unsettledRange = computeUnsettledRange(
      corrected,
      outcome.insertStart,
      settled,
      this.engine.faintTailWords,
      this.lastSettledLength,
    );
    this.update({
      unsettledRange,
      ...(settled && this.snapshot.phase === 'listening'
        ? { settledAnnouncement: corrected }
        : {}),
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
    const lastAppliedText = this.lastAppliedText;
    const lastAppliedSpan = { ...this.lastAppliedSpan };
    this.sessionToken += 1;
    this.cleanupSession();

    // Always keep any text that was already transcribed, with term fixes applied,
    // without overwriting newer user edits if the draft reopened.
    if (target && lastText) {
      const corrected = fixTerms(lastText, fixList);
      this.applyToTarget(target, corrected, lastAppliedText, lastAppliedSpan, false);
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
