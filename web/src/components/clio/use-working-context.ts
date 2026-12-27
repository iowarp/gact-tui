import type { ContextControls } from '@clio/core/v3';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { contextDraftError, modelContextDraft, type ContextDraft } from './context-control-model';

export interface WorkingContextState {
  current: ContextControls;
  draft: ContextDraft | undefined;
  value: ContextDraft;
  setDraft: (next: ContextDraft | undefined) => void;
  error: string | undefined;
  saving: boolean;
  saveError: string | undefined;
  save: () => void;
}

interface DraftEntry {
  key: string;
  value: ContextDraft;
  version: number;
}

interface SaveScopeState {
  latestAttemptId: number;
  pendingCount: number;
  error: string | undefined;
}

function workingContextKey(
  endpoint: string,
  scope: string,
  providerId: string,
  modelId: string,
): string {
  return `${endpoint}\0${scope}\0${providerId}\0${modelId}`;
}

/**
 * The working context of a model CLIO binds but does not run: what the agent
 * loop and auto-compaction budget against, bounded by the model's reported
 * maximum. The page holds the draft so its one save bar can carry it.
 */
export function useWorkingContext({
  providerId,
  modelId,
  seed,
}: {
  providerId: string;
  modelId: string;
  /** The catalog row's `context_controls`, shown until the live control answers. */
  seed: ContextControls;
}): WorkingContextState {
  const repository = useRepository();
  const client = useQueryClient();
  const { settings } = useConnectionSettings();
  const { captureOrigin, scope } = useConnectionActionOrigin();
  const contextKey = workingContextKey(settings.endpoint, scope, providerId, modelId);
  const queryKey = queryKeys.workingContext(settings.endpoint, scope, providerId, modelId);
  const controls = useQuery({
    queryKey,
    queryFn: ({ signal }) => repository.workingContext(providerId, modelId, '', signal),
    placeholderData: seed,
    staleTime: 30_000,
  });
  const current = controls.data ?? seed;

  const [draftEntry, setDraftEntry] = useState<DraftEntry | undefined>();
  const draftEntryRef = useRef<DraftEntry | undefined>(draftEntry);
  draftEntryRef.current = draftEntry;
  const nextDraftVersionRef = useRef(0);

  const activeKeyRef = useRef(contextKey);
  activeKeyRef.current = contextKey;

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const nextAttemptIdRef = useRef(0);
  const saveStateByKeyRef = useRef<Map<string, SaveScopeState>>(new Map());
  const [, setSaveTick] = useState(0);

  // Drop settled errors for previously active scopes when switching context.
  useEffect(() => {
    let pruned = false;
    for (const [key, state] of saveStateByKeyRef.current) {
      if (key !== contextKey && state.pendingCount === 0) {
        saveStateByKeyRef.current.delete(key);
        pruned = true;
      }
    }
    if (pruned && mountedRef.current) setSaveTick((n) => n + 1);
  }, [contextKey]);

  const setDraft = useCallback((next: ContextDraft | undefined) => {
    const key = activeKeyRef.current;
    if (next === undefined) {
      draftEntryRef.current = undefined;
      setDraftEntry(undefined);
    } else {
      nextDraftVersionRef.current += 1;
      const entry: DraftEntry = { key, value: next, version: nextDraftVersionRef.current };
      draftEntryRef.current = entry;
      setDraftEntry(entry);
    }
    const existing = saveStateByKeyRef.current.get(key);
    if (existing?.error) {
      if (existing.pendingCount === 0) {
        saveStateByKeyRef.current.delete(key);
      } else {
        saveStateByKeyRef.current.set(key, { ...existing, error: undefined });
      }
      setSaveTick((n) => n + 1);
    }
  }, []);

  const draft = draftEntry && draftEntry.key === contextKey ? draftEntry.value : undefined;
  const value = draft ?? modelContextDraft(current);
  const error = contextDraftError(value, { minimum: current.minimum, maximum: current.maximum });

  const save = useCallback(() => {
    const currentDraftEntry = draftEntryRef.current;
    if (!currentDraftEntry || currentDraftEntry.key !== contextKey || error) return;

    const origin = captureOrigin();
    const attemptKey = workingContextKey(origin.endpoint, origin.scope, providerId, modelId);
    const submittedDraft = currentDraftEntry.value;
    const submittedVersion = currentDraftEntry.version;
    const attemptId = ++nextAttemptIdRef.current;

    const prev = saveStateByKeyRef.current.get(attemptKey);
    saveStateByKeyRef.current.set(attemptKey, {
      latestAttemptId: attemptId,
      pendingCount: (prev?.pendingCount ?? 0) + 1,
      error: undefined,
    });
    setSaveTick((n) => n + 1);

    void repository
      .saveWorkingContext(providerId, {
        model: modelId,
        choice: submittedDraft.choice === 'number' ? 'number' : 'max',
        tokens: submittedDraft.choice === 'number' ? Number(submittedDraft.tokens) : undefined,
      })
      .then(
        (saved) => {
          const entry = saveStateByKeyRef.current.get(attemptKey);
          const isLatest = entry?.latestAttemptId === attemptId;
          const nextPending = Math.max(0, (entry?.pendingCount ?? 1) - 1);
          if (nextPending === 0) {
            saveStateByKeyRef.current.delete(attemptKey);
          } else if (entry) {
            saveStateByKeyRef.current.set(attemptKey, {
              ...entry,
              pendingCount: nextPending,
            });
          }

          if (isLatest) {
            client.setQueryData(
              queryKeys.workingContext(origin.endpoint, origin.scope, providerId, modelId),
              saved,
            );
            void client.invalidateQueries({
              queryKey: queryKeys.providerCatalog(origin.endpoint, origin.scope),
            });
            if (
              mountedRef.current &&
              draftEntryRef.current?.key === attemptKey &&
              draftEntryRef.current.version === submittedVersion
            ) {
              draftEntryRef.current = undefined;
              setDraftEntry(undefined);
            }
          }

          if (mountedRef.current) setSaveTick((n) => n + 1);
        },
        (err: unknown) => {
          const entry = saveStateByKeyRef.current.get(attemptKey);
          const isLatest = entry?.latestAttemptId === attemptId;
          const nextPending = Math.max(0, (entry?.pendingCount ?? 1) - 1);
          const message = err instanceof Error ? err.message : String(err);

          if (nextPending === 0) {
            if (isLatest && mountedRef.current && activeKeyRef.current === attemptKey) {
              saveStateByKeyRef.current.set(attemptKey, {
                latestAttemptId: attemptId,
                pendingCount: 0,
                error: message,
              });
            } else {
              saveStateByKeyRef.current.delete(attemptKey);
            }
          } else if (entry) {
            saveStateByKeyRef.current.set(attemptKey, {
              ...entry,
              pendingCount: nextPending,
              error: isLatest ? message : entry.error,
            });
          }

          if (mountedRef.current) setSaveTick((n) => n + 1);
        },
      );
  }, [captureOrigin, client, contextKey, error, modelId, providerId, repository]);

  const activeSaveState = saveStateByKeyRef.current.get(contextKey);

  return {
    current,
    draft,
    value,
    setDraft,
    error,
    saving: (activeSaveState?.pendingCount ?? 0) > 0,
    saveError: activeSaveState?.error,
    save,
  };
}
