import type { VoiceModelId, VoiceModelState } from '@/tauri/voice';
import { VOICE_MODEL_METADATA } from './types';

export interface VoiceModelActionError {
  action: 'cancel' | 'remove';
  message: string | null;
}

export interface VoiceModelBridge {
  modelsStatus: () => Promise<VoiceModelState[]>;
  modelDownload: (modelId: VoiceModelId) => Promise<void>;
  modelCancel: (modelId: VoiceModelId) => Promise<void>;
  modelRemove: (modelId: VoiceModelId) => Promise<void>;
}

export interface VoiceModelSnapshot {
  models: Record<VoiceModelId, VoiceModelState>;
  cancellingModels: Record<VoiceModelId, boolean>;
  modelActionErrors: Record<VoiceModelId, VoiceModelActionError | null>;
}

export interface VoiceModelStatusBaseline {
  progress: Record<VoiceModelId, number>;
  op: Record<VoiceModelId, number>;
  pendingRegistration: Record<VoiceModelId, boolean>;
}

type ModelOpKind = 'download' | 'cancel' | 'remove';

type QueuedIpcOutcome =
  | { status: 'superseded' }
  | { status: 'ok'; stepProgressSeq: number }
  | { status: 'error'; error: unknown; stepProgressSeq: number };

export function emptyModelState(id: VoiceModelId): VoiceModelState {
  return {
    id,
    phase: 'not_installed',
    bytes_downloaded: 0,
    total_bytes: VOICE_MODEL_METADATA[id].downloadBytes,
    bytes_per_second: null,
    error_code: null,
    required_bytes: null,
    error_message: null,
  };
}

export function defaultModelsMap(): Record<VoiceModelId, VoiceModelState> {
  return {
    en: emptyModelState('en'),
    ml: emptyModelState('ml'),
  };
}

export function isModelBusyPhase(phase: VoiceModelState['phase']): boolean {
  return phase === 'downloading' || phase === 'checking' || phase === 'unpacking';
}

export function extractBridgeErrorMessage(error: unknown): string | null {
  if (typeof error === 'string') {
    const trimmed = error.trim();
    return trimmed || null;
  }
  if (error instanceof Error) {
    const trimmed = error.message.trim();
    return trimmed || null;
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) {
      return message.trim();
    }
  }
  return null;
}

/**
 * Coordinates per-model download, cancel, and remove actions at the desktop bridge
 * boundary. Mutating IPCs for the same model are serialized so a fast cancel during
 * registration runs immediately after registration settles (without waiting on the
 * transfer itself), while English and Multilingual remain independent and superseded
 * actions cannot cancel or overwrite a newer transfer.
 */
export class VoiceModelController {
  private readonly bridge: VoiceModelBridge;
  private readonly listeners = new Set<() => void>();

  private models: Record<VoiceModelId, VoiceModelState> = defaultModelsMap();
  private cancellingModels: Record<VoiceModelId, boolean> = { en: false, ml: false };
  private modelActionErrors: Record<VoiceModelId, VoiceModelActionError | null> = {
    en: null,
    ml: null,
  };
  private snapshot: VoiceModelSnapshot;

  private progressSeq: Record<VoiceModelId, number> = { en: 0, ml: 0 };
  private opSeq: Record<VoiceModelId, number> = { en: 0, ml: 0 };
  private latestOpKind: Record<VoiceModelId, ModelOpKind | null> = { en: null, ml: null };
  private optimisticDownload: Record<VoiceModelId, boolean> = { en: false, ml: false };
  private downloadRegistered: Record<VoiceModelId, boolean> = { en: false, ml: false };
  private queues: Record<VoiceModelId, Promise<void>> = {
    en: Promise.resolve(),
    ml: Promise.resolve(),
  };

