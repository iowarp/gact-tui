import { connectionScope } from '@/lib/connection-scope';
import type {
  VoiceElevenLabsRemoveResult,
  VoiceElevenLabsSaveResult,
} from '@/tauri/voice';

export type ElevenLabsStatusError = 'vault_locked' | null;

export interface ElevenLabsKeySnapshot {
  scopeKey: string;
  hasKey: boolean;
  statusError: ElevenLabsStatusError;
}

export interface ElevenLabsKeyStatusOutcome {
  hasKey: boolean;
  statusError?: ElevenLabsStatusError;
}

export function buildElevenLabsScopeKey(
  desktop: boolean,
  connection?: { endpoint: string; token?: string },
): string {
  if (desktop) return 'desktop';
  const normalizedEndpoint = connection?.endpoint.trim() ?? '';
  if (!normalizedEndpoint) return 'browser:disconnected';
  return `browser:${connectionScope({ endpoint: normalizedEndpoint, token: connection?.token })}`;
}

/**
 * Coordinates ElevenLabs API key status reads, saves, removals, and browser
 * connection switches so stale responses cannot overwrite newer successful
 * mutations or leak state across connections.
 */
export class ElevenLabsKeyController {
  private readonly listeners = new Set<() => void>();
  private snapshot: ElevenLabsKeySnapshot;

  private scopeKey: string;
  private scopeEpoch = 1;
  private nextReadSeq = 0;
  private appliedReadSeq = 0;
  private nextMutationSeq = 0;
  private appliedMutationSeq = 0;

  constructor(initialScopeKey: string, onChange?: (snapshot: ElevenLabsKeySnapshot) => void) {
    this.scopeKey = initialScopeKey;
    this.snapshot = {
      scopeKey: initialScopeKey,
      hasKey: false,
      statusError: null,
    };
    if (onChange) {
      this.listeners.add(() => onChange(this.snapshot));
    }
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly getSnapshot = (): ElevenLabsKeySnapshot => this.snapshot;

  setScope(scopeKey: string): void {
    if (scopeKey === this.scopeKey) return;
    this.scopeKey = scopeKey;
    this.scopeEpoch += 1;
    this.appliedReadSeq = 0;
    this.appliedMutationSeq = 0;
    this.setSnapshot(false, null);
  }

  loadStatus(
    scopeKey: string,
    fetchStatus: () => Promise<ElevenLabsKeyStatusOutcome>,
    options: { clearOnError: boolean },
  ): () => void {
    this.setScope(scopeKey);
    const epoch = this.scopeEpoch;
    const readSeq = ++this.nextReadSeq;
    const mutationBaseline = this.appliedMutationSeq;
    let cancelled = false;

    const isCurrent = () =>
      !cancelled &&
      this.scopeKey === scopeKey &&
      this.scopeEpoch === epoch &&
      this.appliedMutationSeq === mutationBaseline &&
      readSeq >= this.appliedReadSeq;

    void fetchStatus().then(
      (status) => {
        if (!isCurrent()) return;
        this.appliedReadSeq = readSeq;
        this.setSnapshot(status.hasKey, status.statusError ?? null);
      },
      () => {
        if (!options.clearOnError || !isCurrent()) return;
        this.appliedReadSeq = readSeq;
        this.setSnapshot(false, null);
      },
    );

    return () => {
      cancelled = true;
    };
  }

  async saveKey(
    scopeKey: string,
    runSave: () => Promise<VoiceElevenLabsSaveResult>,
  ): Promise<VoiceElevenLabsSaveResult> {
    const epoch = this.scopeEpoch;
    const startedInScope = this.scopeKey === scopeKey;
    const mutationSeq = ++this.nextMutationSeq;

    const result = await runSave();
    if (
      result.ok &&
      startedInScope &&
      this.scopeKey === scopeKey &&
      this.scopeEpoch === epoch &&
      mutationSeq >= this.appliedMutationSeq
    ) {
      this.appliedMutationSeq = mutationSeq;
      this.setSnapshot(true, null);
    }
    return result;
  }

  async removeKey(
    scopeKey: string,
    runRemove: () => Promise<VoiceElevenLabsRemoveResult>,
  ): Promise<VoiceElevenLabsRemoveResult> {
    const epoch = this.scopeEpoch;
    const startedInScope = this.scopeKey === scopeKey;
    const mutationSeq = ++this.nextMutationSeq;

    const result = await runRemove();
    if (
      result.ok &&
      startedInScope &&
      this.scopeKey === scopeKey &&
      this.scopeEpoch === epoch &&
      mutationSeq >= this.appliedMutationSeq
    ) {
      this.appliedMutationSeq = mutationSeq;
      this.setSnapshot(false, null);
    }
    return result;
  }

  private setSnapshot(hasKey: boolean, statusError: ElevenLabsStatusError): void {
    if (
      this.snapshot.scopeKey === this.scopeKey &&
      this.snapshot.hasKey === hasKey &&
      this.snapshot.statusError === statusError
    ) {
      return;
    }
    this.snapshot = { scopeKey: this.scopeKey, hasKey, statusError };
    for (const listener of this.listeners) {
      listener();
    }
  }
}
