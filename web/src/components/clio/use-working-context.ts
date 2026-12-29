import type { ContextControls } from '@clio/core/v3';
import { hashKey, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { queryKeys } from '@/lib/query-keys';
import {
  beginQueryWrite,
  clearQueryWriteError,
  finishQueryWriteError,
  finishQueryWriteSuccess,
  useQueryWriteState,
} from '@/lib/query-write-ownership';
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
  keyHash: string;
  value: ContextDraft;
  version: number;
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
  const queryKey = queryKeys.workingContext(settings.endpoint, scope, providerId, modelId);
  const queryKeyHash = hashKey(queryKey);
  const controls = useQuery({
    queryKey,
    queryFn: ({ signal }) => repository.workingContext(providerId, modelId, '', signal),
    placeholderData: seed,
    staleTime: 30_000,
  });
  const current = controls.data ?? seed;
  const writeState = useQueryWriteState(client, queryKey);

  const [draftEntry, setDraftEntry] = useState<DraftEntry | undefined>();
  const draftEntryRef = useRef<DraftEntry | undefined>(draftEntry);
  const nextDraftVersionRef = useRef(0);

  const activeQueryKeyRef = useRef(queryKey);
  const activeKeyHashRef = useRef(queryKeyHash);

  // What the callbacks read must be what is on screen, before anyone can act on it.
  useLayoutEffect(() => {
    draftEntryRef.current = draftEntry;
  }, [draftEntry]);
  useLayoutEffect(() => {
    activeQueryKeyRef.current = queryKey;
    activeKeyHashRef.current = queryKeyHash;
  });

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const setDraft = useCallback(
    (next: ContextDraft | undefined) => {
      const keyHash = activeKeyHashRef.current;
      if (next === undefined) {
        draftEntryRef.current = undefined;
        setDraftEntry(undefined);
      } else {
        nextDraftVersionRef.current += 1;
        const entry: DraftEntry = { keyHash, value: next, version: nextDraftVersionRef.current };
        draftEntryRef.current = entry;
        setDraftEntry(entry);
      }
      clearQueryWriteError(client, activeQueryKeyRef.current);
    },
    [client],
  );

  const draft = draftEntry && draftEntry.keyHash === queryKeyHash ? draftEntry.value : undefined;
  const value = draft ?? modelContextDraft(current);
  const error = contextDraftError(value, { minimum: current.minimum, maximum: current.maximum });

  const save = useCallback(() => {
    const currentDraftEntry = draftEntryRef.current;
    if (!currentDraftEntry || currentDraftEntry.keyHash !== queryKeyHash || error) return;

    const origin = captureOrigin();
    const targetKey = queryKeys.workingContext(origin.endpoint, origin.scope, providerId, modelId);
    const targetKeyHash = hashKey(targetKey);
    const submittedDraft = currentDraftEntry.value;
    const submittedVersion = currentDraftEntry.version;
    const ticket = beginQueryWrite(client, targetKey);

    void repository
      .saveWorkingContext(providerId, {
        model: modelId,
        choice: submittedDraft.choice === 'number' ? 'number' : 'max',
        tokens: submittedDraft.choice === 'number' ? Number(submittedDraft.tokens) : undefined,
      })
      .then(
        (saved) => {
          finishQueryWriteSuccess(client, ticket, () => {
            client.setQueryData(targetKey, saved);
            void client.invalidateQueries({
              queryKey: queryKeys.providerCatalog(origin.endpoint, origin.scope),
            });
            if (
              mountedRef.current &&
              draftEntryRef.current?.keyHash === targetKeyHash &&
              draftEntryRef.current.version === submittedVersion
            ) {
              draftEntryRef.current = undefined;
              setDraftEntry(undefined);
            }
          });
        },
        (err: unknown) => {
          finishQueryWriteError(client, ticket, err instanceof Error ? err.message : String(err));
        },
      );
  }, [captureOrigin, client, error, modelId, providerId, queryKeyHash, repository]);

  return {
    current,
    draft,
    value,
    setDraft,
    error,
    saving: writeState?.status === 'pending',
    saveError: writeState?.status === 'error' ? writeState.error : undefined,
    save,
  };
}