  constructor(bridge: VoiceModelBridge, onChange?: (snapshot: VoiceModelSnapshot) => void) {
    this.bridge = bridge;
    this.snapshot = {
      models: this.models,
      cancellingModels: this.cancellingModels,
      modelActionErrors: this.modelActionErrors,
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

  readonly getSnapshot = (): VoiceModelSnapshot => this.snapshot;

  captureStatusBaseline(): VoiceModelStatusBaseline {
    return {
      progress: { ...this.progressSeq },
      op: { ...this.opSeq },
      pendingRegistration: {
        en: this.optimisticDownload.en && !this.downloadRegistered.en,
        ml: this.optimisticDownload.ml && !this.downloadRegistered.ml,
      },
    };
  }

  applyInitialStatus(
    list: readonly VoiceModelState[],
    baseline: VoiceModelStatusBaseline,
  ): void {
    let changed = false;
    const nextModels = { ...this.models };
    const nextCancelling = { ...this.cancellingModels };
    let cancellingChanged = false;
    for (const state of list) {
      if (state.id !== 'en' && state.id !== 'ml') continue;
      const id = state.id;
      if (
        this.progressSeq[id] !== baseline.progress[id] ||
        this.opSeq[id] !== baseline.op[id]
      ) {
        continue;
      }
      const awaitingRegistration =
        baseline.pendingRegistration[id] ||
        (this.optimisticDownload[id] && !this.downloadRegistered[id]);
      if (awaitingRegistration && state.phase === 'not_installed') {
        continue;
      }
      this.optimisticDownload[id] = false;
      this.downloadRegistered[id] = isModelBusyPhase(state.phase);
      nextModels[id] = state;
      if (!isModelBusyPhase(state.phase) && nextCancelling[id]) {
        nextCancelling[id] = false;
        cancellingChanged = true;
      }
      changed = true;
    }
    if (changed) {
      this.models = nextModels;
      if (cancellingChanged) {
        this.cancellingModels = nextCancelling;
      }
      this.emit();
    }
  }

  failBusyModels(error: unknown): void {
    const message = extractBridgeErrorMessage(error);
    let changed = false;
    const nextModels = { ...this.models };
    const nextCancelling = { ...this.cancellingModels };
    let cancellingChanged = false;
    for (const id of ['en', 'ml'] as const) {
      const current = this.models[id];
      if (!isModelBusyPhase(current.phase)) continue;
      this.optimisticDownload[id] = false;
      this.downloadRegistered[id] = false;
      nextModels[id] = {
        ...current,
        phase: 'failed',
        bytes_per_second: null,
        error_code: 'unknown',
        required_bytes: null,
        error_message: message,
      };
      if (nextCancelling[id]) {
        nextCancelling[id] = false;
        cancellingChanged = true;
      }
      changed = true;
    }
    if (changed) {
      this.models = nextModels;
      if (cancellingChanged) {
        this.cancellingModels = nextCancelling;
      }
      this.emit();
    }
  }

  applyProgress(state: VoiceModelState): void {
    if (state.id !== 'en' && state.id !== 'ml') return;
    const id = state.id;
    this.progressSeq[id] += 1;
    this.optimisticDownload[id] = false;
    this.downloadRegistered[id] = isModelBusyPhase(state.phase);
    this.models = {
      ...this.models,
      [id]: state,
    };
    if (!isModelBusyPhase(state.phase)) {
      if (this.cancellingModels[id]) {
        this.cancellingModels = { ...this.cancellingModels, [id]: false };
      }
      if (
        (state.phase === 'not_installed' || state.phase === 'ready') &&
        this.modelActionErrors[id]
      ) {
        this.modelActionErrors = { ...this.modelActionErrors, [id]: null };
      }
    }
    this.emit();
  }

  async downloadModel(modelId: VoiceModelId): Promise<void> {
    const opSeq = ++this.opSeq[modelId];
    this.latestOpKind[modelId] = 'download';

    let changed = false;
    if (this.cancellingModels[modelId]) {
      this.cancellingModels = { ...this.cancellingModels, [modelId]: false };
      changed = true;
    }
    if (this.modelActionErrors[modelId]) {
      this.modelActionErrors = { ...this.modelActionErrors, [modelId]: null };
      changed = true;
    }
    const current = this.models[modelId];
    if (!isModelBusyPhase(current.phase)) {
      this.optimisticDownload[modelId] = true;
      this.downloadRegistered[modelId] = false;
      this.models = {
        ...this.models,
        [modelId]: {
          ...current,
          phase: 'downloading',
          bytes_per_second: null,
          error_code: null,
          required_bytes: null,
          error_message: null,
        },
      };
      changed = true;
    }
    if (changed) this.emit();

    const ipcOutcome = await this.enqueue(modelId, async (): Promise<QueuedIpcOutcome> => {
      if (this.opSeq[modelId] !== opSeq) {
        return { status: 'superseded' };
      }
      const stepProgressSeq = this.progressSeq[modelId];
      try {
        await this.bridge.modelDownload(modelId);
        this.downloadRegistered[modelId] = true;
        return { status: 'ok', stepProgressSeq };
      } catch (error) {
        this.downloadRegistered[modelId] = false;
        return { status: 'error', error, stepProgressSeq };
      }
    });

    if (ipcOutcome.status !== 'error') {
      return;
    }
    if (
      this.progressSeq[modelId] !== ipcOutcome.stepProgressSeq ||
      this.opSeq[modelId] !== opSeq
    ) {
      return;
    }
    const list = await this.bridge.modelsStatus().catch(() => null);
    if (
      this.progressSeq[modelId] !== ipcOutcome.stepProgressSeq ||
      this.opSeq[modelId] !== opSeq
    ) {
      return;
    }
    const authoritative = list?.find((state) => state.id === modelId) ?? null;
    this.optimisticDownload[modelId] = false;
    if (authoritative && authoritative.phase !== 'not_installed') {
      this.models = { ...this.models, [modelId]: authoritative };
      this.emit();
      return;
    }
    const message = extractBridgeErrorMessage(ipcOutcome.error);
    this.models = {
      ...this.models,
      [modelId]: {
        ...(authoritative ?? this.models[modelId]),
        phase: 'failed',
        bytes_per_second: null,
        error_code: 'unknown',
        required_bytes: null,
        error_message: message,
      },
    };
    this.emit();
  }

  async cancelModelDownload(modelId: VoiceModelId): Promise<void> {
    const opSeq = ++this.opSeq[modelId];
    this.latestOpKind[modelId] = 'cancel';

    let changed = false;
    if (this.modelActionErrors[modelId]) {
      this.modelActionErrors = { ...this.modelActionErrors, [modelId]: null };
      changed = true;
    }
    if (!this.cancellingModels[modelId]) {
      this.cancellingModels = { ...this.cancellingModels, [modelId]: true };
      changed = true;
    }
    if (changed) this.emit();

    const ipcOutcome = await this.enqueue(modelId, async (): Promise<QueuedIpcOutcome> => {
      // Do not let an earlier queued cancel abort a newer transfer or remove.
      if (this.opSeq[modelId] !== opSeq) {
        return { status: 'superseded' };
      }
      const stepProgressSeq = this.progressSeq[modelId];
      try {
        await this.bridge.modelCancel(modelId);
        return { status: 'ok', stepProgressSeq };
      } catch (error) {
        return { status: 'error', error, stepProgressSeq };
      }
    });

    if (ipcOutcome.status === 'superseded') {
      return;
    }

    if (ipcOutcome.status === 'ok') {
      // Keep model state consistent with native progress: while the native worker
      // is still stopping, wait for its progress event rather than reporting the
      // model absent immediately.
      if (
        this.progressSeq[modelId] !== ipcOutcome.stepProgressSeq ||
        this.opSeq[modelId] !== opSeq
      ) {
        return;
      }
      const list = await this.bridge.modelsStatus().catch(() => null);
      if (
        this.progressSeq[modelId] !== ipcOutcome.stepProgressSeq ||
        this.opSeq[modelId] !== opSeq
      ) {
        return;
      }
      const authoritative = list?.find((state) => state.id === modelId) ?? null;
      if (authoritative) {
        this.optimisticDownload[modelId] = false;
        this.downloadRegistered[modelId] = isModelBusyPhase(authoritative.phase);
        this.models = { ...this.models, [modelId]: authoritative };
        if (!isModelBusyPhase(authoritative.phase) && this.cancellingModels[modelId]) {
          this.cancellingModels = { ...this.cancellingModels, [modelId]: false };
        }
        this.emit();
      } else if (this.optimisticDownload[modelId] && !this.downloadRegistered[modelId]) {
        // No native transfer was ever registered and status is unavailable:
        // avoid leaving a cancelled optimistic download stuck in Downloading.
        this.optimisticDownload[modelId] = false;
        this.cancellingModels = { ...this.cancellingModels, [modelId]: false };
        this.models = { ...this.models, [modelId]: emptyModelState(modelId) };
        this.emit();
      }
      return;
    }

    if (this.opSeq[modelId] !== opSeq) return;
    if (this.cancellingModels[modelId]) {
      this.cancellingModels = { ...this.cancellingModels, [modelId]: false };
      this.emit();
    }
    const message = extractBridgeErrorMessage(ipcOutcome.error);
    if (this.progressSeq[modelId] === ipcOutcome.stepProgressSeq) {
      const list = await this.bridge.modelsStatus().catch(() => null);
      if (
        this.progressSeq[modelId] === ipcOutcome.stepProgressSeq &&
        this.opSeq[modelId] === opSeq
      ) {
        const authoritative = list?.find((state) => state.id === modelId) ?? null;
        if (authoritative) {
          this.optimisticDownload[modelId] = false;
          this.downloadRegistered[modelId] = isModelBusyPhase(authoritative.phase);
          this.models = { ...this.models, [modelId]: authoritative };
          this.emit();
        } else if (this.optimisticDownload[modelId]) {
          // Cancel also rejected while only an optimistic downloading state existed:
          // surface a visible retryable failure rather than leaving it stuck.
          this.optimisticDownload[modelId] = false;
          this.models = {
            ...this.models,
            [modelId]: {
              ...this.models[modelId],
              phase: 'failed',
              bytes_per_second: null,
              error_code: 'unknown',
              required_bytes: null,
              error_message: message,
            },
          };
          this.emit();
          return;
        }
      }
    }
    if (this.opSeq[modelId] === opSeq) {
      this.modelActionErrors = {
        ...this.modelActionErrors,
        [modelId]: { action: 'cancel', message },
      };
      this.emit();
    }
  }

  async removeModel(modelId: VoiceModelId): Promise<void> {
    const opSeq = ++this.opSeq[modelId];
    this.latestOpKind[modelId] = 'remove';

    let changed = false;
    if (this.modelActionErrors[modelId]) {
      this.modelActionErrors = { ...this.modelActionErrors, [modelId]: null };
      changed = true;
    }
    if (this.cancellingModels[modelId]) {
      this.cancellingModels = { ...this.cancellingModels, [modelId]: false };
      changed = true;
    }
    if (changed) this.emit();

    const ipcOutcome = await this.enqueue(modelId, async (): Promise<QueuedIpcOutcome> => {
      if (this.opSeq[modelId] !== opSeq && this.latestOpKind[modelId] === 'remove') {
        return { status: 'superseded' };
      }
      const stepProgressSeq = this.progressSeq[modelId];
      try {
        await this.bridge.modelRemove(modelId);
        this.downloadRegistered[modelId] = false;
        return { status: 'ok', stepProgressSeq };
      } catch (error) {
        return { status: 'error', error, stepProgressSeq };
      }
    });

    if (ipcOutcome.status === 'superseded') {
      return;
    }

    if (ipcOutcome.status === 'ok') {
      if (
        this.progressSeq[modelId] !== ipcOutcome.stepProgressSeq ||
        this.opSeq[modelId] !== opSeq
      ) {
        return;
      }
      const list = await this.bridge.modelsStatus().catch(() => null);
      if (
        this.progressSeq[modelId] !== ipcOutcome.stepProgressSeq ||
        this.opSeq[modelId] !== opSeq
      ) {
        return;
      }
      const authoritative = list?.find((state) => state.id === modelId) ?? null;
      this.optimisticDownload[modelId] = false;
      this.models = {
        ...this.models,
        [modelId]: authoritative ?? emptyModelState(modelId),
      };
      this.emit();
      return;
    }

    if (this.opSeq[modelId] !== opSeq) return;
    const message = extractBridgeErrorMessage(ipcOutcome.error);
    if (this.progressSeq[modelId] === ipcOutcome.stepProgressSeq) {
      const list = await this.bridge.modelsStatus().catch(() => null);
      if (
        this.progressSeq[modelId] === ipcOutcome.stepProgressSeq &&
        this.opSeq[modelId] === opSeq
      ) {
        const authoritative = list?.find((state) => state.id === modelId) ?? null;
        if (authoritative) {
          this.optimisticDownload[modelId] = false;
          this.downloadRegistered[modelId] = isModelBusyPhase(authoritative.phase);
          this.models = { ...this.models, [modelId]: authoritative };
          this.emit();
        }
      }
    }
    if (this.opSeq[modelId] === opSeq) {
      this.modelActionErrors = {
        ...this.modelActionErrors,
        [modelId]: { action: 'remove', message },
      };
      this.emit();
    }
  }

  private enqueue<T>(modelId: VoiceModelId, run: () => Promise<T>): Promise<T> {
    const previous = this.queues[modelId];
    const next = previous.catch(() => {}).then(run);
    this.queues[modelId] = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  private emit(): void {
    this.snapshot = {
      models: this.models,
      cancellingModels: this.cancellingModels,
      modelActionErrors: this.modelActionErrors,
    };
    for (const listener of this.listeners) {
      listener();
    }
  }
}
