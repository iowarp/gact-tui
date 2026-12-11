import {
  TransportError,
  type RuntimeEcosystem,
  type RuntimePackageHistoryEntry,
  type RuntimePackageInstallInput,
} from '@clio/core/v3';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useRepository } from '@/hooks/use-repository';
import { queryKeys } from '@/lib/query-keys';
import { ACTIVE_SESSION_POLL_MS, INFRASTRUCTURE_POLL_MS } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';

/** An agent that predates the runtime package service answers 404. */
export function runtimePackagesUnsupported(error: unknown): boolean {
  return error instanceof TransportError && (error.status === 404 || error.status === 405);
}

/**
 * What CLIO's runtime has installed, read live from the agent, and its
 * install history. It polls quickly while an install or removal runs and
 * reads the history again when one settles.
 */
export function useRuntimePackages({ history = true }: { history?: boolean } = {}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const packagesKey = queryKeys.key('runtime-packages', settings.endpoint);
  const historyKey = queryKeys.key('runtime-package-history', settings.endpoint);
  const packages = useQuery({
    queryKey: packagesKey,
    queryFn: ({ signal }) => repository.runtimePackages(signal),
    retry: (count, error) => !runtimePackagesUnsupported(error) && count < 2,
    refetchInterval: (query) =>
      runtimePackagesUnsupported(query.state.error)
        ? false
        : query.state.data?.running.length
          ? ACTIVE_SESSION_POLL_MS
          : INFRASTRUCTURE_POLL_MS,
  });
  const entries = useInfiniteQuery({
    enabled: history && !runtimePackagesUnsupported(packages.error),
    queryKey: historyKey,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) =>
      repository.runtimePackageHistory({ limit: 50, before: pageParam }, signal),
    getNextPageParam: (page) => page.next_before,
    retry: (count, error) => !runtimePackagesUnsupported(error) && count < 2,
  });
  const running = packages.data?.running.length ?? 0;
  const wasRunning = useRef(running);
  // A settled operation adds its history entry; read it when the last one ends.
  useEffect(() => {
    if (wasRunning.current && !running) {
      void queryClient.invalidateQueries({ queryKey: historyKey });
    }
    wasRunning.current = running;
  }, [historyKey, queryClient, running]);
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: packagesKey }),
      queryClient.invalidateQueries({ queryKey: historyKey }),
    ]);
  };
  const install = useMutation({
    mutationFn: (input: RuntimePackageInstallInput) => repository.installRuntimePackage(input),
    onSettled: refresh,
  });
  const uninstall = useMutation({
    mutationFn: ({
      ecosystem,
      name,
      confirm,
    }: {
      ecosystem: string;
      name: string;
      confirm: boolean;
    }) => repository.uninstallRuntimePackage(ecosystem, name, confirm),
    onSettled: refresh,
  });
  const restore = useMutation({
    mutationFn: ({ ecosystem, name }: { ecosystem: string; name: string }) =>
      repository.restoreRuntimePackage(ecosystem, name),
    onSettled: refresh,
  });
  const historyEntries: RuntimePackageHistoryEntry[] =
    entries.data?.pages.flatMap((page) => page.entries) ?? [];
  return {
    packages,
    history: entries,
    historyEntries,
    unsupported: runtimePackagesUnsupported(packages.error),
    install,
    uninstall,
    restore,
    refresh,
  };
}

export type RuntimePackagesState = ReturnType<typeof useRuntimePackages>;

/** Ecosystems a person can add to, in the order the page lists them. */
export const INSTALLABLE_ECOSYSTEMS: readonly RuntimeEcosystem[] = ['python', 'npm'];
