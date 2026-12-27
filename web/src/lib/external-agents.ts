import { decodeEventEnvelope, type TransportFrame } from '@clio/core/v3';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { scheduleBackgroundRead } from '@/lib/background-read-scheduler';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

export interface ExternalAgentAvailability {
  available: boolean;
  reason: string;
  message: string;
  fix?: string;
  details?: Record<string, unknown>;
}

export interface ExternalAgentSettingOption {
  value: string;
  name: string;
  description?: string;
}

export interface ExternalAgentSettingGroup {
  group: string;
  name: string;
  options: ExternalAgentSettingOption[];
}

export interface ExternalAgentSetting {
  id: string;
  name: string;
  description?: string;
  category?: string;
  type: 'select' | 'boolean';
  current_value: string | boolean;
  options?: ExternalAgentSettingOption[];
  groups?: ExternalAgentSettingGroup[];
}

export interface ExternalAgentEntry {
  id: string;
  plugin_id: string;
  plugin_ref: string;
  title: string;
  description: string;
  protocol: 'acp' | 'a2a' | string;
  profile?: string;
  platforms: string[];
  model_proxy: boolean;
  workspace_mode?: string;
  surfaces?: string[];
  endpoint?: string;
  subagent?: {
    id?: string;
    name?: string;
    description?: string;
  } | null;
  availability: ExternalAgentAvailability;
}

export interface ExternalAgentSettingsState {
  session_id?: string | null;
  agent_id: string;
  protocol: 'acp' | 'a2a' | string;
  active: boolean;
  editable?: boolean;
  settings: ExternalAgentSetting[];
  settings_extension?: string | null;
  extension_uri?: string | null;
  updated_at?: string;
  agent_card?: {
    name?: string;
    description?: string;
    version?: string;
    url?: string;
    skills?: Array<{ id?: string; name?: string; description?: string; tags?: string[] }>;
    capabilities?: {
      streaming?: boolean;
      pushNotifications?: boolean;
      stateTransitionHistory?: boolean;
      extensions?: Array<{ uri?: string; description?: string; required?: boolean }>;
      [key: string]: unknown;
    };
    [key: string]: unknown;
  } | null;
}

export interface ExternalAgentDiffFile {
  path: string;
  status: string;
  insertions: number;
  deletions: number;
}

export interface ExternalAgentDiff {
  branch: string;
  base_branch: string;
  worktree_path: string;
  files: ExternalAgentDiffFile[];
  patch: string;
  truncated: boolean;
  dirty: boolean;
}

export type ExternalAgentLandStrategy = 'squash' | 'auto' | 'ff_only';

export type ExternalAgentLandOutcome =
  | 'squashed'
  | 'fast_forward'
  | 'merged'
  | 'up_to_date'
  | 'conflicts'
  | 'not_fast_forward';

export interface ExternalAgentLandResult {
  landed: boolean;
  outcome?: ExternalAgentLandOutcome | (string & {});
  strategy?: ExternalAgentLandStrategy | (string & {});
  source_branch?: string;
  target_branch?: string;
  commit_sha?: string | null;
  conflicts?: string[];
  message?: string;
}

export interface CreateExternalAgentSessionInput {
  agentId: string;
  workspaceId?: string;
  title?: string;
  repoPath?: string;
  baseBranch?: string;
  providerId?: string;
  modelId?: string;
}

export interface CreateExternalAgentSessionResponse {
  session: {
    id: string;
    workspace_id: string;
    title: string;
    metadata?: Record<string, unknown>;
  };
  external_agent: {
    id: string;
    protocol: string;
    plugin_ref?: string;
    worktree_path?: string;
    branch?: string;
    base_branch?: string;
    repo_root?: string;
  };
  settings: ExternalAgentSettingsState;
  agent_card?: Record<string, unknown> | null;
}

export interface CodeCheckpoint {
  paired: boolean;
  files: boolean;
  summary: boolean;
  detail: string;
}

export function sessionExternalAgentMeta(
  metadata: Record<string, unknown> | null | undefined,
): {
  id: string;
  protocol?: string;
  plugin_ref?: string;
  worktree_path?: string;
  branch?: string;
  base_branch?: string;
  repo_root?: string;
  checkpoints: boolean;
  pendingRewindMessageId?: string;
  checkpoint?: CodeCheckpoint;
} | null {
  if (!metadata || typeof metadata !== 'object') return null;
  const raw = metadata.external_agent;
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== 'string' || !record.id.trim()) return null;
  const point = record.checkpoint;
  const pending = record.pending_rewind;
  return {
    id: record.id.trim(),
    protocol: typeof record.protocol === 'string' ? record.protocol : undefined,
    plugin_ref: typeof record.plugin_ref === 'string' ? record.plugin_ref : undefined,
    worktree_path: typeof record.worktree_path === 'string' ? record.worktree_path : undefined,
    branch: typeof record.branch === 'string' ? record.branch : undefined,
    base_branch: typeof record.base_branch === 'string' ? record.base_branch : undefined,
    repo_root: typeof record.repo_root === 'string' ? record.repo_root : undefined,
    checkpoints: record.checkpoints === true,
    pendingRewindMessageId:
      pending &&
      typeof pending === 'object' &&
      'message_id' in pending &&
      typeof pending.message_id === 'string' &&
      pending.message_id.trim()
        ? pending.message_id.trim()
        : undefined,
    checkpoint:
      point && typeof point === 'object' && !Array.isArray(point)
        ? {
            paired: 'ready' in point && point.ready === true,
            files: 'files' in point && point.files === true,
            summary: 'summary' in point && point.summary === true,
            detail: 'detail' in point && typeof point.detail === 'string' ? point.detail : '',
          }
        : undefined,
  };
}

