import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  type AuthCompleteInput,
  type AuthSignOutResponse,
  type AuthStartInput,
  type AuthSubject,
} from '@clio/core/v3';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

export function normalizeAuthSubjectId(subjectId: string): string {
  const trimmed = subjectId.trim();
  if (!trimmed) return '';
  const parts = trimmed.split(':');
  if (parts.length === 2 && (parts[0] === 'model' || parts[0] === 'storage' || parts[0] === 'mcp')) {
    return `${parts[0]}:${parts[1]}:default`;
  }
  if (parts.length === 3 && parts[0] === 'obsidian') {
    return `storage:obsidian:${parts[2] || 'default'}`;
  }
  return trimmed;
}

export function authSubjectsQueryKey(endpoint: string) {
  return queryKeys.key('unified-auth-subjects', endpoint);
}

export function authSubjectQueryKey(endpoint: string, subjectId: string) {
  return queryKeys.key('unified-auth-subject', endpoint, normalizeAuthSubjectId(subjectId));
}

/**
 * Monotonically apply an AuthSubject snapshot into both list and item caches
 * so an older HTTP response can never overwrite a fresher SSE `auth.status.changed`.
 */
export function upsertAuthSubjectInCache(
  queryClient: QueryClient,
  endpoint: string,
  next: AuthSubject,
): void {
  const canonicalId = normalizeAuthSubjectId(next.subject_id);
  const normalizedNext =
    canonicalId === next.subject_id ? next : { ...next, subject_id: canonicalId };
  const itemKey = authSubjectQueryKey(endpoint, canonicalId);
  queryClient.setQueryData<AuthSubject>(itemKey, (prev) => {
    if (prev && prev.version > normalizedNext.version) return prev;
    return normalizedNext;
  });
  const listKey = authSubjectsQueryKey(endpoint);
  queryClient.setQueryData<AuthSubject[]>(listKey, (prev) => {
    if (!prev) return [normalizedNext];
    const index = prev.findIndex(
      (item) => normalizeAuthSubjectId(item.subject_id) === canonicalId,
    );
    if (index < 0) return [...prev, normalizedNext];
    const existing = prev[index];
    if (existing && existing.version > normalizedNext.version) return prev;
    const copy = prev.slice();
    copy[index] = normalizedNext;
    return copy;
  });
}

export function invalidateAuthDependents(
  queryClient: QueryClient,
  endpoint: string,
  scope: string,
  subject?: Pick<AuthSubject, 'kind' | 'provider_id' | 'dependent_targets'>,
): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.key('auth-posture', endpoint) });
  if (
    !subject ||
    subject.kind === 'model_provider' ||
    subject.kind === 'model' ||
    subject.dependent_targets.length > 0
  ) {
    void queryClient.invalidateQueries({ queryKey: queryKeys.providerCatalog(endpoint, scope) });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.languageModelConfiguration(endpoint, scope),
    });
    if (subject?.provider_id) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.providerModels(endpoint, scope, subject.provider_id),
      });
    }
    for (const target of subject?.dependent_targets ?? []) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.providerModels(endpoint, scope, target),
      });
    }
  }
  if (!subject || subject.kind === 'storage_account' || subject.kind === 'storage') {
    void queryClient.invalidateQueries({ queryKey: ['connected-storage', scope] });
  }
  if (!subject || subject.kind === 'obsidian' || subject.provider_id === 'obsidian') {
    void queryClient.invalidateQueries({ queryKey: ['obsidian-account', scope] });
    void queryClient.invalidateQueries({ queryKey: ['obsidian-vaults', scope] });
  }
  if (!subject || subject.kind === 'mcp_server' || subject.kind === 'mcp') {
    void queryClient.invalidateQueries({
      queryKey: queryKeys.key('mcp-configurations', endpoint),
    });
    void queryClient.invalidateQueries({ queryKey: queryKeys.key('mcp-servers', endpoint) });
    void queryClient.invalidateQueries({ queryKey: queryKeys.key('tools', endpoint) });
  }
}

export function useAuthSubjects() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  return useQuery({
    queryKey: authSubjectsQueryKey(settings.endpoint),
    queryFn: ({ signal }) => repository.listAuthSubjects(signal),
    retry: false,
  });
}

