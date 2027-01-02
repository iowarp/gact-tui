import { z } from 'zod';
import type {
  HookInspection,
  PermissionPolicies,
  PermissionPolicy,
  RuntimeMetrics,
} from './domain.js';
import type { ServiceHealth } from './service-health-domain.js';
import type { SandboxSetupResult, SandboxStatus } from './sandbox-domain.js';
import type { MemoryEvent, MemoryStatistics } from './memory-domain.js';
import { AttentionRepository } from './attention-repository.js';

/**
 * Memory events read per request when a caller does not name a budget.
 * Unit: events. Enough to fill the retained-context panel in one round trip;
 * the endpoint clamps anything larger to its own ceiling.
 */
const MEMORY_EVENT_PAGE_SIZE = 50;

/**
 * `setupSandbox()`'s request timeout. A Windows UAC elevation prompt can sit
 * unanswered for minutes — the default transport timeout would abort (and
 * the desktop bridge would surface a spurious error) while the prompt is
 * still up and the setup is, in fact, proceeding. Generous like
 * {@link DOCUMENT_RENDITION_TIMEOUT_MS} for the same reason: a slow-but-real
 * human-paced wait, not a hung request.
 */
const SANDBOX_SETUP_TIMEOUT_MS = 600_000;

const recordSchema = z.record(z.string(), z.unknown());
const policySchema = z
  .object({
    scope: z.string(),
    scope_id: z.string().optional(),
    action: z.string(),
    priority: z.number().int().optional(),
    kind: z
      .enum([
        'tool',
        'domain',
        'fs_root',
        'fs_read',
        'plan_acl',
        'hook',
        'browser_host',
        'browser_certificate',
      ])
      .optional(),
    tool_name_pattern: z.string().optional(),
    path_pattern: z.string().optional(),
    host_pattern: z.string().optional(),
    fingerprint: z.string().optional(),
    modes: z.array(z.string()).optional(),
    on: z.array(z.string()).optional(),
    metadata: z.record(z.string(), z.unknown()).optional().catch(undefined),
  })
  .passthrough()
  .transform((policy) => ({ ...policy, metadata: policy.metadata ?? {} }));
/** A rule a newer version stored: any of its words may be one this app does not know. */
const notAppliedPolicySchema = z
  .object({
    id: z.string(),
    scope: z.string().catch(''),
    scope_id: z.string().optional().catch(undefined),
    action: z.string().catch(''),
    kind: z.string().optional().catch(undefined),
    unknown: z.array(z.string()).default([]),
  })
  .passthrough();
const policyListSchema = z
  .object({
    policies: z.array(policySchema),
    not_applied: z.array(notAppliedPolicySchema).default([]),
  })
  .transform(
    (list): PermissionPolicies => ({
      policies: list.policies as PermissionPolicy[],
      notApplied: list.not_applied,
    }),
  );
const hookInspectionSchema = z.object({
  backend: z.string().default('unknown'),
  enabled: z.boolean().default(false),
  hooks: z.array(recordSchema).default([]),
  recent_invocations: z.array(recordSchema).default([]),
});
const memoryStatisticsSchema = z.object({
  cache: z.object({
    hits: z.number().int().nonnegative(),
    misses: z.number().int().nonnegative(),
    hit_rate: z.number().nonnegative(),
    capacity: z.number().int().nonnegative(),
  }),
  session: z
    .object({
      session_id: z.string(),
      messages_retained: z.number().int().nonnegative().default(0),
      tokens_retained: z.number().int().nonnegative().default(0),
      tokens_budget: z.number().int().nonnegative().nullish(),
      profiles_attached: z.number().int().nonnegative().default(0),
      context_files_attached: z.number().int().nonnegative().default(0),
      context_files_by_mode: z.record(z.string(), z.number().int().nonnegative()).default({}),
      compact_summaries: z.number().int().nonnegative().default(0),
      token_pressure: z.number().nonnegative().default(0),
      threshold_state: z.enum(['empty', 'normal', 'warning', 'critical']).default('empty'),
      compaction_recommended: z.boolean().default(false),
    })
    .nullish()
    .transform((value) =>
      value
        ? {
            ...value,
            tokens_budget: value.tokens_budget ?? undefined,
          }
        : undefined,
    ),
  global: z.object({
    conversations_total: z.number().int().nonnegative(),
    invocations_total: z.number().int().nonnegative(),
  }),
  metadata: recordSchema.default({}),
});
const memoryEventSchema = z.object({
  id: z.string(),
  version: z.number().int().positive().default(1),
  type: z.literal('compact_summary'),
  session_id: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
  summary_message_id: z.string(),
  archived_count: z.number().int().nonnegative().default(0),
  summary_chars: z.number().int().nonnegative().default(0),
  transcript_chars: z.number().int().nonnegative().default(0),
  focus: z.string().default(''),
  arc_status: z.string().default('unknown'),
  metadata: recordSchema.default({}),
});
const optionalText = z
  .string()
  .nullish()
  .transform((value) => (value ? value : undefined));