export class ExternalAgentRequestError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly recoverable?: boolean;

  constructor(
    message: string,
    options: { status: number; code?: string; recoverable?: boolean },
  ) {
    super(message);
    this.name = 'ExternalAgentRequestError';
    this.status = options.status;
    this.code = options.code;
    this.recoverable = options.recoverable;
  }
}

export function isExternalAgentSessionChangedError(error: unknown): boolean {
  return (
    error instanceof ExternalAgentRequestError &&
    error.code === 'external_agent_session_changed'
  );
}

export function isExternalAgentNonExternalSessionError(error: unknown): boolean {
  return (
    error instanceof ExternalAgentRequestError &&
    error.code === 'session_not_external'
  );
}

function readStructuredErrorObject(value: unknown): {
  code?: string;
  message?: string;
  recoverable?: boolean;
} | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const code =
    typeof record.error === 'string' && record.error.trim() ? record.error.trim() : undefined;
  const message =
    typeof record.message === 'string' && record.message.trim() ? record.message.trim() : undefined;
  const recoverable = typeof record.recoverable === 'boolean' ? record.recoverable : undefined;
  if (!code && !message && recoverable === undefined) return null;
  return { code, message, recoverable };
}

async function externalAgentRequest<T>(
  endpoint: string,
  token: string | undefined,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const base = endpoint.replace(/\/+$/u, '');
  const headers = new Headers(init?.headers);
  headers.set('Accept', 'application/json');
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const response = await fetch(`${base}${path}`, {
    ...init,
    headers,
  });
  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    let code: string | undefined;
    let recoverable: boolean | undefined;
    try {
      const payload = (await response.json()) as {
        error?: unknown;
        detail?: unknown;
        message?: unknown;
      };
      const nestedDetailError =
        payload.detail &&
        typeof payload.detail === 'object' &&
        !Array.isArray(payload.detail) &&
        'error' in payload.detail
          ? readStructuredErrorObject((payload.detail as { error?: unknown }).error)
          : null;
      const structuredError =
        readStructuredErrorObject(payload.error) ??
        nestedDetailError ??
        readStructuredErrorObject(payload.detail);
      if (structuredError) {
        code = structuredError.code;
        recoverable = structuredError.recoverable;
        if (structuredError.message) {
          detail = structuredError.message;
        } else if (structuredError.code) {
          detail = structuredError.code;
        }
      } else if (typeof payload.error === 'string' && payload.error.trim()) {
        detail = payload.error.trim();
        code = payload.error.trim();
      } else if (typeof payload.detail === 'string' && payload.detail.trim()) {
        detail = payload.detail.trim();
      } else if (typeof payload.message === 'string' && payload.message.trim()) {
        detail = payload.message.trim();
      }
    } catch {
      // keep status text
    }
    throw new ExternalAgentRequestError(detail, {
      status: response.status,
      code,
      recoverable,
    });
  }
  return (await response.json()) as T;
}

export const externalAgentQueryKeys = {
  list: (scope: string) => ['external-agents', scope] as const,
  sessionsPrefix: (scope: string) => ['external-agent-sessions', scope] as const,
  sessions: (scope: string, agentId: string, workspaceId: string, limit: number) =>
    ['external-agent-sessions', scope, agentId, workspaceId, limit] as const,
  settings: (scope: string, sessionId: string) =>
    ['external-agent-settings', scope, sessionId] as const,
  agentSettingsPrefix: (scope: string) =>
    ['external-agent-settings-by-agent', scope] as const,
  agentSettings: (scope: string, agentId: string) =>
    ['external-agent-settings-by-agent', scope, agentId] as const,
  diff: (scope: string, sessionId: string) =>
    ['external-agent-diff', scope, sessionId] as const,
};

export function selectExternalAgentsForSurface(
  agents: readonly ExternalAgentEntry[] | undefined,
  surface: string,
): ExternalAgentEntry[] {
  if (!agents?.length) return [];
  const target = surface.trim().toLowerCase();
  const matched = agents.filter((entry) =>
    (entry.surfaces ?? []).some((item) => item.trim().toLowerCase() === target),
  );
  const available = matched.filter((entry) => entry.availability.available);
  const unavailable = matched.filter((entry) => !entry.availability.available);
  return [...available, ...unavailable];
}

export function isClioCoder(agent: { id: string; protocol?: string } | null): boolean {
  return agent?.id === 'clio-coder' && agent.protocol === 'acp';
}

