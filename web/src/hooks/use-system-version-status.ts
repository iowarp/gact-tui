import { useQuery } from '@tanstack/react-query';
import { brand } from '@brand';
import type { CapabilityNegotiation } from '@clio/core/v3';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useRepository } from '@/hooks/use-repository';
import { vocab } from '@/lib/brand-vocabulary';
import { compareWithBranch } from '@/lib/github-releases';
import { queryKeys } from '@/lib/query-keys';
import { RUNTIME_START_POLL_MS, SOURCE_COMPARISON_STALE_MS } from '@/lib/runtime-limits';
import { SOURCE_INTEGRATION_BRANCH, sourceBuildLabel, sourceBuildOf } from '@/lib/source-build';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { compareReleaseVersions, displayReleaseVersion, releaseTag } from '@/lib/release-version';
import { initializeUpdateChannel, useUpdateChannel } from '@/lib/update-channel';
import { useConnectionSettings } from '@/providers/connection-provider';
import {
  checkForDesktopUpdate,
  getDesktopUpdateSnapshot,
  subscribeDesktopUpdate,
} from '@/tauri/desktop-updater';
import { latestClioReleaseQuery, runDesktopUpdate } from '@/hooks/use-update-status';
import { isUpdateInFlight, useUpdateFlowStore } from '@/store/update-flow-store';
import {
  agentCheckIssue,
  desktopCheckIssue,
  isSourceBuild,
} from '@/components/clio/version-check-issue';
import { managedClioCapabilities } from '@/tauri/clio-update-verification';
import { ph, t } from '@lingui/core/macro';

// 'unknown' is a REAL state -- no check has run, or the one that ran had
// nothing to compare against (no release feed, a failed fetch). It must
// never be presented as 'current': that would tell someone their software
// is up to date when nobody actually looked.
// 'unavailable' is a check that ran and could not finish (a release still
// being published, an unreachable feed): said in words, never a red alarm.
// 'mismatch' is a check that DID finish: the runtime is older than this app
// and no newer release exists. It is stated as that difference, with the
// repair when one is published -- never as "couldn't check".
// 'starting' is the desktop's own runtime still starting: nothing failed, and
// its version is compared once it answers.
// 'source' is a runtime built from a commit, not a release: the release feed
// cannot say whether it is current, so it is described by its branch and commit.
export type VersionState =
  | 'unknown'
  | 'checking'
  | 'starting'
  | 'current'
  | 'source'
  | 'available'
  | 'mismatch'
  | 'unavailable'
  | 'error';
// A per-product row can also be 'browser': this page is the web build served
// to a plain browser, where no signed desktop update check exists. It is a
// settled fact about the runtime, never a pending check.
type RowState = VersionState | 'browser';

/**
 * The web build's own release version, stamped by `vite.config.ts` from the
 * workspace `package.json` -- what a plain browser shows instead of the
 * desktop shell's version, which only exists inside the desktop app.
 */
function webBuildVersion(): string | undefined {
  const stamped: unknown = import.meta.env.VITE_CLIO_WORKSPACE_VERSION;
  return displayReleaseVersion(typeof stamped === 'string' ? stamped : undefined);
}

/**
 * Versions of the interface and the connected runtime, whether either is
 * behind, and the one update action. The left bar's agent menu and the
 * stand-alone `SystemVersionStatus` popover both read it.
 */