const optionalFlag = z
  .boolean()
  .nullish()
  .transform((value) => value ?? undefined);
/** The `sandbox` row's acknowledgement verdict; null on every other `/v1/health` row. */
const sandboxVerdictFields = {
  reason: optionalText,
  active: optionalFlag,
  acknowledgement_required: optionalFlag,
  warning: optionalText,
  warning_key: optionalText,
  weaker: z
    .array(
      z.object({
        reason: z.string(),
        part: z.string(),
        check: z.string().default(''),
        detail: z.string().default(''),
        before: z.string().default(''),
        warns: z.boolean(),
        text: z.string().default(''),
      }),
    )
    .nullish()
    .transform((value) => value ?? undefined),
};
/** Stable message keys a client translates instead of matching the English sentences. */
const healthMessageKeyFields = {
  summary_key: optionalText,
  next_action_key: optionalText,
  next_action_params: z
    .record(z.string(), z.string())
    .nullish()
    .catch(undefined)
    .transform((value) => value ?? undefined),
};
const serviceHealthSchema = z.object({
  healthy: z.boolean(),
  uptime_s: z.number().int().nonnegative(),
  overall_status: z.string(),
  integrations: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      detail: z
        .string()
        .nullish()
        .transform((value) => value ?? undefined),
      summary: z
        .string()
        .nullish()
        .transform((value) => value ?? undefined),
      config_source: z
        .string()
        .nullish()
        .transform((value) => value ?? undefined),
      next_action: z
        .string()
        .nullish()
        .transform((value) => value ?? undefined),
      ...healthMessageKeyFields,
      endpoint: z
        .string()
        .nullish()
        .transform((value) => value ?? undefined),
      required: z.boolean().default(true),
      ...sandboxVerdictFields,
      progress: z
        .record(z.string(), z.unknown())
        .nullish()
        .catch(undefined)
        .transform((value) => value ?? undefined),
    }),
  ),
  tool_hooks_installed: z
    .boolean()
    .nullish()
    .transform((value) => value ?? undefined),
  readiness: z
    .enum(['starting', 'ready', 'failed'])
    .nullish()
    .transform((value) => value ?? undefined),
  starting: z
    .array(z.string())
    .nullish()
    .transform((value) => value ?? undefined),
  failure: z
    .object({ reason: z.string(), message: z.string() })
    .nullish()
    .transform((value) => value ?? undefined),
});
const sandboxStatusSchema = z.object({
  name: z.string().default('sandbox'),
  status: z.string(),
  detail: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  summary: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  config_source: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  next_action: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  ...healthMessageKeyFields,
  endpoint: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  required: z.boolean().default(true),
  ...sandboxVerdictFields,
  resolved: optionalFlag,
  mechanism: optionalText,
  setup_in_progress: z.boolean().default(false),
  setup_progress: z
    .object({
      status: z.string(),
      detail: z.string(),
      started_at: z.string(),
      elapsed_seconds: z.number().nonnegative(),
    })
    .nullish()
    .transform((value) => value ?? undefined),
  codex_source: z
    .enum(['bundled', 'path'])
    .nullish()
    .transform((value) => value ?? undefined),
});
const sandboxSetupResultSchema = z.object({
  status: z.string(),
  reason: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  elevated: z
    .boolean()
    .nullish()
    .transform((value) => value ?? undefined),
  row: sandboxStatusSchema.nullish().transform((value) => value ?? undefined),
});
const runtimeMetricsSchema = z.object({
  uptime_s: z.number().int().nonnegative(),
  sessions: z.object({
    total: z.number().int().nonnegative(),
    active: z.number().int().nonnegative(),
    by_status: z.record(z.string(), z.number().int().nonnegative()).default({}),
  }),
  messages: z.object({
    total: z.number().int().nonnegative(),
    by_role: z.record(z.string(), z.number().int().nonnegative()).default({}),
  }),
  tokens: z.object({
    input_total: z.number().int().nonnegative(),
    output_total: z.number().int().nonnegative(),
    cache_read_total: z.number().int().nonnegative().default(0),
    cache_write_total: z.number().int().nonnegative().default(0),
  }),
  cost: z.object({
    total_usd: z.number().nonnegative(),
    by_provider: z.record(z.string(), z.number().nonnegative()).default({}),
  }),
  latencies: z
    .record(
      z.string(),
      z.object({
        count: z.number().int().nonnegative(),
        p50_ms: z.number().nonnegative(),
        p95_ms: z.number().nonnegative(),
        max_ms: z.number().nonnegative(),
      }),
    )
    .default({}),
});

