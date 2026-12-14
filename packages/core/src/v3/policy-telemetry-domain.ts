import { z } from 'zod';
import type {
  PolicyEnvelope,
  PolicyProfile,
  TelemetryStorageStatus,
  WirePreviewComparison,
} from '../generated/clio-schemas/index.js';

export type {
  PolicyEnvelope,
  PolicyProfile,
  TelemetryStorageStatus,
  WirePreviewComparison,
};

export const configSourceSchema = z.enum([
  'managed',
  'workspace',
  'user',
  'environment',
  'managed_default',
  'default',
]);

export type ConfigSource = z.infer<typeof configSourceSchema>;

export const effectivePolicyKeyEntrySchema = z.object({
  value: z.unknown(),
  source: configSourceSchema,
  locked: z.boolean(),
  reason: z.string().nullable(),
});

export type EffectivePolicyKeyEntry = z.infer<typeof effectivePolicyKeyEntrySchema>;

export const effectivePolicyResponseSchema = z.object({
  managed: z.boolean(),
  source_path: z.string().nullable().default(null),
  envelope: z.custom<PolicyEnvelope>().nullable().default(null),
  locked: z.record(z.string(), z.unknown()).default({}),
  defaults: z.record(z.string(), z.unknown()).default({}),
  effective: z.record(z.string(), effectivePolicyKeyEntrySchema).default({}),
});

export type EffectivePolicyResponse = z.infer<typeof effectivePolicyResponseSchema>;

export const policyPresetsResponseSchema = z.object({
  presets: z.array(z.custom<PolicyProfile>()),
  count: z.number().int().nonnegative(),
});

export type PolicyPresetsResponse = z.infer<typeof policyPresetsResponseSchema>;

export const compiledPolicyBundleSchema = z.object({
  envelope: z.custom<PolicyEnvelope>(),
  artifacts: z.object({
    hub_json: z.string(),
    linux_yaml: z.string(),
    windows_reg: z.string(),
    macos_mobileconfig: z.string(),
  }),
  human_summary: z.array(z.string()).default([]),
});

export type CompiledPolicyBundle = z.infer<typeof compiledPolicyBundleSchema>;

export interface WirePreviewRequest {
  event_type?: string;
  session_id?: string;
  workspace_id?: string;
  turn_id?: string;
  status?: string;
  summary?: string;
  payload?: Record<string, unknown>;
  org_id_patterns?: string[];
}

export const wirePreviewComparisonSchema = z.custom<WirePreviewComparison>(
  (value) => typeof value === 'object' && value !== null && 'event_type' in value,
);

export const provenancePruneResultSchema = z
  .object({
    store: z.string(),
    skipped: z.boolean(),
    reason: z.string().optional(),
    deleted_files: z.number().int().nonnegative().default(0),
    reclaimed_bytes: z.number().nonnegative().default(0),
  })
  .passthrough();

export type ProvenancePruneResult = z.infer<typeof provenancePruneResultSchema>;

export const telemetryRuntimeStatusSchema = z
  .object({
    agentic_store: z.enum(['native', 'flowcept']).default('native'),
    artifacts_provider: z.enum(['native', 'cmf']).default('native'),
    native_active_bytes: z.number().nonnegative().default(0),
    native_rotated_bytes: z.number().nonnegative().default(0),
    native_rotated_segments: z.number().int().nonnegative().default(0),
    native_max_total_mb: z.number().nonnegative().default(1024),
    native_retention_days: z.number().int().nonnegative().default(30),
    flowcept_spool_bytes: z.number().nonnegative().default(0),
    flowcept_spool_segments: z.number().int().nonnegative().default(0),
    flowcept_spool_max_mb: z.number().nonnegative().default(256),
    flowcept_confirmation_status: z.string().default(''),
    otel_enabled: z.boolean().default(false),
    otel_spool_queued_bytes: z.number().nonnegative().default(0),
    otel_spool_failed_batches: z.number().int().nonnegative().default(0),
    otel_spool_max_mb: z.number().nonnegative().default(128),
    otel_spool_max_age_days: z.number().int().nonnegative().default(7),
    free_disk_mb: z.number().nonnegative().default(0),
    collector_url: z.string().default(''),
    collector_source: z
      .enum(['policy', 'environment', 'hub_enrollment', 'none'])
      .default('none'),
    otlp_protocol: z.string().default(''),
    signal_endpoints: z.record(z.string(), z.string()).default({}),
    signals: z.array(z.string()).default([]),
    identity_mode: z.string().default('anonymous'),
    org_unit: z.string().default(''),
    rollout_ring: z.string().default('general'),
    deployment_mode: z.string().default('personal'),
    exported_batches: z.number().int().nonnegative().default(0),
    spooled_batches: z.number().int().nonnegative().default(0),
    last_export_ok_at: z.string().nullable().default(null),
    last_export_error: z.string().nullable().default(null),
  })
  .passthrough();

export type TelemetryRuntimeStatus = z.infer<typeof telemetryRuntimeStatusSchema>;

export const telemetrySpoolFlushResultSchema = z
  .object({
    enabled: z.boolean(),
    exported: z.number().int().nonnegative().default(0),
    spooled: z.number().int().nonnegative().default(0),
    drained_from_spool: z.number().int().nonnegative().default(0),
    queued_bytes: z.number().nonnegative().default(0),
  })
  .passthrough();

export type TelemetrySpoolFlushResult = z.infer<typeof telemetrySpoolFlushResultSchema>;

export const otelHealthResponseSchema = z.object({
  status: z.string(),
  hub_enabled: z.boolean(),
  otlp_protocol: z.string().optional(),
  otlp_version: z.string().optional(),
});

export type OtelHealthResponse = z.infer<typeof otelHealthResponseSchema>;

export const orgPolicyResponseSchema = z.object({
  managed: z.boolean(),
  assigned_ring: z.string().default('general'),
  envelope: z.custom<PolicyEnvelope>().nullable().default(null),
});

export type OrgPolicyResponse = z.infer<typeof orgPolicyResponseSchema>;

export const orgCaseReportReceiptSchema = z.object({
  report_id: z.string(),
  received_at: z.string(),
  redaction_rule_counts: z.record(z.string(), z.number().int().nonnegative()).default({}),
});

export type OrgCaseReportReceipt = z.infer<typeof orgCaseReportReceiptSchema>;

export const orgCaseReportListSchema = z.object({
  reports: z.array(orgCaseReportReceiptSchema).default([]),
  count: z.number().int().nonnegative().default(0),
});

export type OrgCaseReportList = z.infer<typeof orgCaseReportListSchema>;

/** Derive a Hub base URL from an OTLP collector URL or enrollment URL. */
export function hubBaseUrlFromCollector(url: string): string {
  const trimmed = url.trim().replace(/\/+$/u, '');
  if (!trimmed) return '';
  return trimmed
    .replace(/\/v1\/otel\/v1\/(?:traces|metrics|logs)$/u, '')
    .replace(/\/v1\/otel$/u, '')
    .replace(/\/v1\/org\/policy$/u, '')
    .replace(/\/+$/u, '');
}
