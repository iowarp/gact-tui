import type { CredentialLocationInfo, SecretStorePosture } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

function useInvalidateSecretQueries() {
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.key('auth-posture', scope) });
    void queryClient.invalidateQueries({ queryKey: ['connected-storage', scope] });
    void queryClient.invalidateQueries({ queryKey: queryKeys.key('providers', settings.endpoint) });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.providerCatalog(settings.endpoint, scope),
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.languageModelConfiguration(settings.endpoint, scope),
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.key('mcp-configurations', settings.endpoint),
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.key('mcp-servers', settings.endpoint),
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.key('relay-status', settings.endpoint),
    });
    void queryClient.invalidateQueries({
      queryKey: queryKeys.key('service-health', settings.endpoint),
    });
  };
}

export function useAuthPosture(enabled = true) {
  const repository = useRepository();
  const { credentialsReady = true, hasActiveConnection = true, settings } = useConnectionSettings();
  return useQuery({
    queryKey: queryKeys.key('auth-posture', connectionScope(settings)),
    queryFn: ({ signal }) => repository.authPosture(signal),
    enabled: enabled && credentialsReady && hasActiveConnection,
    staleTime: 15_000,
    retry: false,
  });
}

export function useUnlockAuthVault() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const invalidate = useInvalidateSecretQueries();
  return useMutation({
    mutationFn: (passphrase: string) => repository.unlockAuthVault(passphrase),
    onSuccess: (posture) => {
      queryClient.setQueryData<SecretStorePosture>(queryKeys.key('auth-posture', scope), posture);
      invalidate();
    },
  });
}

export function useSetupAuthVault() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const invalidate = useInvalidateSecretQueries();
  return useMutation({
    mutationFn: (passphrase: string) => repository.setupAuthVault(passphrase),
    onSuccess: (posture) => {
      queryClient.setQueryData<SecretStorePosture>(queryKeys.key('auth-posture', scope), posture);
      invalidate();
    },
  });
}

export function useTurnOffAuthVault() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const invalidate = useInvalidateSecretQueries();
  return useMutation({
    mutationFn: () => repository.turnOffAuthVault(),
    onSuccess: (posture) => {
      queryClient.setQueryData<SecretStorePosture>(queryKeys.key('auth-posture', scope), posture);
      invalidate();
    },
  });
}

export function useResetAuthVault() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const invalidate = useInvalidateSecretQueries();
  return useMutation({
    mutationFn: () => repository.resetAuthVault(),
    onSuccess: (posture) => {
      if (posture) {
        queryClient.setQueryData<SecretStorePosture>(queryKeys.key('auth-posture', scope), posture);
      }
      invalidate();
    },
  });
}

export function useLockAuthVault() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const invalidate = useInvalidateSecretQueries();
  return useMutation({
    mutationFn: () => repository.lockAuthVault(),
    onSuccess: (posture) => {
      queryClient.setQueryData<SecretStorePosture>(queryKeys.key('auth-posture', scope), posture);
      invalidate();
    },
  });
}

export function useMigrateAuthSecrets() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const invalidate = useInvalidateSecretQueries();
  return useMutation({
    mutationFn: () => repository.migrateAuthSecrets(),
    onSuccess: (result) => {
      if (result.posture) {
        queryClient.setQueryData<SecretStorePosture>(
          queryKeys.key('auth-posture', scope),
          result.posture,
        );
      }
      invalidate();
    },
  });
}

/** Map of provider ID -> `CredentialLocationInfo` from `GET /v1/providers`. */
export function useProviderCredentialLocations(enabled = true) {
  const repository = useRepository();
  const { credentialsReady = true, settings } = useConnectionSettings();
  const query = useQuery({
    queryKey: queryKeys.key('providers', settings.endpoint),
    queryFn: ({ signal }) => repository.providers(signal),
    enabled: enabled && credentialsReady,
    staleTime: 15_000,
    retry: false,
  });
  const byProviderId = useMemo(() => {
    const map = new Map<string, CredentialLocationInfo>();
    for (const provider of query.data ?? []) {
      if (provider.credential_location) {
        map.set(provider.id, provider.credential_location);
      }
    }
    return map;
  }, [query.data]);
  return { ...query, byProviderId };
}
