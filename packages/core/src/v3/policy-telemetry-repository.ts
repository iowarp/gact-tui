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
import {
  approveAuthGrantResponseSchema,
  authGrantsResponseSchema,
  planAuthGrantResponseSchema,
  revokeAuthGrantResponseSchema,
  type ApproveAuthGrantRequest,
  type ApproveAuthGrantResponse,
  type AuthGrantsResponse,
  type ListAuthGrantsOptions,
  type PlanAuthGrantRequest,
  type PlanAuthGrantResponse,
  type RevokeAuthGrantRequest,
  type RevokeAuthGrantResponse,
} from './auth-grants-domain.js';
import {
  secretMigrationResultSchema,
  secretStorePostureSchema,
  type SecretMigrationResult,
  type SecretStorePosture,
} from './secret-storage-domain.js';
import type { TransportFrame } from './transport.js';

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

  public authPosture(signal?: AbortSignal): Promise<SecretStorePosture> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/auth/posture',
      decode: (value) => secretStorePostureSchema.parse(value),
      signal,
    });
  }

  public unlockAuthVault(passphrase: string, signal?: AbortSignal): Promise<SecretStorePosture> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/auth/vault/unlock',
      body: { passphrase },
      decode: (value) => secretStorePostureSchema.parse(value),
      signal,
    });
  }

  public setupAuthVault(passphrase: string, signal?: AbortSignal): Promise<SecretStorePosture> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/auth/vault/setup',
      body: { passphrase },
      decode: (value) => {
        if (value && typeof value === 'object' && 'posture' in value && value.posture) {
          return secretStorePostureSchema.parse(value.posture);
        }
        return secretStorePostureSchema.parse(value);
      },
      signal,
    });
  }

  public resetAuthVault(signal?: AbortSignal): Promise<SecretStorePosture | undefined> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/auth/vault/reset',
      decode: (value) => {
        if (value && typeof value === 'object' && 'active_backend' in value) {
          return secretStorePostureSchema.parse(value);
        }
        if (value && typeof value === 'object' && 'posture' in value && value.posture) {
          return secretStorePostureSchema.parse(value.posture);
        }
        return undefined;
      },
      signal,
    });
  }

  public lockAuthVault(signal?: AbortSignal): Promise<SecretStorePosture> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/auth/vault/lock',
      decode: (value) => secretStorePostureSchema.parse(value),
      signal,
    });
  }

  public migrateAuthSecrets(signal?: AbortSignal): Promise<SecretMigrationResult> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/auth/migrate',
      decode: (value) => secretMigrationResultSchema.parse(value),
      signal,
    });
  }

  public authGrants(
    options: ListAuthGrantsOptions = {},
    signal?: AbortSignal,
  ): Promise<AuthGrantsResponse> {
    const params = new URLSearchParams();
    params.set('include_implicit', String(options.includeImplicit ?? false));
    if (options.targetSite) params.set('target_site', options.targetSite);
    if (options.status) params.set('status', options.status);
    return this.transport.request({
      method: 'GET',
      path: `/v1/auth/grants?${params.toString()}`,
      decode: (value) => authGrantsResponseSchema.parse(value),
      signal,
    });
  }

  public planAuthGrant(
    input: PlanAuthGrantRequest,
    signal?: AbortSignal,
  ): Promise<PlanAuthGrantResponse> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/auth/grants/plan',
      body: {
        target_site: input.target_site,
        providers: input.providers,
        holders: input.holders ?? 1,
        calendar_horizon_s: input.calendar_horizon_s ?? 3600,
        active_compute_cap_s: input.active_compute_cap_s ?? 3600,
      },
      decode: (value) => planAuthGrantResponseSchema.parse(value),
      signal,
    });
  }

  public approveAuthGrant(
    input: ApproveAuthGrantRequest,
    signal?: AbortSignal,
  ): Promise<ApproveAuthGrantResponse> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/auth/grants/approve',
      body: {
        target_site: input.target_site,
        providers: input.providers,
        permissions: input.permissions,
        holder_slots: input.holder_slots ?? { start: 0, end: 1 },
        budget: input.budget ?? {},
        calendar_ttl_s: input.calendar_ttl_s ?? 14400,
        active_compute_cap_s: input.active_compute_cap_s ?? 3600,
        max_delegation_depth: input.max_delegation_depth ?? 0,
      },
      decode: (value) => approveAuthGrantResponseSchema.parse(value),
      signal,
    });
  }

  public revokeAuthGrant(
    grantId: string,
    input: RevokeAuthGrantRequest = {},
    signal?: AbortSignal,
  ): Promise<RevokeAuthGrantResponse> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/auth/grants/${encodeURIComponent(grantId)}/revoke`,
      body: {
        reason: input.reason ?? 'user_revoked',
        revoke_upstream: input.revoke_upstream ?? true,
      },
      decode: (value) => revokeAuthGrantResponseSchema.parse(value),
      signal,
    });
  }

  public streamAuthGrantEvents(
    connectionId: string,
    options: { targetSite?: string; cursor?: string } = {},
    signal?: AbortSignal,
  ): AsyncIterable<TransportFrame> {
    const query = options.targetSite
      ? `?${new URLSearchParams({ target_site: options.targetSite }).toString()}`
      : '';
    return this.transport.stream(
      {
        connection_id: connectionId,
        path: `/v1/auth/grants/issuer/events${query}`,
      },
      options.cursor,
      signal,
    );
  }
}
