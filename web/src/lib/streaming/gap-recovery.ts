import { parseTimelineCursor, type TransportFrame } from '@clio/core/v3';

export const MAX_POST_GAP_BUFFER = 2_048;
export const MAX_GAP_RECOVERY_ATTEMPTS = 5;
export const MAX_GAP_OVERFLOW_RESYNCS = 4;

export interface PostGapSnapshot {
  readonly frames: readonly TransportFrame[];
  readonly overflowed: boolean;
  readonly overflowMaxCursor: number | null;
  readonly overflowHasUnbounded: boolean;
}

/**
 * Bounded buffer for frames arriving after `stream.gap` while an authoritative
 * snapshot is in flight. Skips stream control frames and tracks overflow cursors
 * so recovery can tell whether a follow-up resync is needed.
 */
export class PostGapFrameBuffer {
  private frames: TransportFrame[] = [];
  private overflowed = false;
  private overflowMaxCursor: number | null = null;
  private overflowHasUnbounded = false;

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

  take(): PostGapSnapshot {
    const snapshot: PostGapSnapshot = {
      frames: this.frames,
      overflowed: this.overflowed,
      overflowMaxCursor: this.overflowMaxCursor,
      overflowHasUnbounded: this.overflowHasUnbounded,
    };
    this.reset();
    return snapshot;
  }

  reset(): void {
    this.frames = [];
    this.overflowed = false;
    this.overflowMaxCursor = null;
    this.overflowHasUnbounded = false;
  }
}

export function missedPostGapOverflow(
  snapshot: Pick<PostGapSnapshot, 'overflowed' | 'overflowMaxCursor' | 'overflowHasUnbounded'>,
  snapshotFloor: number | null,
): boolean {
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
