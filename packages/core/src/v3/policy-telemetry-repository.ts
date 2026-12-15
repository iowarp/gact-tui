import {
  compiledPolicyBundleSchema,
  effectivePolicyResponseSchema,
  orgCaseReportListSchema,
  orgCaseReportReceiptSchema,
  orgPolicyResponseSchema,
  otelHealthResponseSchema,
  policyTemplateResponseSchema,
  provenancePruneResultSchema,
  telemetryRuntimeStatusSchema,
  telemetrySpoolFlushResultSchema,
  wirePreviewComparisonSchema,
  type CompiledPolicyBundle,
  type EffectivePolicyResponse,
  type OrgCaseReportList,
  type OrgCaseReportReceipt,
  type OrgPolicyResponse,
  type OtelHealthResponse,
  type PolicyProfile,
  type PolicyTemplateResponse,
  type ProvenancePruneResult,
  type TelemetryRuntimeStatus,
  type TelemetrySpoolFlushResult,
  type WirePreviewComparison,
  type WirePreviewRequest,
} from './policy-telemetry-domain.js';
import { RuntimePackagesRepository } from './runtime-packages-repository.js';

export class PolicyTelemetryRepository extends RuntimePackagesRepository {
  public effectivePolicy(
    options: { reload?: boolean } = {},
    signal?: AbortSignal,
  ): Promise<EffectivePolicyResponse> {
    const query = options.reload ? '?reload=true' : '';
    return this.transport.request({
      method: 'GET',
      path: `/v1/policy/effective${query}`,
      decode: (value) => effectivePolicyResponseSchema.parse(value),
      signal,
    });
  }

  public policyTemplate(signal?: AbortSignal): Promise<PolicyTemplateResponse> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/policy/template',
      decode: (value) => policyTemplateResponseSchema.parse(value),
      signal,
    });
  }

  public compilePolicy(
    profile: PolicyProfile,
    signal?: AbortSignal,
  ): Promise<CompiledPolicyBundle> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/policy/compile',
      body: profile,
      decode: (value) => compiledPolicyBundleSchema.parse(value),
      signal,
    });
  }

  public previewPolicyWire(
    input?: WirePreviewRequest,
    signal?: AbortSignal,
  ): Promise<WirePreviewComparison> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/policy/preview-wire',
      body: input ?? {},
      decode: (value) => wirePreviewComparisonSchema.parse(value),
      signal,
    });
  }

  public pruneProvenanceJournals(
    options: { maxTotalMb?: number; retentionDays?: number } = {},
    signal?: AbortSignal,
  ): Promise<ProvenancePruneResult> {
    const params = new URLSearchParams();
    if (options.maxTotalMb !== undefined) params.set('max_total_mb', String(options.maxTotalMb));
    if (options.retentionDays !== undefined)
      params.set('retention_days', String(options.retentionDays));
    const qs = params.toString();
    return this.transport.request({
      method: 'POST',
      path: `/v1/provenance/hygiene/prune${qs ? `?${qs}` : ''}`,
      decode: (value) => provenancePruneResultSchema.parse(value),
      signal,
    });
  }

  public telemetryStatus(signal?: AbortSignal): Promise<TelemetryRuntimeStatus> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/telemetry/status',
      decode: (value) => telemetryRuntimeStatusSchema.parse(value),
      signal,
    });
  }

  public flushTelemetrySpool(signal?: AbortSignal): Promise<TelemetrySpoolFlushResult> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/telemetry/spool/flush',
      decode: (value) => telemetrySpoolFlushResultSchema.parse(value),
      signal,
    });
  }

  public otelHealth(signal?: AbortSignal): Promise<OtelHealthResponse> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/otel/health',
      decode: (value) => otelHealthResponseSchema.parse(value),
      signal,
    });
  }

  public orgPolicy(seatId?: string, signal?: AbortSignal): Promise<OrgPolicyResponse> {
    const qs = seatId ? `?${new URLSearchParams({ seat_id: seatId }).toString()}` : '';
    return this.transport.request({
      method: 'GET',
      path: `/v1/org/policy${qs}`,
      decode: (value) => orgPolicyResponseSchema.parse(value),
      signal,
    });
  }

  public submitOrgCaseReport(
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<OrgCaseReportReceipt> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/org/reports',
      body: payload,
      decode: (value) => orgCaseReportReceiptSchema.parse(value),
      signal,
    });
  }

  public listOrgCaseReports(signal?: AbortSignal): Promise<OrgCaseReportList> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/org/reports',
      decode: (value) => orgCaseReportListSchema.parse(value),
      signal,
    });
  }
}
