import { codeEngineCatalogSchema, providerCatalogSchema } from '@clio/core/v3';
import type {
  ClioRepository,
  ClioTransport,
  CodeApprovalMode,
  CodeAuthMode,
  CodeCommitResult,
  CodeGitDiff,
  CodeGitStatus,
  CodeLandRequest,
  CodeLandResult,
  CodePullRequestResult,
  CodePushResult,
  CodeSessionMode,
  CodeSessionModelRef,
  CodeSessionRecord,
  CodeSteerResponse,
  CodeTurnResponse,
} from '@clio/core/v3';
import type { QueryClient } from '@tanstack/react-query';
import { record } from '@/components/clio/code/code-engine';
import { getCodeTransport } from '@/hooks/use-code-transport';
import type { ConnectionSettings } from '@/lib/connection';
import { listCodeSchedules } from '@/lib/code-schedules-api';
import { queryKeys } from '@/lib/query-keys';
import { OPERATIONS_POLL_MS, PROVIDER_CATALOG_STALE_TIME_MS } from '@/lib/runtime-limits';
import { sharedRead } from '@/lib/shared-read';

export const CODE_ENGINES_STALE_TIME_MS = 5 * 60_000;
export const CODE_SESSIONS_STALE_TIME_MS = 30_000;
export const CODE_GIT_STALE_TIME_MS = 30_000;

const NO_SESSIONS: CodeSessionRecord[] = [];
const transportIds = new WeakMap<ClioTransport, number>();
let nextTransportId = 1;

function flightKey(t: ClioTransport, path: string): string {
  let id = transportIds.get(t);
  if (id === undefined) {
    id = nextTransportId++;
    transportIds.set(t, id);
  }
  return `code:${id}:${path}`;
}

export interface CreateCodeSessionInput {
  workspace_id?: string;
  title?: string;
  repo_path?: string;
  create_worktree?: boolean;
  branch_name?: string;
  base_ref?: string;
  engine_id?: string;
  auth_mode?: CodeAuthMode;
  model?: CodeSessionModelRef;
  mode?: CodeSessionMode;
  approval_mode?: CodeApprovalMode;
}
export interface UpdateCodeConfigInput {
  engine_id?: string;
  provider_id?: string;
  model_id?: string;
  mode?: CodeSessionMode;
  approval_mode?: CodeApprovalMode;
  auth_mode?: CodeAuthMode;
  engine_options?: Record<string, string | boolean>;
}
export interface CodeHandoffResult {
  session_id: string;
  workspace_id: string;
}

export const codePath = (sid: string, sub = '') =>
  `/v1/code/sessions/${encodeURIComponent(sid)}${sub}`;
export const codeReq = <T>(
  t: ClioTransport,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  opts: {
    body?: unknown;
    signal?: AbortSignal;
    decode?: (v: unknown) => T;
  } = {},
) => t.request<T>({ method, path, ...opts, decode: opts.decode ?? ((v) => v as T) });

const sharedCodeGet = <T>(
  t: ClioTransport,
  path: string,
  opts: { signal?: AbortSignal; decode?: (v: unknown) => T } = {},
) =>
  sharedRead(
    flightKey(t, path),
    (signal) => codeReq<T>(t, 'GET', path, { signal, decode: opts.decode }),
    opts.signal,
  );

export const getCodeEngines = (t: ClioTransport, signal?: AbortSignal) =>
  sharedCodeGet(t, '/v1/code/engines', {
    signal,
    decode: (value) => codeEngineCatalogSchema.parse(value),
  });

export const listCodeSessions = (t: ClioTransport, signal?: AbortSignal) =>
  sharedCodeGet<CodeSessionRecord[]>(t, '/v1/code/sessions', {
    signal,
    decode: (v) => {
      const rows = record(v).sessions;
      return Array.isArray(rows) ? rows : NO_SESSIONS;
    },
  });

export const getCodeModels = (
  t: ClioTransport,
  opts: { refresh?: boolean; provider?: string; signal?: AbortSignal } = {},
) => {
  const q = new URLSearchParams();
  if (opts.refresh) q.set('refresh', 'true');
  if (opts.provider) q.set('provider', opts.provider);
  const path = `/v1/code/models${q.size ? `?${q}` : ''}`;
  const decode = (v: unknown) => providerCatalogSchema.parse(v);
  return opts.refresh
    ? codeReq(t, 'GET', path, { signal: opts.signal, decode })
    : sharedCodeGet(t, path, { signal: opts.signal, decode });
};

const post = <T>(t: ClioTransport, sid: string, sub: string, body: unknown = {}) =>
  codeReq<T>(t, 'POST', codePath(sid, sub), { body });

export const runCodeTurn = (
  t: ClioTransport,
  sid: string,
  body: { prompt: string; wait?: boolean; images?: { resource_id: string }[] },
) => post<CodeTurnResponse | { accepted: boolean; session_id: string }>(t, sid, '/turns', body);
export const steerCodeSession = (t: ClioTransport, sid: string, text: string) =>
  post<CodeSteerResponse>(t, sid, '/steer', { text });
export const cancelCodeSession = (t: ClioTransport, sid: string) =>
  post<{ cancelled: boolean }>(t, sid, '/cancel');
export const handoffAgentToCode = (
  t: ClioTransport,
  body: { source_session_id: string; repo_path?: string; prompt?: string; start_turn?: boolean },
) => codeReq<CodeHandoffResult>(t, 'POST', '/v1/code/sessions/handoff', { body });
export const handoffCodeToAgent = (
  t: ClioTransport,
  sid: string,
  body: { target_session_id?: string; note?: string } = {},
) => post<CodeHandoffResult>(t, sid, '/handoff', body);

