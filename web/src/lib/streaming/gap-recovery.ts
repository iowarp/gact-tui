import { parseTimelineCursor, type EntityState, type TransportFrame } from '@clio/core/v3';

export type SessionCursorState = Pick<
  EntityState,
  | 'session_cursors'
  | 'cleared_session_cursors'
  | 'deleted_message_cursors'
  | 'reconciled_session_cursors'
>;

export const MAX_POST_GAP_BUFFER = 2_048;
export const MAX_GAP_RECOVERY_ATTEMPTS = 5;
export const MAX_GAP_OVERFLOW_RESYNCS = 4;

export interface PostGapSnapshot {
  readonly frames: readonly TransportFrame[];
  readonly overflowed: boolean;
  readonly overflowMaxCursor: number | null;
  readonly overflowHasUnbounded: boolean;
  readonly requiredCursor: number | null;
}

/**
 * Bounded buffer for frames arriving after `stream.gap` while an authoritative
 * snapshot is in flight or awaiting retry. Skips stream control frames and
 * tracks overflow cursors so recovery can tell whether a follow-up resync is
 * still needed without losing frames across regressed reads or backoff.
 */
export class PostGapFrameBuffer {
  private frames: TransportFrame[] = [];
  private overflowed = false;
  private overflowMaxCursor: number | null = null;
  private overflowHasUnbounded = false;
  private requiredCursor: number | null = null;

  push(frame: TransportFrame): void {
    if (
      frame.eventName === 'stream.gap' ||
      frame.eventName === 'stream.live' ||
      frame.eventName === 'stream.heartbeat'
    ) {
      return;
    }
    if (this.frames.length < MAX_POST_GAP_BUFFER) {
      this.frames.push(frame);
      return;
    }
    this.overflowed = true;
    const pos = parseTimelineCursor(frame.cursor);
    if (pos !== null) {
      this.overflowMaxCursor =
        this.overflowMaxCursor === null ? pos : Math.max(this.overflowMaxCursor, pos);
    } else {
      this.overflowHasUnbounded = true;
    }
  }

  peek(): PostGapSnapshot {
    return {
      frames: this.frames,
      overflowed: this.overflowed,
      overflowMaxCursor: this.overflowMaxCursor,
      overflowHasUnbounded: this.overflowHasUnbounded,
      requiredCursor: this.requiredCursor,
    };
  }

  take(): PostGapSnapshot {
    const snapshot = this.peek();
    this.reset();
    return snapshot;
  }

  /**
   * Latch any numeric overflow boundary before launching a follow-up resync so
   * a lagging follow-up snapshot below that cursor cannot clear the gap early.
   * When the buffer itself overflowed, clear its already-superseded frames so
   * newer frames arriving during the resync can buffer cleanly.
   */
  beginOverflowResync(): void {
    if (this.overflowMaxCursor !== null) {
      this.requiredCursor =
        this.requiredCursor === null
          ? this.overflowMaxCursor
          : Math.max(this.requiredCursor, this.overflowMaxCursor);
    }
    if (this.overflowed) {
      for (const frame of this.frames) {
        const numeric = parseTimelineCursor(frame.cursor);
        if (numeric !== null) {
          this.requiredCursor =
            this.requiredCursor === null ? numeric : Math.max(this.requiredCursor, numeric);
        }
      }
      this.frames = [];
      this.overflowed = false;
      this.overflowMaxCursor = null;
      this.overflowHasUnbounded = false;
    }
  }

  reset(): void {
    this.frames = [];
    this.overflowed = false;
    this.overflowMaxCursor = null;
    this.overflowHasUnbounded = false;
    this.requiredCursor = null;
  }
}

export function missedPostGapOverflow(
  snapshot: Pick<
    PostGapSnapshot,
    'overflowed' | 'overflowMaxCursor' | 'overflowHasUnbounded' | 'requiredCursor'
  >,
  snapshotFloor: number | null,
): boolean {
  if (
    snapshot.requiredCursor !== null &&
    (snapshotFloor === null || snapshot.requiredCursor > snapshotFloor)
  ) {
    return true;
  }
  return (
    snapshot.overflowed &&
    (snapshot.overflowHasUnbounded ||
      snapshotFloor === null ||
      snapshot.overflowMaxCursor === null ||
      snapshot.overflowMaxCursor > snapshotFloor)
  );
}