export function selectCodeExternalAgents(
  agents: readonly ExternalAgentEntry[] | undefined,
): ExternalAgentEntry[] {
  return selectExternalAgentsForSurface(agents, 'code').filter(
    (entry) => entry.plugin_id === 'coding' && isClioCoder(entry),
  );
}

export function findCodeExternalAgent(
  agents: readonly ExternalAgentEntry[] | undefined,
): ExternalAgentEntry | undefined {
  return selectCodeExternalAgents(agents)[0];
}

export function useExternalAgents(enabled = true) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: externalAgentQueryKeys.list(scope),
    enabled: enabled && Boolean(settings.endpoint),
    staleTime: 15_000,
    queryFn: async ({ signal }) => {
      const payload = await scheduleBackgroundRead(
        settings.endpoint,
        signal,
        () =>
          externalAgentRequest<{
            agents?: ExternalAgentEntry[];
            external_agents?: ExternalAgentEntry[];
          }>(settings.endpoint, settings.token, '/v1/external-agents', { signal }),
        'normal',
      );
      return payload.agents ?? payload.external_agents ?? [];
    },
  });
}

export interface ExternalAgentSessionSummary {
  id: string;
  title: string;
  workspace_id: string;
  branch?: string;
  metadata?: Record<string, unknown>;
}

export interface ExternalAgentSessionsOptions {
  enabled?: boolean;
  workspaceId?: string;
  limit?: number;
}

interface ExternalAgentSessionsPage {
  sessions: ExternalAgentSessionSummary[];
  next_cursor: string | null;
  has_more: boolean;
}

export function useExternalAgentSessions(
  agentId: string | undefined,
  options: boolean | ExternalAgentSessionsOptions = true,
) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const opts: ExternalAgentSessionsOptions =
    typeof options === 'boolean' ? { enabled: options } : options;
  const enabled = opts.enabled ?? true;
  const workspaceId = opts.workspaceId?.trim() || '';
  const limit = opts.limit ?? 20;

  return useInfiniteQuery({
    queryKey: externalAgentQueryKeys.sessions(scope, agentId ?? '', workspaceId, limit),
    enabled: enabled && Boolean(settings.endpoint && agentId),
    staleTime: 10_000,
    initialPageParam: '',
    queryFn: async ({ pageParam, signal }): Promise<ExternalAgentSessionsPage> => {
      const params = new URLSearchParams({ limit: String(limit) });
      if (workspaceId) params.set('workspace_id', workspaceId);
      if (pageParam) params.set('cursor', pageParam);
      const payload = await externalAgentRequest<{
        sessions?: Array<{
          id?: string;
          title?: string;
          workspace_id?: string;
          metadata?: Record<string, unknown>;
        }>;
        next_cursor?: string | null;
        has_more?: boolean;
      }>(
        settings.endpoint,
        settings.token,
        `/v1/external-agents/${encodeURIComponent(agentId ?? '')}/sessions?${params.toString()}`,
        { signal },
      );
      const matched: ExternalAgentSessionSummary[] = [];
      for (const row of payload.sessions ?? []) {
        const meta = sessionExternalAgentMeta(row.metadata);
        if (!meta || meta.id !== agentId || !row.id) continue;
        matched.push({
          id: row.id,
          title: (row.title && row.title.trim()) || row.id,
          workspace_id: row.workspace_id || 'ws_default',
          branch: meta.branch,
          metadata: row.metadata,
        });
      }
      return {
        sessions: matched,
        next_cursor: payload.next_cursor ?? null,
        has_more: Boolean(payload.has_more && payload.next_cursor),
      };
    },
    getNextPageParam: (lastPage) => (lastPage.has_more ? lastPage.next_cursor ?? undefined : undefined),
    select: (infiniteData): ExternalAgentSessionSummary[] => {
      const seen = new Set<string>();
      const flattened: ExternalAgentSessionSummary[] = [];
      for (const page of infiniteData.pages) {
        for (const row of page.sessions) {
          if (seen.has(row.id)) continue;
          seen.add(row.id);
          flattened.push(row);
        }
      }
      return flattened;
    },
  });
}

interface ParsedSettingsTimestamp {
  /** UTC epoch milliseconds rounded down to whole seconds. */
  epochSecMs: number;
  /** Fractional second digits after `.` with trailing zeros stripped (arbitrary precision). */
  frac: string;
}

interface SettingsTargetOrdering {
  seq: number;
  lastEventSeq: number;
  /**
   * Server `updated_at` timestamp from the latest confirmed
   * `external_agent.settings_updated` snapshot, or `null` when the latest
   * authoritative invalidation had no confirmed timestamped snapshot.
   */
  lastEventSnapshotTimestamp: ParsedSettingsTimestamp | null;
  lastMutationSeq: number;
  lastReadStartSeq: number;
  /**
   * Set when an authoritative GET or POST returns `422 session_not_external`
   * and cleared once a live event, successful GET, or successful POST confirms
   * an active binding again.
   */
  nonExternalConfirmed: boolean;
}

const settingsOrderingByClient = new WeakMap<QueryClient, Map<string, SettingsTargetOrdering>>();

