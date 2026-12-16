import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import type {
  CodeDeleteOptions,
  CodeDeleteResult,
  CodeEngineCatalog,
  CodeSessionRecord,
} from '@clio/core/v3';
import { record } from '@/components/clio/code/code-engine';
import {
  codeEnginesQuery,
  codePath,
  codeReq,
  codeSessionsQuery,
  groupCodeSessionsByRepo,
  handoffCodeToAgent,
  type CreateCodeSessionInput,
  type UpdateCodeConfigInput,
} from '@/lib/code-api';
import { useCodeTransport } from '@/hooks/use-code-transport';
import { queryKeys } from '@/lib/query-keys';

const EMPTY_CATALOG: CodeEngineCatalog = { engines: [] };
const NO_SESSIONS: CodeSessionRecord[] = [];

export function useCodeSessions() {
  const { settings, transport: tr } = useCodeTransport();
  const queryClient = useQueryClient();
  const key = queryKeys.codeSessions(settings.endpoint);
  const engines = useQuery(codeEnginesQuery(settings.endpoint, tr));
  const sessions = useQuery(codeSessionsQuery(settings.endpoint, tr));
  const patch = (fn: (rows: CodeSessionRecord[]) => CodeSessionRecord[]) =>
    queryClient.setQueryData<CodeSessionRecord[]>(key, (rows) => fn(rows ?? []));
  const rows = sessions.data ?? NO_SESSIONS;
  const err = engines.error ?? sessions.error;
  return {
    engineCatalog: engines.data ?? EMPTY_CATALOG,
    sessions: rows,
    byRepo: useMemo(() => groupCodeSessionsByRepo(rows), [rows]),
    loading: sessions.isPending,
    error: err ? (err instanceof Error ? err.message : String(err)) : null,
    refresh: async () => {
      await Promise.all([engines.refetch(), sessions.refetch()]);
    },
    createSession: async (body: CreateCodeSessionInput) => {
      const created = await codeReq<CodeSessionRecord>(tr, 'POST', '/v1/code/sessions', { body });
      patch((list) => [created, ...list.filter((r) => r.id !== created.id)]);
      return created;
    },
    deleteSession: async (sid: string, opts: CodeDeleteOptions = {}) => {
      const qs = Object.entries(opts)
        .filter(([, v]) => typeof v === 'boolean')
        .map(([k, v]) => `${k}=${v}`)
        .join('&');
      await codeReq<CodeDeleteResult>(tr, 'DELETE', `${codePath(sid)}${qs ? `?${qs}` : ''}`);
      patch((list) => list.filter((r) => r.id !== sid));
    },
    updateConfig: async (sid: string, body: UpdateCodeConfigInput) => {
      const updated = await codeReq<CodeSessionRecord>(tr, 'PATCH', codePath(sid, '/config'), {
        body,
        decode: (v) => (record(v).session ?? v) as CodeSessionRecord,
      });
      patch((list) => list.map((r) => (r.id === sid ? updated : r)));
      return updated;
    },
    handoffToAgent: useCallback((sid: string) => handoffCodeToAgent(tr, sid), [tr]),
  };
}
