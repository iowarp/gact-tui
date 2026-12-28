import {
  TransportError,
  type ApproveAuthDelegationRequest,
  type CreateAuthDelegationRequest,
  type ListAuthDelegationsOptions,
  type PlanAuthDelegationRequest,
} from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';

/** True when an older backend does not expose the token-vault delegation routes yet. */
export function isAuthDelegationsUnsupported(error: unknown): boolean {
  return error instanceof TransportError && [404, 405, 501].includes(error.status ?? 0);
}

export function invalidateDelegationQueries(queryClient: QueryClient, endpoint: string): void {
  void queryClient.invalidateQueries({
    queryKey: queryKeys.key('auth-delegations', endpoint),
  });
  void queryClient.invalidateQueries({
    queryKey: queryKeys.key('auth-delegations-pending', endpoint),
  });
  void queryClient.invalidateQueries({
    queryKey: queryKeys.key('auth-delegation-sites', endpoint),
  });
  void queryClient.invalidateQueries({
    queryKey: queryKeys.key('auth-credentials', endpoint),
  });
}

/** List vault credentials, provider swarm catalog, ask-mode preferences, and sharing policy. */
export function useAuthCredentials(enabled = true) {
  const repository = useRepository();
  const { credentialsReady = true, hasActiveConnection = true, settings } = useConnectionSettings();

  return useQuery({
    queryKey: queryKeys.key('auth-credentials', settings.endpoint),
    queryFn: ({ signal }) => repository.listAuthCredentials(signal),
    enabled: enabled && credentialsReady && hasActiveConnection && Boolean(settings.endpoint),
    staleTime: 15_000,
    retry: (failureCount, error) => !isAuthDelegationsUnsupported(error) && failureCount < 1,
  });
}

/** List delegations currently shared with other machines. */
export function useAuthDelegations(
  options: ListAuthDelegationsOptions & { enabled?: boolean } = {},
) {
  const repository = useRepository();
  const { credentialsReady = true, hasActiveConnection = true, settings } = useConnectionSettings();
  const site = options.site ?? '';
  const provider = options.provider ?? '';
  const includeRecalled = options.include_recalled ?? false;

  return useQuery({
    queryKey: queryKeys.key(
      'auth-delegations',
      settings.endpoint,
      site,
      provider,
      includeRecalled ? 'all' : 'active',
    ),
    queryFn: ({ signal }) =>
      repository.listAuthDelegations(
        {
          site: site || undefined,
          provider: provider || undefined,
          include_recalled: includeRecalled,
        },
        signal,
      ),
    enabled:
      (options.enabled ?? true) &&
      credentialsReady &&
      hasActiveConnection &&
      Boolean(settings.endpoint),
    staleTime: 15_000,
    retry: (failureCount, error) => !isAuthDelegationsUnsupported(error) && failureCount < 1,
  });
}

/** List configured remote machines capable of receiving shared sign-ins. */
export function useDelegationSites(options: { probe?: boolean; enabled?: boolean } = {}) {
  const repository = useRepository();
  const { credentialsReady = true, hasActiveConnection = true, settings } = useConnectionSettings();
  const probe = options.probe ?? false;

  return useQuery({
    queryKey: queryKeys.key(
      'auth-delegation-sites',
      settings.endpoint,
      probe ? 'probed' : 'cached',
    ),
    queryFn: ({ signal }) => repository.listDelegationSites(probe, signal),
    enabled:
      (options.enabled ?? true) &&
      credentialsReady &&
      hasActiveConnection &&
      Boolean(settings.endpoint),
    staleTime: 15_000,
    retry: (failureCount, error) => !isAuthDelegationsUnsupported(error) && failureCount < 1,
  });
}

/** List pending launch delegation approval prompts awaiting a person's answer. */
export function usePendingDelegations(enabled = true) {
  const repository = useRepository();
  const { credentialsReady = true, hasActiveConnection = true, settings } = useConnectionSettings();

  return useQuery({
    queryKey: queryKeys.key('auth-delegations-pending', settings.endpoint),
    queryFn: ({ signal }) => repository.listPendingDelegations(signal),
    enabled: enabled && credentialsReady && hasActiveConnection && Boolean(settings.endpoint),
    staleTime: 10_000,
    retry: (failureCount, error) => !isAuthDelegationsUnsupported(error) && failureCount < 1,
  });
}

/** Dry-run a delegation plan before sharing sign-ins with a machine. */
export function usePlanAuthDelegation() {
  const repository = useRepository();
  return useMutation({
    mutationFn: (request: PlanAuthDelegationRequest) => repository.planAuthDelegation(request),
  });
}

/** Share credentials with a remote machine immediately. */
export function useCreateAuthDelegation() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();

  return useMutation({
    mutationFn: (request: CreateAuthDelegationRequest) => repository.createAuthDelegation(request),
    onSuccess: () => {
      invalidateDelegationQueries(queryClient, settings.endpoint);
    },
  });
}

/** Approve a pending launch prompt (or direct delegation) and optionally remember for that machine. */
export function useApproveAuthDelegation() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();

  return useMutation({
    mutationFn: (request: ApproveAuthDelegationRequest) =>
      repository.approveAuthDelegation(request),
    onSuccess: () => {
      invalidateDelegationQueries(queryClient, settings.endpoint);
    },
  });
}

/** Decline a pending launch delegation prompt. */
export function useDeclinePendingDelegation() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();

  return useMutation({
    mutationFn: (pendingId: string) => repository.declinePendingDelegation(pendingId),
    onSuccess: () => {
      invalidateDelegationQueries(queryClient, settings.endpoint);
    },
  });
}

/** Take back a delegation from a remote machine. */
export function useRecallAuthDelegation() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();

  return useMutation({
    mutationFn: (delegationId: string) => repository.recallAuthDelegation(delegationId),
    onSuccess: () => {
      invalidateDelegationQueries(queryClient, settings.endpoint);
    },
  });
}