function getSettingsTargetOrdering(
  queryClient: QueryClient,
  scope: string,
  sessionId: string,
): SettingsTargetOrdering {
  let byTarget = settingsOrderingByClient.get(queryClient);
  if (!byTarget) {
    byTarget = new Map<string, SettingsTargetOrdering>();
    settingsOrderingByClient.set(queryClient, byTarget);
  }
  const key = `${scope}\0${sessionId}`;
  let state = byTarget.get(key);
  if (!state) {
    state = {
      seq: 0,
      lastEventSeq: 0,
      lastEventSnapshotTimestamp: null,
      lastMutationSeq: 0,
      lastReadStartSeq: 0,
      nonExternalConfirmed: false,
    };
    byTarget.set(key, state);
  }
  return state;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function optionalNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined;
}

function parseExternalAgentSettingOption(raw: unknown): ExternalAgentSettingOption | null {
  if (!isPlainRecord(raw)) return null;
  if (typeof raw.value !== 'string' || typeof raw.name !== 'string') return null;
  if (raw.description !== undefined && raw.description !== null && typeof raw.description !== 'string') {
    return null;
  }
  return {
    value: raw.value,
    name: raw.name,
    ...(typeof raw.description === 'string' ? { description: raw.description } : {}),
  };
}

function parseExternalAgentSettingGroup(raw: unknown): ExternalAgentSettingGroup | null {
  if (!isPlainRecord(raw)) return null;
  if (typeof raw.group !== 'string' || typeof raw.name !== 'string' || !Array.isArray(raw.options)) {
    return null;
  }
  const options: ExternalAgentSettingOption[] = [];
  for (const item of raw.options) {
    const parsed = parseExternalAgentSettingOption(item);
    if (!parsed) return null;
    options.push(parsed);
  }
  return { group: raw.group, name: raw.name, options };
}

function parseExternalAgentSettingOptionList(raw: unknown): ExternalAgentSettingOption[] | null {
  if (!Array.isArray(raw)) return null;
  const options: ExternalAgentSettingOption[] = [];
  for (const item of raw) {
    const parsed = parseExternalAgentSettingOption(item);
    if (!parsed) return null;
    options.push(parsed);
  }
  return options;
}

function parseExternalAgentSettingGroupList(raw: unknown): ExternalAgentSettingGroup[] | null {
  if (!Array.isArray(raw)) return null;
  const groups: ExternalAgentSettingGroup[] = [];
  for (const item of raw) {
    const parsed = parseExternalAgentSettingGroup(item);
    if (!parsed) return null;
    groups.push(parsed);
  }
  return groups;
}

function parseExternalAgentSetting(raw: unknown): ExternalAgentSetting | null {
  if (!isPlainRecord(raw)) return null;
  const id = optionalNonEmptyString(raw.id);
  const name = optionalNonEmptyString(raw.name);
  if (!id || !name) return null;
  if (raw.type !== 'select' && raw.type !== 'boolean') return null;

  const currentValue = 'current_value' in raw ? raw.current_value : raw.currentValue;
  if (raw.type === 'boolean' && typeof currentValue !== 'boolean') return null;
  if (raw.type === 'select' && typeof currentValue !== 'string') return null;
  if (raw.description !== undefined && raw.description !== null && typeof raw.description !== 'string') {
    return null;
  }
  if (raw.category !== undefined && raw.category !== null && typeof raw.category !== 'string') {
    return null;
  }
  if (raw.grouped !== undefined && typeof raw.grouped !== 'boolean') {
    return null;
  }

  let groups: ExternalAgentSettingGroup[] | undefined;
  if (raw.groups !== undefined && raw.groups !== null) {
    const parsedGroups = parseExternalAgentSettingGroupList(raw.groups);
    if (!parsedGroups) return null;
    groups = parsedGroups;
  }

  let options: ExternalAgentSettingOption[] | undefined;
  if (raw.options !== undefined && raw.options !== null) {
    const isGrouped = raw.grouped === true || (groups !== undefined && groups.length > 0);
    if (isGrouped) {
      // Agent `ExternalAgentSetting.to_dict()` mirrors the group array into both `options` and `groups`.
      const optionsAsGroups = parseExternalAgentSettingGroupList(raw.options);
      if (optionsAsGroups) {
        if (!groups) {
          groups = optionsAsGroups;
        }
      } else if (raw.grouped !== true && groups !== undefined) {
        const parsedOptions = parseExternalAgentSettingOptionList(raw.options);
        if (!parsedOptions) return null;
        options = parsedOptions;
      } else {
        return null;
      }
    } else {
      const parsedOptions = parseExternalAgentSettingOptionList(raw.options);
      if (!parsedOptions) return null;
      options = parsedOptions;
    }
  }

  return {
    id,
    name,
    type: raw.type,
    current_value: currentValue as string | boolean,
    ...(typeof raw.description === 'string' ? { description: raw.description } : {}),
    ...(typeof raw.category === 'string' ? { category: raw.category } : {}),
    ...(options ? { options } : {}),
    ...(groups ? { groups } : {}),
  };
}