/** Administrative catalogs and diagnostics owned by the connected service. */
export class AdministrationRepository extends AttentionRepository {
  /** The access rules: those in force, and those stored that the service does not apply. */
  public policies(signal?: AbortSignal): Promise<PermissionPolicies> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/policies',
      decode: (input) => policyListSchema.parse(input),
      signal,
    });
  }

  /** Replace the rules in force. Those that are not applied are never sent: the service keeps them. */
  public updatePolicies(
    policies: readonly PermissionPolicy[],
    signal?: AbortSignal,
  ): Promise<PermissionPolicies> {
    return this.transport.request({
      method: 'PUT',
      path: '/v1/policies',
      // The service keeps a rule's metadata (its source and reason), so it goes back unchanged.
      body: {
        policies: policies.map(({ metadata, ...policy }) =>
          Object.keys(metadata).length ? { ...policy, metadata } : policy,
        ),
      },
      decode: (input) => policyListSchema.parse(input),
      signal,
    });
  }

  /** Remove one rule by its id. */
  public removePolicy(id: string, signal?: AbortSignal): Promise<void> {
    return this.transport.request({
      method: 'DELETE',
      path: `/v1/policies/${encodeURIComponent(id)}`,
      decode: () => undefined,
      signal,
    });
  }

  /** The behaviors the service has; with a conversation, those of its plugins too. */
  public hooks(signal?: AbortSignal, sessionId?: string): Promise<HookInspection> {
    return this.transport.request({
      method: 'GET',
      path: sessionId ? `/v1/hooks?${new URLSearchParams({ session_id: sessionId })}` : '/v1/hooks',
      decode: (input) => hookInspectionSchema.parse(input),
      signal,
    });
  }

  public memoryStatistics(signal?: AbortSignal, sessionId?: string): Promise<MemoryStatistics> {
    const query = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : '';
    return this.transport.request({
      method: 'GET',
      path: `/v1/memory/stats${query}`,
      decode: (input) => memoryStatisticsSchema.parse(input),
      signal,
    });
  }

  public async memoryEvents(
    sessionId: string,
    limit = MEMORY_EVENT_PAGE_SIZE,
    signal?: AbortSignal,
  ): Promise<MemoryEvent[]> {
    const result = await this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/memory/events?limit=${Math.max(1, Math.min(200, Math.trunc(limit)))}`,
      decode: (input) => z.object({ events: z.array(memoryEventSchema) }).parse(input),
      signal,
    });
    return result.events as MemoryEvent[];
  }

  public serviceHealth(signal?: AbortSignal): Promise<ServiceHealth> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/health',
      acceptStatuses: [503],
      decode: (input) => serviceHealthSchema.parse(input),
      signal,
    });
  }

  /** The `sandbox` (protected execution) doctor row alone, with the desktop setup-panel fields `/v1/health` drops. */
  public sandboxStatus(signal?: AbortSignal): Promise<SandboxStatus> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/system/sandbox',
      decode: (input) => sandboxStatusSchema.parse(input) as SandboxStatus,
      signal,
    });
  }

  /**
   * Fire the "Set up protected execution" button. The connected service
   * returns this same typed shape whether the run started, was refused
   * because one was already in flight (409, `sandbox_setup_in_progress` —
   * the caller polls {@link sandboxStatus} until `setup_in_progress` clears),
   * or the host platform has nothing to provision (501,
   * `sandbox_setup_unsupported`) — so both are accepted statuses here rather
   * than thrown `TransportError`s, and the caller always gets a `row` to
   * show, never a bare failure.
   */
  public setupSandbox(signal?: AbortSignal): Promise<SandboxSetupResult> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/system/sandbox/setup',
      acceptStatuses: [409, 501],
      decode: (input) => sandboxSetupResultSchema.parse(input) as SandboxSetupResult,
      signal,
      timeoutMs: SANDBOX_SETUP_TIMEOUT_MS,
    });
  }

  public runtimeMetrics(signal?: AbortSignal): Promise<RuntimeMetrics> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/metrics',
      decode: (input) => runtimeMetricsSchema.parse(input),
      signal,
    });
  }
}
