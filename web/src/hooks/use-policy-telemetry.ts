import {
  hubBaseUrlFromCollector,
  orgCaseReportReceiptSchema,
  otelHealthResponseSchema,
  type OrgCaseReportReceipt,
  type OtelHealthResponse,
  type PolicyProfile,
  type WirePreviewRequest,
} from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

export function useEffectivePolicy(enabled = true) {
  const repository = useRepository();
  const { credentialsReady = true, settings } = useConnectionSettings();
  return useQuery({
    queryKey: queryKeys.key('policy-effective', connectionScope(settings)),
    queryFn: ({ signal }) => repository.effectivePolicy({}, signal),
    enabled: enabled && credentialsReady,
    staleTime: 15_000,
    retry: false,
  });
}

export function usePolicyTemplate() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  return useQuery({
    queryKey: queryKeys.key('policy-template', connectionScope(settings)),
    queryFn: ({ signal }) => repository.policyTemplate(signal),
    staleTime: 60_000,
    retry: false,
  });
}

export function useTelemetryStatus() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  return useQuery({
    queryKey: queryKeys.key('telemetry-status', connectionScope(settings)),
    queryFn: ({ signal }) => repository.telemetryStatus(signal),
    staleTime: 10_000,
    retry: false,
  });
}

export function useCompilePolicy() {
  const repository = useRepository();
  return useMutation({
    mutationFn: (profile: PolicyProfile) => repository.compilePolicy(profile),
  });
}

export function usePreviewPolicyWire() {
  const repository = useRepository();
  return useMutation({
    mutationFn: (input?: WirePreviewRequest) => repository.previewPolicyWire(input),
  });
}

export function usePruneProvenanceJournals() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (options: { maxTotalMb?: number; retentionDays?: number } = {}) =>
      repository.pruneProvenanceJournals(options),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('telemetry-status', connectionScope(settings)),
      });
    },
  });
}

export function useFlushTelemetrySpool() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => repository.flushTelemetrySpool(),
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('telemetry-status', connectionScope(settings)),
      });
    },
  });
}

/**
 * Probe an OTLP collector or Hub base URL via `/v1/otel/health`.
 * When `collectorUrl` is empty, probes the connected CLIO service.
 */
export function useProbeCollectorUrl() {
  const repository = useRepository();
  return useMutation({
    mutationFn: async (collectorUrl: string): Promise<OtelHealthResponse> => {
      const base = hubBaseUrlFromCollector(collectorUrl);
      if (!base) {
        return repository.otelHealth();
      }
      const response = await fetch(`${base}/v1/otel/health`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} from ${base}/v1/otel/health`);
      }
      const body: unknown = await response.json();
      return otelHealthResponseSchema.parse(body);
    },
  });
}

/**
 * Submit a sanitized case bundle to the organization Hub (`POST /v1/org/reports`).
 * Uses `hubBaseUrl` when the client is enrolled to a remote Hub; otherwise uses
 * the connected CLIO service directly.
 */
export function useSubmitSanitizedCaseBundle() {
  const repository = useRepository();
  return useMutation({
    mutationFn: async (input: {
      hubBaseUrl?: string;
      payload: Record<string, unknown>;
    }): Promise<OrgCaseReportReceipt> => {
      const base = input.hubBaseUrl ? hubBaseUrlFromCollector(input.hubBaseUrl) : '';
      if (!base) {
        return repository.submitOrgCaseReport(input.payload);
      }
      const response = await fetch(`${base}/v1/org/reports`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(input.payload),
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(text || `HTTP ${response.status}`);
      }
      const body: unknown = await response.json();
      return orgCaseReportReceiptSchema.parse(body);
    },
  });
}