function parseExternalAgentSettingsSnapshot(raw: unknown): ExternalAgentSettingsState | null {
  if (!isPlainRecord(raw)) return null;
  const agentId = optionalNonEmptyString(raw.agent_id);
  const protocol = optionalNonEmptyString(raw.protocol);
  if (!agentId || !protocol) return null;
  if (!Array.isArray(raw.settings)) return null;

  const hasBooleanActive = typeof raw.active === 'boolean';
  const hasBooleanEditable = typeof raw.editable === 'boolean';
  if (!hasBooleanActive && !hasBooleanEditable) return null;
  if (raw.active !== undefined && !hasBooleanActive) return null;
  if (raw.editable !== undefined && !hasBooleanEditable) return null;
  const active = hasBooleanActive ? (raw.active as boolean) : (raw.editable as boolean);
  const editable = hasBooleanEditable ? (raw.editable as boolean) : active;

  if (raw.session_id !== undefined && raw.session_id !== null && typeof raw.session_id !== 'string') {
    return null;
  }
  if (raw.updated_at !== undefined && raw.updated_at !== null && typeof raw.updated_at !== 'string') {
    return null;
  }
  if (raw.agent_card !== undefined && raw.agent_card !== null && !isPlainRecord(raw.agent_card)) {
    return null;
  }
  if (
    raw.extension_uri !== undefined &&
    raw.extension_uri !== null &&
    typeof raw.extension_uri !== 'string'
  ) {
    return null;
  }
  if (
    raw.settings_extension !== undefined &&
    raw.settings_extension !== null &&
    typeof raw.settings_extension !== 'string'
  ) {
    return null;
  }

  const settings: ExternalAgentSetting[] = [];
  for (const item of raw.settings) {
    const parsed = parseExternalAgentSetting(item);
    if (!parsed) return null;
    settings.push(parsed);
  }

  return {
    agent_id: agentId,
    protocol,
    active,
    editable,
    settings,
    ...(raw.session_id !== undefined ? { session_id: raw.session_id as string | null } : {}),
    ...(raw.agent_card !== undefined
      ? { agent_card: raw.agent_card as ExternalAgentSettingsState['agent_card'] }
      : {}),
    ...(raw.extension_uri !== undefined
      ? { extension_uri: raw.extension_uri as string | null }
      : {}),
    ...(raw.settings_extension !== undefined
      ? { settings_extension: raw.settings_extension as string | null }
      : {}),
    ...(typeof raw.updated_at === 'string' && raw.updated_at.trim()
      ? { updated_at: raw.updated_at }
      : {}),
  };
}

function unwrapSettingsUpdatedFrame(
  frame: TransportFrame,
  expectedSessionId: string,
): { targeted: false } | { targeted: true; snapshot: ExternalAgentSettingsState | null; isReplay: boolean } {
  let rawPayload: unknown;
  let envelopeSessionId: string | undefined;
  const rawRecord = isPlainRecord(frame.data) ? frame.data : undefined;
  const isReplay = rawRecord?.replay === true;

  try {
    const envelope = decodeEventEnvelope(frame.data);
    rawPayload = envelope.payload;
    envelopeSessionId = optionalNonEmptyString(envelope.scope.session_id);
  } catch {
    rawPayload = rawRecord && 'payload' in rawRecord ? rawRecord.payload : frame.data;
    const rawScope = isPlainRecord(rawRecord?.scope) ? rawRecord.scope : undefined;
    envelopeSessionId =
      optionalNonEmptyString(rawScope?.session_id) ?? optionalNonEmptyString(rawRecord?.session_id);
  }

  if (envelopeSessionId && expectedSessionId && envelopeSessionId !== expectedSessionId) {
    return { targeted: false };
  }

  const payloadRecord = isPlainRecord(rawPayload) ? rawPayload : undefined;
  const payloadSessionId = optionalNonEmptyString(payloadRecord?.session_id);
  if (payloadSessionId && expectedSessionId && payloadSessionId !== expectedSessionId) {
    return { targeted: false };
  }

  return {
    targeted: true,
    snapshot: parseExternalAgentSettingsSnapshot(rawPayload),
    isReplay,
  };
}

const ISO_DATETIME_WITH_SECONDS_RE =
  /^(\d{4}-\d{2}-\d{2})[Tt ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?(?:([Zz])|([+-]\d{2}):?(\d{2}))?$/u;

function parseSettingsTimestamp(value: string | undefined): ParsedSettingsTimestamp | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const isoMatch = ISO_DATETIME_WITH_SECONDS_RE.exec(trimmed);
  if (isoMatch) {
    const normalizedTz = isoMatch[4]
      ? 'Z'
      : isoMatch[5] !== undefined && isoMatch[6] !== undefined
        ? `${isoMatch[5]}:${isoMatch[6]}`
        : '';
    const baseMs = Date.parse(`${isoMatch[1]}T${isoMatch[2]}${normalizedTz}`);
    if (!Number.isFinite(baseMs)) return null;
    return {
      epochSecMs: baseMs,
      frac: (isoMatch[3] ?? '').replace(/0+$/u, ''),
    };
  }

  const parsedMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedMs)) return null;
  const epochSecMs = Math.floor(parsedMs / 1000) * 1000;
  const subSecMs = parsedMs - epochSecMs;
  return {
    epochSecMs,
    frac: subSecMs === 0 ? '' : String(subSecMs).padStart(3, '0').replace(/0+$/u, ''),
  };
}

