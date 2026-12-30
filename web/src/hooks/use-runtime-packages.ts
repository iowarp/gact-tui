import {
  TransportError,
  type RuntimeEcosystem,
  type RuntimePackageHistory,
  type RuntimePackageHistoryEntry,
  type RuntimePackageInstallInput,
} from '@clio/core/v3';
import {
  type InfiniteData,
  useInfiniteQuery,
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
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
  // Every view's changes share one key, so all of them hold their buttons while any
  // request is still on its way, before the service lists the operation as running.
  const mutationKey = [...packagesKey, 'change'];
  const starting = useIsMutating({ mutationKey }) > 0;
  // Operations this view started, so their outcome shows where the person is looking.
  const [followed, setFollowed] = useState<readonly string[]>([]);
  const follow = (operation: { id: string }) =>
    setFollowed((ids) => (ids.includes(operation.id) ? ids : [operation.id, ...ids]));
  // Until each followed operation has its history entry, read quickly: a short
  // install can finish between two reads of what is running.
  const waitingFor = (pages: readonly RuntimePackageHistory[] | undefined) => {
    const settled = new Set(pages?.flatMap((page) => page.entries.map((e) => e.operation_id)));
    return followed.some((id) => !settled.has(id));
  };
  const waiting = () =>
    waitingFor(queryClient.getQueryData<InfiniteData<RuntimePackageHistory>>(historyKey)?.pages);
  const packages = useQuery({
    queryKey: packagesKey,
    queryFn: ({ signal }) => repository.runtimePackages(signal),
    retry: (count, error) => !runtimePackagesUnsupported(error) && count < 2,
    refetchInterval: (query) =>
      runtimePackagesUnsupported(query.state.error)
        ? false
        : query.state.data?.running.length || waiting()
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
    refetchInterval: (query) =>
      waitingFor(query.state.data?.pages) ? ACTIVE_SESSION_POLL_MS : false,
    retry: (count, error) => !runtimePackagesUnsupported(error) && count < 2,
  });
  const running = packages.data?.running.length ?? 0;
  const wasRunning = useRef(running);
  // An operation changes health (the document tools read their environment) when it starts and when
  // it settles; a settled one also adds its history entry. Read them at those moments.
  useEffect(() => {
    const healthKey = queryKeys.key('service-health', settings.endpoint);
    if (!wasRunning.current && running) {
      void queryClient.invalidateQueries({ queryKey: healthKey });
    }
    if (wasRunning.current && !running) {
      void queryClient.invalidateQueries({ queryKey: historyKey });
      void queryClient.invalidateQueries({ queryKey: healthKey });
    }
    wasRunning.current = running;
  }, [historyKey, queryClient, running, settings.endpoint]);
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: packagesKey }),
      queryClient.invalidateQueries({ queryKey: historyKey }),
    ]);
  };
  const install = useMutation({
    mutationFn: (input: RuntimePackageInstallInput) => repository.installRuntimePackage(input),
    mutationKey,
    onSuccess: follow,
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
    mutationKey,
    onSuccess: follow,
    onSettled: refresh,
  });
  const restore = useMutation({
    mutationFn: ({ ecosystem, name }: { ecosystem: string; name: string }) =>
      repository.restoreRuntimePackage(ecosystem, name),
    mutationKey,
    onSuccess: follow,
    onSettled: refresh,
  });
  const repair = useMutation({
    mutationFn: (ecosystem: RuntimeEcosystem) => repository.repairRuntimeEcosystem(ecosystem),
    mutationKey,
    onSuccess: follow,
    onSettled: refresh,
  });
  const historyEntries: RuntimePackageHistoryEntry[] =
    entries.data?.pages.flatMap((page) => page.entries) ?? [];
  const finished = historyEntries.filter(
    (entry) => entry.operation_id && followed.includes(entry.operation_id),
  );
  // The history entry can land between two reads of the packages; read them
  // again so the list matches the outcome it reports.
  const settledCount = finished.length;
  const wasSettled = useRef(settledCount);
  useEffect(() => {
    if (settledCount > wasSettled.current) {
      void queryClient.invalidateQueries({ queryKey: packagesKey });
    }
    wasSettled.current = settledCount;
  }, [packagesKey, queryClient, settledCount]);
  return {
    packages,
    history: entries,
    historyEntries,
    finished,
    dismissFinished: () => setFollowed([]),
    unsupported: runtimePackagesUnsupported(packages.error),
    install,
    uninstall,
    restore,
    repair,
    refresh,
    /** A change is starting or running; hold the controls that start another. */
    busy: starting || running > 0,
  };
}

export type RuntimePackagesState = ReturnType<typeof useRuntimePackages>;

/** Ecosystems a person can add to, in the order the page lists them. */
export const INSTALLABLE_ECOSYSTEMS: readonly RuntimeEcosystem[] = ['python', 'npm'];