export function isReplayablePostGapFrame(
  frame: TransportFrame,
  snapshotFloor: number | null,
  snapshotCursor: string | undefined,
): boolean {
  if (
    frame.eventName === 'stream.gap' ||
    frame.eventName === 'stream.live' ||
    frame.eventName === 'stream.heartbeat'
  ) {
    return false;
  }
  const framePos = parseTimelineCursor(frame.cursor);
  if (framePos !== null) {
    return snapshotFloor === null || framePos > snapshotFloor;
  }
  if (frame.cursor !== '' && frame.cursor !== '0') {
    return frame.cursor !== snapshotCursor;
  }
  // Cursor-less transient frames: only idempotent snapshots/lifecycles are safe to
  // replay after reconcile; never replay cursor-less append deltas.
  return (
    frame.eventName === 'a2ui.surface.upserted' || frame.eventName.startsWith('a2ui.action.')
  );
}

export function isCursorEpochResetGap(frame: TransportFrame): boolean {
  if (frame.eventName !== 'stream.gap') return false;
  const data = frame.data as
    | { payload?: { reason?: unknown }; reason?: unknown }
    | null
    | undefined;
  return data?.payload?.reason === 'cursor_epoch_reset' || data?.reason === 'cursor_epoch_reset';
}

export function maxDeletedCursorForSession(
  deleted: Readonly<Record<string, number>> | undefined,
  sessionId: string,
): number | null {
  if (!deleted) return null;
  const prefix = `${sessionId}\0`;
  let max: number | null = null;
  for (const [key, value] of Object.entries(deleted)) {
    if (!key.startsWith(prefix)) continue;
    if (max === null || value > max) max = value;
  }
  return max;
}

export function sessionProtectionWatermark(
  entities: Pick<
    EntityState,
    'cleared_session_cursors' | 'deleted_message_cursors' | 'reconciled_session_cursors'
  >,
  sessionId: string,
): number | null {
  let max: number | null = null;
  const cleared = entities.cleared_session_cursors?.[sessionId];
  if (cleared !== undefined && (max === null || cleared > max)) max = cleared;
  const reconciled = entities.reconciled_session_cursors?.[sessionId];
  if (reconciled !== undefined && (max === null || reconciled > max)) max = reconciled;
  const deletedMax = maxDeletedCursorForSession(entities.deleted_message_cursors, sessionId);
  if (deletedMax !== null && (max === null || deletedMax > max)) max = deletedMax;
  return max;
}

export function sessionHighWatermark(
  entities: SessionCursorState,
  sessionId: string,
  resumeCursor?: string,
): number | null {
  let max = sessionProtectionWatermark(entities, sessionId);
  const streamPos = parseTimelineCursor(entities.session_cursors?.[sessionId]);
  if (streamPos !== null && (max === null || streamPos > max)) max = streamPos;
  const resumePos = parseTimelineCursor(resumeCursor);
  if (resumePos !== null && (max === null || resumePos > max)) max = resumePos;
  return max;
}

export function isRegressedTranscriptSnapshot(
  entities: SessionCursorState,
  sessionId: string,
  snapshotFloor: number | null,
  resumeCursor?: string,
): boolean {
  if (snapshotFloor === null) {
    return (
      entities.cleared_session_cursors?.[sessionId] !== undefined ||
      maxDeletedCursorForSession(entities.deleted_message_cursors, sessionId) !== null
    );
  }
  const watermark = sessionHighWatermark(entities, sessionId, resumeCursor);
  return watermark !== null && snapshotFloor < watermark;
}

export function resolveStreamResumeCursor(
  entities: SessionCursorState,
  sessionId: string,
  resumeCursor: string | undefined,
): string | undefined {
  // Once streaming owns entities, REST hydration deliberately cannot overwrite
  // them. A newer snapshot cursor therefore does not prove its updates were
  // applied; keep resuming from the last consumed frame or protection floor.
  const base = entities.session_cursors?.[sessionId] || resumeCursor;
  const protection = sessionProtectionWatermark(entities, sessionId);
  if (protection === null || protection <= 0) return base;
  const basePos = parseTimelineCursor(base);
  if (basePos === null || basePos < protection) {
    return String(protection);
  }
  return base;
}