function compareSettingsTimestamps(
  a: ParsedSettingsTimestamp,
  b: ParsedSettingsTimestamp,
): -1 | 0 | 1 {
  if (a.epochSecMs !== b.epochSecMs) {
    return a.epochSecMs < b.epochSecMs ? -1 : 1;
  }
  if (a.frac === b.frac) return 0;
  return a.frac < b.frac ? -1 : 1;
}

/**
 * Compares two ISO-8601 timestamps with sub-millisecond precision and timezone
 * normalization, returning `null` when either timestamp cannot be parsed.
 */
export function compareIsoTimestamps(
  a: string | undefined,
  b: string | undefined,
): -1 | 0 | 1 | null {
  const parsedA = parseSettingsTimestamp(a);
  const parsedB = parseSettingsTimestamp(b);
  if (parsedA === null || parsedB === null) return null;
  return compareSettingsTimestamps(parsedA, parsedB);
}

function isOlderSettingsSnapshot(
  candidate: ExternalAgentSettingsState,
  current: ExternalAgentSettingsState | null | undefined,
): boolean {
  const candidateTs = parseSettingsTimestamp(candidate.updated_at);
  const currentTs = parseSettingsTimestamp(current?.updated_at);
  return candidateTs !== null && currentTs !== null && compareSettingsTimestamps(candidateTs, currentTs) < 0;
}

function isNewerSettingsSnapshot(
  candidate: ExternalAgentSettingsState,
  current: ExternalAgentSettingsState | null | undefined,
): boolean {
  const candidateTs = parseSettingsTimestamp(candidate.updated_at);
  const currentTs = parseSettingsTimestamp(current?.updated_at);
  return candidateTs !== null && currentTs !== null && compareSettingsTimestamps(candidateTs, currentTs) > 0;
}

function refreshAuthoritativeSessionSettings(
  queryClient: QueryClient,
  scope: string,
  sessionId: string,
): void {
  const settingsKey = externalAgentQueryKeys.settings(scope, sessionId);
  void queryClient.invalidateQueries({
    queryKey: settingsKey,
    exact: true,
    refetchType: 'none',
  });
  void queryClient.refetchQueries(
    { queryKey: settingsKey, exact: true, type: 'active' },
    { cancelRefetch: true },
  );
  void queryClient.invalidateQueries({
    queryKey: externalAgentQueryKeys.agentSettingsPrefix(scope),
  });
}

/**
 * Apply and reconcile an `external_agent.settings_updated` stream event so
 * confirmed snapshots take effect immediately (even if a follow-up GET fails)
 * while stale frames and older in-flight mutations cannot roll back newer state.
 */
export function handleExternalAgentSettingsUpdatedEvent(
  queryClient: QueryClient,
  scope: string,
  sessionId: string,
  frame?: TransportFrame,
): void {
  const settingsKey = externalAgentQueryKeys.settings(scope, sessionId);

  if (frame) {
    const unwrapped = unwrapSettingsUpdatedFrame(frame, sessionId);
    if (!unwrapped.targeted) return;

    if (sessionId && unwrapped.snapshot) {
      const ordering = getSettingsTargetOrdering(queryClient, scope, sessionId);
      const current = queryClient.getQueryData<ExternalAgentSettingsState | null>(settingsKey);
      if (unwrapped.isReplay && (current === null || ordering.nonExternalConfirmed)) {
        refreshAuthoritativeSessionSettings(queryClient, scope, sessionId);
        return;
      }
      if (isOlderSettingsSnapshot(unwrapped.snapshot, current)) {
        return;
      }

      const snapshotTimestamp = parseSettingsTimestamp(unwrapped.snapshot.updated_at);
      if (!(unwrapped.isReplay && current && snapshotTimestamp === null)) {
        ordering.lastEventSeq = ++ordering.seq;
        ordering.lastEventSnapshotTimestamp = snapshotTimestamp;
        ordering.nonExternalConfirmed = false;
        void queryClient.cancelQueries({ queryKey: settingsKey, exact: true });
        queryClient.setQueryData(settingsKey, unwrapped.snapshot);
        refreshAuthoritativeSessionSettings(queryClient, scope, sessionId);
        return;
      }
    }
  }

  if (sessionId) {
    const ordering = getSettingsTargetOrdering(queryClient, scope, sessionId);
    ordering.lastEventSeq = ++ordering.seq;
    ordering.lastEventSnapshotTimestamp = null;
  }
  refreshAuthoritativeSessionSettings(queryClient, scope, sessionId);
}

