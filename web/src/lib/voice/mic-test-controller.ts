import type { VoiceProblem } from '@/tauri/voice';

const LEVEL_BAR_COUNT = 9;
const IDLE_LEVEL = 0.12;
const IDLE_LEVELS: readonly number[] = Array.from({ length: LEVEL_BAR_COUNT }, () => IDLE_LEVEL);

export interface MicTestSnapshot {
  testing: boolean;
  levels: readonly number[];
  problem: VoiceProblem | null;
}

export interface MicTestStartHandle {
  ok: true;
  usingDefaultFallback: boolean;
  stop: () => Promise<void>;
}

export type MicTestStartOutcome = MicTestStartHandle | { ok: false; problem: VoiceProblem };

export type MicTestStarter = (params: {
  onLevel: (level: number) => void;
  onProblem: (problem: VoiceProblem) => void;
  signal: AbortSignal;
}) => Promise<MicTestStartOutcome>;

interface MicTestAttempt {
  readonly id: number;
  readonly abortController: AbortController;
  cancelled: boolean;
  stopFn: (() => Promise<void>) | null;
  stopPromise: Promise<void> | null;
}

function visibleProblemOrNull(problem: VoiceProblem): VoiceProblem | null {
  return problem.code === 'capture_superseded' ? null : problem;
}

function normalizeStartError(error: unknown): VoiceProblem {
  if (error && typeof error === 'object' && 'code' in error) {
    return error as VoiceProblem;
  }
  return { code: 'capture_failed' };
}

/**
 * Coordinates Settings microphone level tests so Stop, unmount/navigation,
 * mid-startup problems, rejected native invokes, and rapid restart attempts
 * cannot leak capture handles, clobber a newer attempt, or strand the UI.
 */
export class MicTestController {
  private readonly listeners = new Set<() => void>();
  private snapshot: MicTestSnapshot = {
    testing: false,
    levels: IDLE_LEVELS,
    problem: null,
  };

  private nextAttemptId = 0;
  private activeAttempt: MicTestAttempt | null = null;
  private disposed = false;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): MicTestSnapshot => this.snapshot;

  /** Marks the controller active on mount (including React StrictMode remounts). */
  activate(): void {
    this.disposed = false;
  }

  /** Cancels any active or pending test on unmount without emitting to unmounted listeners. */
  dispose(): void {
    this.disposed = true;
    const current = this.activeAttempt;
    this.activeAttempt = null;
    this.snapshot = {
      testing: false,
      levels: IDLE_LEVELS,
      problem: null,
    };
    if (current) {
      void this.disposeAttempt(current);
    }
  }

  async toggle(starter: MicTestStarter): Promise<void> {
    if (this.activeAttempt !== null) {
      await this.stop();
      return;
    }
    await this.start(starter);
  }

  async stop(options?: { clearProblem?: boolean }): Promise<void> {
    const current = this.activeAttempt;
    this.activeAttempt = null;
    if (!this.disposed) {
      const nextProblem = options?.clearProblem ? null : this.snapshot.problem;
      if (this.snapshot.testing || this.snapshot.problem !== nextProblem) {
        this.setSnapshot({
          testing: false,
          levels: IDLE_LEVELS,
          problem: nextProblem,
        });
      }
    }
    if (current) {
      await this.disposeAttempt(current);
    }
  }

  async start(starter: MicTestStarter): Promise<void> {
    if (this.disposed) return;

    const previous = this.activeAttempt;
    if (previous) {
      this.activeAttempt = null;
      void this.disposeAttempt(previous);
    }

    const attempt: MicTestAttempt = {
      id: ++this.nextAttemptId,
      abortController: new AbortController(),
      cancelled: false,
      stopFn: null,
      stopPromise: null,
    };
    this.activeAttempt = attempt;
    this.setSnapshot({
      testing: true,
      levels: IDLE_LEVELS,
      problem: null,
    });

    const isCurrent = () =>
      !this.disposed && !attempt.cancelled && this.activeAttempt === attempt;

    const onLevel = (level: number) => {
      if (!isCurrent()) return;
      const clamped = Number.isFinite(level) ? Math.max(0.08, Math.min(1, level)) : 0.08;
      this.setSnapshot({
        testing: true,
        levels: [...this.snapshot.levels.slice(1), clamped],
        problem: this.snapshot.problem,
      });
    };

    const onProblem = (problem: VoiceProblem) => {
      if (!isCurrent()) return;
      this.activeAttempt = null;
      this.setSnapshot({
        testing: false,
        levels: IDLE_LEVELS,
        problem: visibleProblemOrNull(problem),
      });
      void this.disposeAttempt(attempt);
    };

    let started: MicTestStartOutcome;
    try {
      started = await starter({
        onLevel,
        onProblem,
        signal: attempt.abortController.signal,
      });
    } catch (error) {
      if (!isCurrent()) return;
      this.activeAttempt = null;
      this.setSnapshot({
        testing: false,
        levels: IDLE_LEVELS,
        problem: visibleProblemOrNull(normalizeStartError(error)),
      });
      return;
    }

    if (!isCurrent()) {
      if (started.ok) {
        await Promise.resolve()
          .then(() => started.stop())
          .catch(() => undefined);
      }
      return;
    }

    if (!started.ok) {
      this.activeAttempt = null;
      this.setSnapshot({
        testing: false,
        levels: IDLE_LEVELS,
        problem: visibleProblemOrNull(started.problem),
      });
      return;
    }

    attempt.stopFn = started.stop;
  }

  private disposeAttempt(attempt: MicTestAttempt): Promise<void> {
    attempt.cancelled = true;
    if (!attempt.abortController.signal.aborted) {
      attempt.abortController.abort();
    }
    if (attempt.stopFn && !attempt.stopPromise) {
      const stopFn = attempt.stopFn;
      attempt.stopFn = null;
      attempt.stopPromise = Promise.resolve()
        .then(() => stopFn())
        .catch(() => undefined);
    }
    return attempt.stopPromise ?? Promise.resolve();
  }

  private setSnapshot(next: MicTestSnapshot): void {
    this.snapshot = next;
    if (this.disposed) return;
    for (const listener of this.listeners) {
      listener();
    }
  }
}
