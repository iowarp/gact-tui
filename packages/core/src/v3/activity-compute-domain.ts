import { z } from 'zod';
import { optionalCredentialLocationSchema } from './secret-storage-domain.js';

const optionalString = z.string().nullish().catch(null);
const optionalNumber = z.number().nullish().catch(null);

export const liveViewActivitySchema = z.object({
  app_instance_id: z.string(),
  data_ref: z.string(),
  session_id: z.string(),
  session_title: z.string().catch(''),
  workspace_id: z.string().catch(''),
  label: z.string(),
  tool_name: z.string().catch(''),
  source_namespace: optionalString,
  display_mode: z.string().catch('inline'),
  pinned: z.boolean().catch(false),
  has_service: z.boolean().catch(false),
  created_at: z.string(),
});

export type LiveViewActivity = z.infer<typeof liveViewActivitySchema>;

export const activeSessionActivitySchema = z.object({
  session_id: z.string(),
  session_title: z.string().catch(''),
  workspace_id: z.string().catch(''),
  state: z.string().catch('running'),
  started_at: z.string(),
  updated_at: z.string().catch(''),
  has_children: z.boolean().catch(false),
  child_count: z.number().int().nonnegative().catch(0),
});

export type ActiveSessionActivity = z.infer<typeof activeSessionActivitySchema>;

export const activitySnapshotSchema = z.object({
  live_views: z.array(liveViewActivitySchema).catch([]),
  active_sessions: z.array(activeSessionActivitySchema).catch([]),
});

export type ActivitySnapshot = z.infer<typeof activitySnapshotSchema>;

export const computeSiteSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  address: z.string().catch(''),
  protocol: z.string().catch('ssh'),
  scheduler: optionalString,
  account: optionalString,
  queue: optionalString,
  security: optionalString,
  spending: optionalString,
  local: z.boolean().catch(false),
  credential_location: optionalCredentialLocationSchema,
});

export type ComputeSiteSummary = z.infer<typeof computeSiteSummarySchema>;

export const computeSitesResponseSchema = z.object({
  installed: z.boolean().catch(false),
  trusted: z.boolean().catch(false),
  plugin: z.string().catch('clio-relay'),
  page: z.string().catch('compute'),
  server_ready: z.boolean().catch(false),
  sites: z.array(computeSiteSummarySchema).catch([]),
});

export type ComputeSitesResponse = z.infer<typeof computeSitesResponseSchema>;

export const computeJobResultItemSchema = z.object({
  path: optionalString,
  label: z.string(),
  size_bytes: optionalNumber,
  artifact_id: optionalString,
  pullable: z.boolean().catch(false),
});

export type ComputeJobResultItem = z.infer<typeof computeJobResultItemSchema>;

export const computeJobProgressSchema = z.object({
  completed: z.number(),
  total: z.number(),
  percent: z.number(),
});

export type ComputeJobProgress = z.infer<typeof computeJobProgressSchema>;

export const computeJobClockSchema = z.object({
  clock: z.string(),
  label: z.string(),
  host: optionalString,
});

export type ComputeJobClock = z.infer<typeof computeJobClockSchema>;

const computeJobClocksSchema = z
  .record(z.string(), z.unknown())
  .nullish()
  .catch(null)
  .transform((record) => {
    if (!record) return null;
    const out: Record<string, ComputeJobClock> = {};
    for (const [key, value] of Object.entries(record)) {
      const parsed = computeJobClockSchema.safeParse(value);
      if (parsed.success) out[key] = parsed.data;
    }
    return Object.keys(out).length ? out : null;
  });

export const computeJobSchema = z.object({
  operation_id: z.string(),
  job_id: optionalString,
  handle: optionalString,
  session_id: optionalString,
  session_title: z.string().catch(''),
  workspace_id: z.string().catch(''),
  site_id: z.string().catch(''),
  site_label: z.string().catch(''),
  scheduler: optionalString,
  partition: optionalString,
  account: optionalString,
  qos: optionalString,
  label: z.string(),
  kind: optionalString,
  phase: z.string().catch('unknown'),
  outcome: optionalString,
  exit_code: z.number().int().nullish().catch(null),
  native_state: optionalString,
  jarvis_state: optionalString,
  state: z.string().catch('unknown'),
  state_source: optionalString,
  last_seen_state: optionalString,
  last_seen_at: optionalString,
  state_label: optionalString,
  step: optionalString,
  progress: computeJobProgressSchema.nullish().catch(null),
  submitted_at: optionalString,
  started_at: optionalString,
  ended_at: optionalString,
  clocks: computeJobClocksSchema,
  log: optionalString,
  current: z.boolean().nullish().catch(null),
  updated_at: optionalString,
  time_used_s: optionalNumber,
  time_limit_s: optionalNumber,
  charged_units: optionalNumber,
  charged_unit_label: optionalString,
  results: z.array(computeJobResultItemSchema).catch([]),
  snapshot: z.record(z.string(), z.unknown()).nullish().catch(null),
});

export type ComputeJob = z.infer<typeof computeJobSchema>;

export const computeSiteErrorSchema = z.object({
  site_id: z.string().catch(''),
  site_label: z.string().catch(''),
  error: z.string().catch(''),
});

export type ComputeSiteError = z.infer<typeof computeSiteErrorSchema>;

export const computeJobsResponseSchema = z.object({
  site: optionalString,
  live: z.boolean().catch(false),
  live_error: optionalString,
  site_errors: z.array(computeSiteErrorSchema).catch([]),
  jobs: z.array(computeJobSchema).catch([]),
});

export type ComputeJobsResponse = z.infer<typeof computeJobsResponseSchema>;

export const computeJobCancelResponseSchema = z.object({
  cancelled: z.boolean().catch(false),
  handle: optionalString,
  detail: optionalString,
});

export type ComputeJobCancelResponse = z.infer<typeof computeJobCancelResponseSchema>;

export const computeJobPullResponseSchema = z.object({
  operation_id: z.string(),
  path: optionalString,
  content: optionalString,
  structured: z.record(z.string(), z.unknown()).nullish().catch(null),
});

export type ComputeJobPullResponse = z.infer<typeof computeJobPullResponseSchema>;