export function useSessionExternalAgentSettings(sessionId: string | undefined, enabled = true) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: externalAgentQueryKeys.settings(scope, sessionId ?? ''),
    enabled: enabled && Boolean(settings.endpoint && sessionId),
    staleTime: 5_000,
    queryFn: async ({ signal }): Promise<ExternalAgentSettingsState | null> => {
      let readStartSeq: number | undefined;
      if (sessionId) {
        const ordering = getSettingsTargetOrdering(queryClient, scope, sessionId);
        readStartSeq = ++ordering.seq;
        ordering.lastReadStartSeq = readStartSeq;
      }
      let fetched: ExternalAgentSettingsState;
      try {
        fetched = await externalAgentRequest<ExternalAgentSettingsState>(
          settings.endpoint,
          settings.token,
          `/v1/sessions/${encodeURIComponent(sessionId ?? '')}/external-agent/settings`,
          { signal },
        );
      } catch (error) {
        if (isExternalAgentNonExternalSessionError(error)) {
          if (sessionId) {
            const ordering = getSettingsTargetOrdering(queryClient, scope, sessionId);
            if (readStartSeq !== undefined && ordering.lastEventSeq > readStartSeq) {
              return (
                queryClient.getQueryData<ExternalAgentSettingsState | null>(
                  externalAgentQueryKeys.settings(scope, sessionId),
                ) ?? null
              );
            }
            ordering.lastEventSeq = ++ordering.seq;
            ordering.lastEventSnapshotTimestamp = null;
            ordering.nonExternalConfirmed = true;
          }
          return null;
        }
        throw error;
      }
      if (sessionId) {
        const ordering = getSettingsTargetOrdering(queryClient, scope, sessionId);
        if (
          ordering.nonExternalConfirmed &&
          readStartSeq !== undefined &&
          ordering.lastEventSeq > readStartSeq
        ) {
          return (
            queryClient.getQueryData<ExternalAgentSettingsState | null>(
              externalAgentQueryKeys.settings(scope, sessionId),
            ) ?? null
          );
        }
        ordering.nonExternalConfirmed = false;
        const current = queryClient.getQueryData<ExternalAgentSettingsState | null>(
          externalAgentQueryKeys.settings(scope, sessionId),
        );
        if (current && isOlderSettingsSnapshot(fetched, current)) {
          return current;
        }
      }
      return fetched;
    },
  });
}

export function useAgentExternalSettings(agentId: string | undefined, enabled = true) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: externalAgentQueryKeys.agentSettings(scope, agentId ?? ''),
    enabled: enabled && Boolean(settings.endpoint && agentId),
    staleTime: 5_000,
    queryFn: ({ signal }) =>
      externalAgentRequest<ExternalAgentSettingsState>(
        settings.endpoint,
        settings.token,
        `/v1/external-agents/${encodeURIComponent(agentId ?? '')}/settings`,
        { signal },
      ),
  });
}

export function useSetExternalAgentSetting(sessionId: string | undefined) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryClient = useQueryClient();
  return useMutation({
    onMutate: () => {
      const ordering = sessionId
        ? getSettingsTargetOrdering(queryClient, scope, sessionId)
        : null;
      const mutationSeq = ordering ? ++ordering.seq : undefined;
      if (ordering && mutationSeq !== undefined) {
        ordering.lastMutationSeq = mutationSeq;
      }
      return {
        scope,
        sessionId,
        mutationSeq,
      };
    },
    mutationFn: async (input: { settingId: string; value: string | boolean }) => {
      if (!sessionId) throw new Error('No session selected');
      return externalAgentRequest<ExternalAgentSettingsState>(
        settings.endpoint,
        settings.token,
        `/v1/sessions/${encodeURIComponent(sessionId)}/external-agent/settings`,
        {
          method: 'POST',
          body: JSON.stringify({
            setting_id: input.settingId,
            value: input.value,
          }),
        },
      );
    },
    onSuccess: async (next, _variables, context) => {
      const targetScope = context?.scope ?? scope;
      const targetSessionId = context?.sessionId ?? sessionId;
      if (targetSessionId) {
        const queryKey = externalAgentQueryKeys.settings(targetScope, targetSessionId);
        const ordering = getSettingsTargetOrdering(queryClient, targetScope, targetSessionId);
        const isSuperseded = (): boolean => {
          const queryState = queryClient.getQueryState<ExternalAgentSettingsState | null>(queryKey);
          const nextTimestamp = parseSettingsTimestamp(next.updated_at);
          const supersededByEvent =
            context?.mutationSeq !== undefined &&
            ordering.lastEventSeq > context.mutationSeq &&
            !(
              nextTimestamp !== null &&
              ordering.lastEventSnapshotTimestamp !== null &&
              compareSettingsTimestamps(nextTimestamp, ordering.lastEventSnapshotTimestamp) > 0
            );
          const supersededByMutation =
            context?.mutationSeq !== undefined && ordering.lastMutationSeq > context.mutationSeq;
          return (
            supersededByEvent ||
            supersededByMutation ||
            isOlderSettingsSnapshot(next, queryState?.data)
          );
        };

        if (!isSuperseded()) {
          const initialState = queryClient.getQueryState<ExternalAgentSettingsState | null>(queryKey);
          const hadInFlightRead = initialState?.fetchStatus === 'fetching';
          const hadReadStartedDuringMutation =
            context?.mutationSeq !== undefined &&
            ordering.lastReadStartSeq > context.mutationSeq;

          if (hadInFlightRead) {
            await queryClient.cancelQueries({ queryKey, exact: true });
            if (isSuperseded()) return;
          }

          const currentData = queryClient.getQueryData<ExternalAgentSettingsState | null>(queryKey);
          ordering.nonExternalConfirmed = false;
          queryClient.setQueryData(queryKey, next);

          if (
            hadReadStartedDuringMutation &&
            (hadInFlightRead || !isNewerSettingsSnapshot(next, currentData))
          ) {
            void queryClient.invalidateQueries({ queryKey, exact: true });
          }
        }
      }
      if (next.agent_id) {
        void queryClient.invalidateQueries({
          queryKey: externalAgentQueryKeys.agentSettings(targetScope, next.agent_id),
        });
      }
    },
    onError: (error, _variables, context) => {
      const isSessionChanged = isExternalAgentSessionChangedError(error);
      const isNonExternal = isExternalAgentNonExternalSessionError(error);
      if (!isSessionChanged && !isNonExternal) return;
      const targetScope = context?.scope ?? scope;
      const targetSessionId = context?.sessionId ?? sessionId;
      if (!targetSessionId) return;
      const ordering = getSettingsTargetOrdering(queryClient, targetScope, targetSessionId);
      if (isNonExternal) {
        if (context?.mutationSeq !== undefined && ordering.lastEventSeq > context.mutationSeq) {
          return;
        }
        ordering.lastEventSeq = ++ordering.seq;
        ordering.lastEventSnapshotTimestamp = null;
        ordering.nonExternalConfirmed = true;
        const queryKey = externalAgentQueryKeys.settings(targetScope, targetSessionId);
        void queryClient.cancelQueries({ queryKey, exact: true });
        queryClient.setQueryData(queryKey, null);
        return;
      }
      ordering.lastEventSeq = ++ordering.seq;
      ordering.lastEventSnapshotTimestamp = null;
      refreshAuthoritativeSessionSettings(queryClient, targetScope, targetSessionId);
    },
  });
}