export const getCodeGitStatus = (t: ClioTransport, sid: string, signal?: AbortSignal) =>
  sharedCodeGet<CodeGitStatus>(t, codePath(sid, '/git/status'), { signal });
export const getCodeGitDiff = (
  t: ClioTransport,
  sid: string,
  opts?: { path?: string; signal?: AbortSignal },
) =>
  sharedCodeGet<CodeGitDiff>(
    t,
    codePath(sid, `/git/diff${opts?.path ? `?path=${encodeURIComponent(opts.path)}` : ''}`),
    { signal: opts?.signal },
  );
export const revertCodeGitFiles = (t: ClioTransport, sid: string, paths?: string[]) =>
  post<{ reverted_files: string[] }>(t, sid, '/git/revert', { paths: paths ?? null });
export const landCodeGitWorktree = (t: ClioTransport, sid: string, body: CodeLandRequest) =>
  post<CodeLandResult>(t, sid, '/git/land', body);
export const commitCodeGitWorktree = (
  t: ClioTransport,
  sid: string,
  body: { message: string; paths?: string[]; stage_all?: boolean },
) => post<CodeCommitResult>(t, sid, '/git/commit', body);
export const pushCodeGitBranch = (
  t: ClioTransport,
  sid: string,
  body: { remote?: string; branch?: string; set_upstream?: boolean },
) => post<CodePushResult>(t, sid, '/git/push', body);
export const createCodeGitPr = (
  t: ClioTransport,
  sid: string,
  body: { title: string; body?: string; base?: string; draft?: boolean },
) => post<CodePullRequestResult>(t, sid, '/git/pr', body);

export const codeEnginesQuery = (endpoint: string, t: ClioTransport) => ({
  queryKey: queryKeys.codeEngines(endpoint),
  queryFn: ({ signal }: { signal: AbortSignal }) => getCodeEngines(t, signal),
  staleTime: CODE_ENGINES_STALE_TIME_MS,
});

export const codeSessionsQuery = (endpoint: string, t: ClioTransport) => ({
  queryKey: queryKeys.codeSessions(endpoint),
  queryFn: ({ signal }: { signal: AbortSignal }) => listCodeSessions(t, signal),
  staleTime: CODE_SESSIONS_STALE_TIME_MS,
});

export const codeGitStatusQuery = (endpoint: string, t: ClioTransport, sid: string) => ({
  queryKey: [...queryKeys.codeGit(endpoint, sid), 'status'] as const,
  queryFn: ({ signal }: { signal: AbortSignal }) => getCodeGitStatus(t, sid, signal),
  staleTime: CODE_GIT_STALE_TIME_MS,
});

export const getCodeLiveTurn = (t: ClioTransport, sid: string, signal?: AbortSignal) =>
  sharedCodeGet(t, codePath(sid, '/live'), {
    signal,
    decode: (v) => {
      const o = record(v);
      return {
        turnId: typeof o.turn_id === 'string' ? o.turn_id : null,
        timeline: Array.isArray(o.timeline) ? o.timeline : [],
        cursor: String(o.cursor ?? ''),
      };
    },
  });

/** Warm Code surface queries in parallel on boot or navigation intent so the page renders populated. */
export function prefetchCodeSurface(
  queryClient: QueryClient,
  settings: Pick<ConnectionSettings, 'endpoint' | 'token'>,
  opts: { sessionId?: string; repository?: ClioRepository } = {},
): void {
  const { endpoint } = settings;
  if (!endpoint) return;
  const transport = getCodeTransport(settings);
  void queryClient.prefetchQuery(codeEnginesQuery(endpoint, transport));
  void queryClient.prefetchQuery({
    queryKey: queryKeys.codeModels(endpoint),
    queryFn: ({ signal }) => getCodeModels(transport, { signal }),
    staleTime: PROVIDER_CATALOG_STALE_TIME_MS,
  });
  void queryClient.prefetchQuery({
    queryKey: queryKeys.codeSchedules(endpoint),
    queryFn: ({ signal }) => listCodeSchedules(transport, signal),
    staleTime: OPERATIONS_POLL_MS,
  });
  const warmed = new Set<string>();
  const warmThread = (sid: string) => {
    if (warmed.has(sid)) return;
    warmed.add(sid);
    void queryClient.prefetchQuery(codeGitStatusQuery(endpoint, transport, sid));
    const repo = opts.repository;
    if (!repo) return;
    void queryClient.prefetchQuery({
      queryKey: queryKeys.pendingInteractions(endpoint, sid),
      queryFn: ({ signal }) =>
        repo.pendingInteractionProjection?.(sid, true, signal) ?? { interactions: [] },
    });
    void queryClient.prefetchQuery({
      queryKey: queryKeys.queuedMessages(endpoint, sid),
      queryFn: ({ signal }) => repo.queuedMessages(sid, signal),
    });
  };
  let knownTarget = opts.sessionId;
  if (!knownTarget) {
    try {
      knownTarget = window.sessionStorage.getItem(`clio.code.last-thread:${endpoint}`) ?? undefined;
    } catch {
      // Storage may be unavailable in a locked-down profile.
    }
  }
  if (knownTarget) warmThread(knownTarget);
  void queryClient
    .fetchQuery(codeSessionsQuery(endpoint, transport))
    .then((rows) => {
      const target =
        opts.sessionId ??
        (knownTarget && rows.some((r) => r.id === knownTarget) ? knownTarget : rows[0]?.id);
      if (target) warmThread(target);
    })
    .catch(() => undefined);
}

export function groupCodeSessionsByRepo(sessions: readonly CodeSessionRecord[]) {
  const grouped: Record<string, CodeSessionRecord[]> = {};
  for (const s of sessions) (grouped[String(s.metadata?.code?.repo_root ?? '')] ??= []).push(s);
  return grouped;
}