export function useSystemVersionStatus() {
  const updateChannel = useUpdateChannel();
  const repository = useRepository();
  const { credentialsReady, settings } = useConnectionSettings();
  // Read once: the runtime never changes under a mounted page. Outside the
  // desktop shell the Tauri version call can never answer, so waiting on it
  // was the endless "Version" spinner in a plain browser.
  const [desktopShell] = useState(inTauri);
  const [desktopVersion, setDesktopVersion] = useState<string>();
  const updateFlowStep = useUpdateFlowStore((state) => state.step);
  const updateFlowAction = useUpdateFlowStore((state) => state.action);
  // Any in-flight step (including the post-restart `reconnecting` window)
  // must lock every update action -- not just the row that started it -- so
  // the person is never shown a still-pressable "Update" button while one is
  // already running (the bug this replaces: only the SAME row disabled).
  const updating = isUpdateInFlight(updateFlowStep) ? updateFlowAction : undefined;
  const snapshot = useSyncExternalStore(
    subscribeDesktopUpdate,
    getDesktopUpdateSnapshot,
    getDesktopUpdateSnapshot,
  );
  const capabilities = useQuery({
    enabled: desktopShell || credentialsReady,
    queryKey: desktopShell
      ? ['owned-runtime-version']
      : queryKeys.key('capabilities', settings.endpoint),
    // In the desktop, null is the owned runtime still starting.
    queryFn: async ({ signal }): Promise<CapabilityNegotiation | null> =>
      desktopShell
        ? ((await managedClioCapabilities(signal)) ?? null)
        : repository.capabilities(signal),
    refetchInterval: (query) =>
      desktopShell && query.state.data === null ? RUNTIME_START_POLL_MS : false,
  });
  const runtimeStarting = desktopShell && capabilities.data === null;
  const sourceBuild = sourceBuildOf(capabilities.data?.versions);
  const sourceComparison = useQuery({
    enabled: Boolean(sourceBuild && brand.agentReleaseUrl),
    queryKey: queryKeys.key('source-build-comparison', sourceBuild?.branch, sourceBuild?.commit),
    // A local branch GitHub has never seen is measured against the integration branch.
    queryFn: async ({ signal }) =>
      (sourceBuild!.branch
        ? await compareWithBranch(
            brand.agentReleaseUrl!,
            sourceBuild!.branch,
            sourceBuild!.commit,
            signal,
          )
        : null) ??
      compareWithBranch(
        brand.agentReleaseUrl!,
        SOURCE_INTEGRATION_BRANCH,
        sourceBuild!.commit,
        signal,
      ),
    staleTime: SOURCE_COMPARISON_STALE_MS,
    retry: false,
  });
  const sourceLabel = sourceBuild
    ? sourceBuildLabel(sourceBuild, sourceComparison.data ?? undefined)
    : undefined;
  // Stable checks use the server's manifest route. Beta metadata comes from
  // GitHub's CORS-enabled API, so an older connected agent needs no upgrade
  // before the UI can discover its next beta.
  const latestClioRelease = useQuery({
    ...latestClioReleaseQuery(repository, settings.endpoint, updateChannel),
    enabled: credentialsReady && !desktopShell,
  });

  useEffect(() => {
    if (!desktopShell) return;
    let disposed = false;
    void import('@tauri-apps/api/app')
      .then(({ getVersion }) => getVersion())
      .then(
        (version) => {
          if (!disposed) {
            initializeUpdateChannel(version);
            setDesktopVersion(version);
          }
        },
        () => {
          if (!disposed) setDesktopVersion(undefined);
        },
      );
    return () => {
      disposed = true;
    };
  }, [desktopShell]);

  const displayedDesktopVersion = desktopShell
    ? displayReleaseVersion(desktopVersion)
    : webBuildVersion();
  const agentVersion = displayReleaseVersion(capabilities.data?.service?.version);
  useEffect(() => {
    if (!desktopShell) initializeUpdateChannel(agentVersion);
  }, [desktopShell, agentVersion]);
  const latestClioVersion = displayReleaseVersion(latestClioRelease.data?.version ?? undefined);
  // The desktop's own update target comes ONLY from a real signed-manifest
  // check that found something newer -- never a fallback to its own current
  // version (that fallback was the "Up to date at v0.9.4.14" bug: it made
  // "nothing newer was found" indistinguishable from "nothing was checked").
  const desktopTargetVersion = displayReleaseVersion(
    snapshot.status === 'available' ? snapshot.update.version : undefined,
  );
  const desktopUpdates = desktopShell && !isSourceBuild(snapshot);
  const desktopUpdateAvailable = desktopShell && snapshot.status === 'available';
  const repairAvailable = desktopUpdateAvailable && Boolean(snapshot.update.repair);
  const runtimeBehindApp = Boolean(
    desktopUpdates &&
      agentVersion &&
      displayedDesktopVersion &&
      compareReleaseVersions(agentVersion, displayedDesktopVersion) < 0,
  );
  const agentTargetVersion = desktopShell
    ? (desktopTargetVersion ?? displayedDesktopVersion)
    : latestClioVersion;
  const agentVersionKnown = Boolean(agentVersion && agentTargetVersion);
  const agentBehindLatest = Boolean(
    agentVersion &&
      agentTargetVersion &&
      compareReleaseVersions(agentVersion, agentTargetVersion) < 0,
  );
  // Browsers can compare connected versions; installation belongs to the desktop app.
  // A source build is not measured against releases, so it never waits on that feed.
  const latestClioReleaseChecking =
    !desktopShell && credentialsReady && !sourceBuild && latestClioRelease.isPending;
  const agentIssue = agentCheckIssue(
    latestClioRelease.data,
    latestClioRelease.isError,
    latestClioRelease.error,
  );
  const desktopIssue = desktopCheckIssue(snapshot);
  const agentRowState: VersionState = capabilities.isError
    ? 'error'
    : capabilities.isPending || latestClioReleaseChecking
      ? 'checking'
      : agentBehindLatest
        ? 'available'
        : agentVersionKnown
          ? 'current'
          : (agentIssue?.state ?? 'unknown');
  // DesktopUpdateSnapshot['status'] already IS this component's VersionState
  // vocabulary; only its failure is split into 'unavailable' vs 'error'.
  // In a plain browser there is no desktop update check at all: the row is
  // settled as 'browser' and the overall status rests on the agent alone.
  const desktopRowState: RowState = !desktopUpdates
    ? 'browser'
    : snapshot.status === 'error'
      ? (desktopIssue?.state ?? 'error')
      : snapshot.status;
  const state: VersionState = (() => {
    if (desktopRowState === 'error' || capabilities.isError) return 'error';
    if (
      // Only the desktop shell waits on its own version; the browser's web
      // build version is stamped at build time and never pending.
      (desktopShell && !displayedDesktopVersion) ||
      capabilities.isPending ||
      latestClioReleaseChecking ||
      (desktopShell && snapshot.status === 'checking')
    ) {
      return 'checking';
    }
    // A browser cannot update a source checkout; releases say nothing about it.
    if (!desktopShell && sourceBuild) return 'source';
    // A repair of the runtime alone is not a newer release: it is the
    // mismatch, with its fix offered.
    if (repairAvailable || desktopRowState === 'mismatch') return 'mismatch';
    if (desktopShell ? desktopUpdateAvailable : agentBehindLatest) return 'available';
    if (runtimeStarting) return 'starting';
    if (desktopRowState === 'unavailable' || agentRowState === 'unavailable') return 'unavailable';
    if (desktopRowState === 'unknown' || !agentVersionKnown) return 'unknown';
    // In the desktop the runtime's "target" is this app's own version, not a
    // release: a runtime behind it with nothing the check could install is a
    // difference to report, never "update ready".
    if (desktopUpdates && (agentBehindLatest || runtimeBehindApp)) return 'mismatch';
    return sourceBuild ? 'source' : 'current';
  })();
  // A check made while the owned runtime was starting could not compare it.
  // Once it answers behind this app, check again so a published repair is offered.
  const recheckedRuntime = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!desktopShell || !runtimeBehindApp || snapshot.status !== 'current') return;
    if (recheckedRuntime.current === agentVersion) return;
    recheckedRuntime.current = agentVersion;
    void checkForDesktopUpdate().catch(() => undefined);
  }, [agentVersion, desktopShell, runtimeBehindApp, snapshot.status]);
  const mismatch =
    state === 'mismatch'
      ? { runtime: agentVersion, app: displayedDesktopVersion, repairAvailable }
      : undefined;

  const recheck = async (): Promise<void> => {
    await Promise.allSettled([
      ...(desktopShell ? [checkForDesktopUpdate()] : []),
      capabilities.refetch(),
      ...(sourceBuild ? [sourceComparison.refetch()] : []),
      ...(!desktopShell ? [latestClioRelease.refetch()] : []),
    ]);
  };

  const updateAll = (): void => {
    if (desktopShell && desktopUpdateAvailable) void runDesktopUpdate();
    else void recheck();
  };

  const { agent, product } = vocab;
  const mismatchLabel =
    mismatch?.runtime && mismatch.app
      ? t`Runtime ${ph({ runtime: mismatch.runtime })} is older than this app ${ph({ app: mismatch.app })}`
      : t`The runtime is older than this app`;
  const statusLabel = {
    unknown: t`Version status not yet checked`,
    checking: t`Checking versions`,
    starting: t`The local ${agent} is starting`,
    // A browser never checked the web build itself, so only the agent is
    // claimed current there.
    current: desktopUpdates ? t`${product} and ${agent} are up to date` : t`${agent} is up to date`,
    source: t`Built from source: ${ph({ source: sourceLabel ?? '' })}`,
    available: t`Software update available`,
    mismatch: mismatchLabel,
    unavailable: t`Could not check for updates`,
    error: t`Version status needs attention`,
  }[state];

  const mismatchMessage = mismatch
    ? mismatch.repairAvailable
      ? t`${mismatchLabel}. Repair restores the runtime to match this app.`
      : t`${mismatchLabel}. No release of this app is published to restore it from, so there is nothing to install.`
    : undefined;
  const message: string | undefined =
    mismatchMessage ??
    (desktopUpdates ? desktopIssue?.text : undefined) ??
    (agentRowState === 'unavailable' ? agentIssue?.text : undefined) ??
    (capabilities.isError ? t`The connected runtime could not be reached.` : undefined);
  const versions = [
    {
      label: t`Interface version`,
      version: displayedDesktopVersion,
      targetVersion: desktopUpdateAvailable ? desktopTargetVersion : undefined,
      releaseUrl:
        desktopShell && brand.desktopReleaseUrl && displayedDesktopVersion
          ? `${brand.desktopReleaseUrl}/tag/${releaseTag(displayedDesktopVersion)}`
          : undefined,
      testId: 'version-row-desktop',
    },
    {
      label: t`Runtime version`,
      version: agentVersion,
      targetVersion:
        agentBehindLatest && (!desktopShell || desktopUpdateAvailable)
          ? agentTargetVersion
          : undefined,
      releaseUrl:
        brand.agentReleaseUrl && agentVersion
          ? `${brand.agentReleaseUrl}/tag/${releaseTag(agentVersion)}`
          : undefined,
      testId: 'version-row-agent',
    },
  ];

  return {
    agentBehindLatest,
    desktopShell,
    displayedDesktopVersion,
    latestClioVersion,
    message,
    mismatch,
    recheck,
    settings,
    sourceLabel,
    state,
    statusLabel,
    updateAll,
    updating: desktopShell && Boolean(updating),
    versions,
  };
}

/** Show connected versions and offer installation only in the desktop app. */