export function useCreateExternalAgentSession() {
  const { settings } = useConnectionSettings();
  const { captureOrigin, canInvalidateEndpointCache } = useConnectionActionOrigin();
  const queryClient = useQueryClient();
  return useMutation({
    onMutate: () => ({ origin: captureOrigin() }),
    mutationFn: (input: CreateExternalAgentSessionInput) =>
      externalAgentRequest<CreateExternalAgentSessionResponse>(
        settings.endpoint,
        settings.token,
        `/v1/external-agents/${encodeURIComponent(input.agentId)}/sessions`,
        {
          method: 'POST',
          body: JSON.stringify({
            workspace_id: input.workspaceId,
            title: input.title,
            repo_path: input.repoPath,
            base_branch: input.baseBranch,
            provider_id: input.providerId,
            model_id: input.modelId,
          }),
        },
      ),
    onSuccess: (created, _variables, context) => {
      const origin = context?.origin;
      const targetScope = origin?.scope ?? connectionScope(settings);
      void queryClient.invalidateQueries({
        queryKey: externalAgentQueryKeys.sessionsPrefix(targetScope),
      });
      if (canInvalidateEndpointCache(origin)) {
        const targetEndpoint = origin?.endpoint ?? settings.endpoint;
        void queryClient.invalidateQueries({
          queryKey: queryKeys.key('workspaces', targetEndpoint),
        });
        void queryClient.invalidateQueries({
          queryKey: queryKeys.key('sessions', targetEndpoint, 'all'),
        });
        if (created.session.workspace_id) {
          void queryClient.invalidateQueries({
            queryKey: queryKeys.key('sessions', targetEndpoint, created.session.workspace_id),
          });
        }
      }
    },
  });
}

export function useSessionExternalAgentDiff(sessionId: string | undefined, enabled = true) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: externalAgentQueryKeys.diff(scope, sessionId ?? ''),
    enabled: enabled && Boolean(settings.endpoint && sessionId),
    staleTime: 4_000,
    queryFn: ({ signal }) =>
      externalAgentRequest<ExternalAgentDiff>(
        settings.endpoint,
        settings.token,
        `/v1/sessions/${encodeURIComponent(sessionId ?? '')}/external-agent/diff`,
        { signal },
      ),
  });
}

export function useLandExternalAgentBranch(sessionId: string | undefined) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryClient = useQueryClient();
  return useMutation({
    onMutate: () => ({ scope, sessionId }),
    mutationFn: async (input: {
      strategy: ExternalAgentLandStrategy;
      message?: string;
      targetBranch?: string;
    }) => {
      if (!sessionId) throw new Error('No session selected');
      return externalAgentRequest<ExternalAgentLandResult>(
        settings.endpoint,
        settings.token,
        `/v1/sessions/${encodeURIComponent(sessionId)}/external-agent/land`,
        {
          method: 'POST',
          body: JSON.stringify({
            strategy: input.strategy,
            message: input.message,
            target_branch: input.targetBranch,
          }),
        },
      );
    },
    onSuccess: (_result, _variables, context) => {
      const targetScope = context?.scope ?? scope;
      const targetSessionId = context?.sessionId ?? sessionId;
      if (!targetSessionId) return;
      void queryClient.invalidateQueries({
        queryKey: externalAgentQueryKeys.diff(targetScope, targetSessionId),
      });
    },
  });
}
