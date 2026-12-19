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
  approveAuthDelegationResponseSchema,
  authCredentialsResponseSchema,
  createAuthDelegationResponseSchema,
  declinePendingDelegationResponseSchema,
  delegationPlanSchema,
  listAuthDelegationsResponseSchema,
  listDelegationSitesResponseSchema,
  listPendingDelegationsResponseSchema,
  recallAuthDelegationResponseSchema,
  setProviderSwarmResponseSchema,
  type ApproveAuthDelegationRequest,
  type ApproveAuthDelegationResponse,
  type AuthCredentialsResponse,
  type CreateAuthDelegationRequest,
  type CreateAuthDelegationResponse,
  type DeclinePendingDelegationResponse,
  type DelegationPlan,
  type ListAuthDelegationsOptions,
  type ListAuthDelegationsResponse,
  type ListDelegationSitesResponse,
  type ListPendingDelegationsResponse,
  type PlanAuthDelegationRequest,
  type RecallAuthDelegationResponse,
  type SetProviderSwarmRequest,
  type SetProviderSwarmResponse,
} from './auth-delegations-domain.js';
import {
  secretMigrationResultSchema,
  secretStorePostureSchema,
  type SecretMigrationResult,
  type SecretStorePosture,
} from './secret-storage-domain.js';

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

  public listAuthCredentials(signal?: AbortSignal): Promise<AuthCredentialsResponse> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/auth/credentials',
      decode: (value) => authCredentialsResponseSchema.parse(value),
      signal,
    });
  }

  public listAuthDelegations(
    options: ListAuthDelegationsOptions = {},
    signal?: AbortSignal,
  ): Promise<ListAuthDelegationsResponse> {
    const params = new URLSearchParams();
    if (options.site) params.set('site', options.site);
    if (options.provider) params.set('provider', options.provider);
    if (options.include_recalled !== undefined) {
      params.set('include_recalled', String(options.include_recalled));
    }
    const qs = params.toString();
    return this.transport.request({
      method: 'GET',
      path: `/v1/auth/delegations${qs ? `?${qs}` : ''}`,
      decode: (value) => listAuthDelegationsResponseSchema.parse(value),
      signal,
    });
  }

  public listDelegationSites(
    probe = false,
    signal?: AbortSignal,
  ): Promise<ListDelegationSitesResponse> {
    const qs = probe ? '?probe=true' : '';
    return this.transport.request({
      method: 'GET',
      path: `/v1/auth/delegations/sites${qs}`,
      decode: (value) => listDelegationSitesResponseSchema.parse(value),
      signal,
    });
  }

  public listPendingDelegations(signal?: AbortSignal): Promise<ListPendingDelegationsResponse> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/auth/delegations/pending',
      decode: (value) => listPendingDelegationsResponseSchema.parse(value),
      signal,
    });
  }

  public planAuthDelegation(
    request: PlanAuthDelegationRequest,
    signal?: AbortSignal,
  ): Promise<DelegationPlan> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/auth/delegations/plan',
      body: request,
      decode: (value) => delegationPlanSchema.parse(value),
      signal,
    });
  }

  public createAuthDelegation(
    request: CreateAuthDelegationRequest,
    signal?: AbortSignal,
  ): Promise<CreateAuthDelegationResponse> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/auth/delegations',
      body: request,
      decode: (value) => createAuthDelegationResponseSchema.parse(value),
      signal,
    });
  }

  public approveAuthDelegation(
    request: ApproveAuthDelegationRequest,
    signal?: AbortSignal,
  ): Promise<ApproveAuthDelegationResponse> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/auth/delegations/approve',
      body: request,
      decode: (value) => approveAuthDelegationResponseSchema.parse(value),
      signal,
    });
  }

  public declinePendingDelegation(
    pendingId: string,
    signal?: AbortSignal,
  ): Promise<DeclinePendingDelegationResponse> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/auth/delegations/${encodeURIComponent(pendingId)}/decline`,
      decode: (value) => declinePendingDelegationResponseSchema.parse(value),
      signal,
    });
  }

  public recallAuthDelegation(
    delegationId: string,
    signal?: AbortSignal,
  ): Promise<RecallAuthDelegationResponse> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/auth/delegations/${encodeURIComponent(delegationId)}/recall`,
      decode: (value) => recallAuthDelegationResponseSchema.parse(value),
      signal,
    });
  }

  public setProviderSwarm(
    provider: string,
    body: SetProviderSwarmRequest,
    signal?: AbortSignal,
  ): Promise<SetProviderSwarmResponse> {
    return this.transport.request({
      method: 'PUT',
      path: `/v1/auth/providers/${encodeURIComponent(provider)}/swarm`,
      body,
      decode: (value) => setProviderSwarmResponseSchema.parse(value),
      signal,
    });
  }
}