export function useAuthSubject(
  subjectId: string,
  options: {
    enabled?: boolean;
    onReady?: (subject: AuthSubject) => void;
    onSignedOut?: (response: AuthSignOutResponse) => void;
  } = {},
) {
  const { enabled = true, onReady, onSignedOut } = options;
  const canonicalSubjectId = normalizeAuthSubjectId(subjectId);
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryClient = useQueryClient();

  const listQuery = useQuery({
    queryKey: authSubjectsQueryKey(settings.endpoint),
    queryFn: ({ signal }) => repository.listAuthSubjects(signal),
    enabled: Boolean(enabled && canonicalSubjectId),
    retry: false,
  });

  const targetSegment = canonicalSubjectId.split(':')[1] ?? '';
  const matchedFromList = listQuery.data?.find(
    (item) =>
      normalizeAuthSubjectId(item.subject_id) === canonicalSubjectId ||
      (targetSegment.length > 0 && item.dependent_targets.includes(targetSegment)),
  );
  const resolvedSubjectId = matchedFromList
    ? normalizeAuthSubjectId(matchedFromList.subject_id)
    : canonicalSubjectId;

  const itemQuery = useQuery({
    queryKey: authSubjectQueryKey(settings.endpoint, resolvedSubjectId),
    queryFn: ({ signal }) => repository.authSubject(resolvedSubjectId, signal),
    enabled: Boolean(enabled && resolvedSubjectId && (!listQuery.isLoading || Boolean(matchedFromList))),
    initialData: () => matchedFromList,
    retry: false,
  });

  const subject = itemQuery.data ?? matchedFromList;

  // Fire onReady once when a subject transitions into `ready` while mounted.
  const prevStateRef = useRef<AuthSubject['state'] | undefined>(subject?.state);
  useEffect(() => {
    const prev = prevStateRef.current;
    const curr = subject?.state;
    prevStateRef.current = curr;
    if (subject && curr === 'ready' && prev && prev !== 'ready') {
      onReady?.(subject);
    }
  }, [subject, onReady]);

  // Device-code flows poll `complete` at the server-declared interval until
  // the backend transitions the subject out of `signing_in`. Redirect/paste
  // flows complete via HTTP callback or explicit paste and push via SSE.
  const pendingFlow = subject?.state === 'signing_in' ? subject.pending_flow : null;
  const autoPollFlowId =
    pendingFlow && pendingFlow.method === 'device_code' ? pendingFlow.flow_id : undefined;
  const pollIntervalMs = Math.max(2000, Math.round((pendingFlow?.interval_s ?? 5) * 1000));

  useEffect(() => {
    if (!enabled || !resolvedSubjectId || !autoPollFlowId) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      if (cancelled) return;
      void repository
        .completeAuthSubject(resolvedSubjectId, {
          flow_id: autoPollFlowId,
          await_probe: false,
        })
        .then((updated) => {
          if (cancelled) return;
          upsertAuthSubjectInCache(queryClient, settings.endpoint, updated);
          if (updated.state !== 'signing_in') {
            invalidateAuthDependents(queryClient, settings.endpoint, scope, updated);
          }
        })
        .catch(() => {
          // Transient poll errors surface when the server pushes `failed` or on next read.
        });
    }, pollIntervalMs);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    autoPollFlowId,
    resolvedSubjectId,
    enabled,
    pollIntervalMs,
    queryClient,
    repository,
    scope,
    settings.endpoint,
  ]);

  const applySubject = (updated: AuthSubject) => {
    upsertAuthSubjectInCache(queryClient, settings.endpoint, updated);
    invalidateAuthDependents(queryClient, settings.endpoint, scope, updated);
  };

  const start = useMutation({
    mutationFn: (input: AuthStartInput = {}) =>
      repository.startAuthSubject(resolvedSubjectId, input),
    onSuccess: applySubject,
  });

  const complete = useMutation({
    mutationFn: (input: AuthCompleteInput) =>
      repository.completeAuthSubject(resolvedSubjectId, { await_probe: false, ...input }),
    onSuccess: applySubject,
  });

  const cancel = useMutation({
    mutationFn: (flowId?: string) => repository.cancelAuthSubject(resolvedSubjectId, flowId),
    onSuccess: applySubject,
  });

  const check = useMutation({
    mutationFn: (opts: { await_probe?: boolean; force_refresh?: boolean } = {}) =>
      repository.checkAuthSubject(resolvedSubjectId, { await_probe: false, ...opts }),
    onSuccess: applySubject,
  });

  const signOut = useMutation({
    mutationFn: () => repository.signOutAuthSubject(resolvedSubjectId),
    onSuccess: (response) => {
      applySubject(response.subject);
      onSignedOut?.(response);
    },
  });

  const revoke = useMutation({
    mutationFn: () => repository.revokeAuthSubject(resolvedSubjectId),
    onSuccess: (response) => {
      applySubject(response.subject);
      onSignedOut?.(response);
    },
  });

  const activeError =
    start.error ?? complete.error ?? cancel.error ?? check.error ?? signOut.error ?? revoke.error;

  return {
    subject,
    isLoading: itemQuery.isLoading,
    queryError: itemQuery.error,
    activeError,
    start,
    complete,
    cancel,
    check,
    signOut,
    revoke,
  };
}
