export interface SessionSnapshotSyncState {
  familyStartSeq: number;
  lastTranscriptCursor: string | undefined;
  resolvedTranscriptSeq: number;
  resolvedTranscriptCursor: string | undefined;
  resolvedTranscriptWhileLive: boolean;
  lastActivitySyncedSeq: number;
  lastFamilySyncAttempt: string | undefined;
}

/**
 * Per-(QueryClient, connectionScope) snapshot sync tracker bounded to the
 * `SessionCacheRetainer` lifetime. Each retained session holds one compact
 * record removed on `drop(sessionId)` when the session is evicted.
 */
export class SessionSnapshotSyncTracker {
  private seq = 0;
  private entries = new Map<string, SessionSnapshotSyncState>();

  private ensure(sessionId: string): SessionSnapshotSyncState {
    let entry = this.entries.get(sessionId);
    if (!entry) {
      entry = {
        familyStartSeq: 0,
        lastTranscriptCursor: undefined,
        resolvedTranscriptSeq: 0,
        resolvedTranscriptCursor: undefined,
        resolvedTranscriptWhileLive: false,
        lastActivitySyncedSeq: 0,
        lastFamilySyncAttempt: undefined,
      };
      this.entries.set(sessionId, entry);
    }
    return entry;
  }

  get size(): number {
    return this.entries.size;
  }

  has(sessionId: string): boolean {
    return this.entries.has(sessionId);
  }

  get(sessionId: string): Readonly<SessionSnapshotSyncState> | undefined {
    return this.entries.get(sessionId);
  }

  nextSeq(): number {
    return ++this.seq;
  }

  recordFamilyStart(sessionId: string, startSeq?: number): number {
    const seq = startSeq ?? ++this.seq;
    const entry = this.ensure(sessionId);
    if (seq > entry.familyStartSeq) {
      entry.familyStartSeq = seq;
    }
    return seq;
  }

  recordTranscriptResolved(
    sessionId: string,
    cursor: string | undefined,
    startedWhileLive: boolean,
  ): number {
    const nextSeq = ++this.seq;
    const entry = this.ensure(sessionId);
    entry.resolvedTranscriptSeq = nextSeq;
    entry.resolvedTranscriptCursor = cursor;
    entry.resolvedTranscriptWhileLive = startedWhileLive;
    return nextSeq;
  }

  markActivitySynced(
    sessionId: string,
    seq: number,
    cursor: string | undefined,
  ): { previousCursor: string | undefined; alreadySynced: boolean } {
    const entry = this.ensure(sessionId);
    if (entry.lastActivitySyncedSeq === seq) {
      return { previousCursor: entry.lastTranscriptCursor, alreadySynced: true };
    }
    const previousCursor = entry.lastTranscriptCursor;
    entry.lastActivitySyncedSeq = seq;
    entry.lastTranscriptCursor = cursor;
    return { previousCursor, alreadySynced: false };
  }

  recordExternalTranscriptCursor(sessionId: string, cursor: string | undefined): void {
    this.ensure(sessionId).lastTranscriptCursor = cursor;
  }

  markFamilySyncAttempt(sessionId: string, attemptKey: string): boolean {
    const entry = this.ensure(sessionId);
    if (entry.lastFamilySyncAttempt === attemptKey) return false;
    entry.lastFamilySyncAttempt = attemptKey;
    return true;
  }

  drop(sessionId: string): void {
    this.entries.delete(sessionId);
  }
}
