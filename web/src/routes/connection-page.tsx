import { BrandIcon } from '@/components/clio/brand-icon';
import { brand } from '@brand';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  GlobeIcon,
  LaptopIcon,
  ServerIcon,
  TerminalSquareIcon,
  TriangleAlertIcon,
} from 'lucide-react';
import { AddIcon, CloseIcon, RetryIcon } from '@clio/view-kit/react/icon-vocabulary';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ConnectionAvailabilityIndicator } from '@/components/clio/connection-availability';
import { DesktopStartingShell } from '@/components/clio/desktop-starting-shell';
import { restartLocalService } from '@/lib/local-startup-context';
import { managedBootStage, type DesktopBootStage } from '@/lib/desktop-boot-stage';
import {
  hasStartupMessage,
  ownsStartupMessage,
  useStartupMessage,
} from '@/lib/startup-first-message';
import { ConnectFrame } from '@/components/clio/connect-frame';
import { ConnectAddressFields, ConnectErrorLine } from '@/components/clio/connect-address';
import { IconButton } from '@/components/clio/primitives/icon-button';
import { ListRow } from '@/components/clio/primitives/list-row';
import { ShortcutKeys } from '@/components/clio/primitives/key-chip';
import { useKeysAria } from '@/lib/shortcuts/hooks';
import { ConnectionWaitingNotice } from '@/components/clio/connection-attempt';
import {
  attemptErrorFor,
  availabilityAfterAttempt,
  availabilityFailed,
  knownServiceFailure,
  noAnswer,
  useConnectionWaiting,
  useServedEndpointProbe,
} from '@/lib/connection-attempt';
import { assertServiceOpenable } from '@/lib/service-open-gate';
import { ConnectionEmptyService } from '@/components/clio/connection-empty-service';
import { DeployClioDialog } from '@/components/clio/deploy-clio-dialog';
import { agentAvailabilityLabel, agentIdentity } from '@/components/clio/connection-names';
import { KnownServiceActions } from '@/components/clio/known-service-actions';
import { SavedHostsCheck } from '@/components/clio/saved-hosts-check';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { connectionAvailabilityKey } from '@/hooks/use-connection-availability';
import { Button } from '@clio/view-kit/react/button';
import {
  knownConnectionKey,
  matchesKnownConnection,
  useKnownConnections,
  type KnownConnection,
} from '@/hooks/use-known-connections';
import {
  configuredDevEndpoint,
  createRepository,
  InfrastructureTargetGoneError,
  isIncompleteSignInCleanupError,
  normalizeEndpoint,
  safeConnectionRemovalError,
  servedEndpoint,
  warnIncompleteSignInCleanup,
  type ConnectionSettings,
} from '@/lib/connection';
import {
  connectionCandidateSessions,
  connectionSessionRoute,
  connectionWorkspaceForRoute,
  connectionSessionTargetForRoute,
  latestConnectionSessionTarget,
} from '@/lib/connection-target';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { vocab } from '@/lib/brand-vocabulary';
import {
  lastWorkspaceRoute,
  rememberWorkspaceRoute,
  newConversationRoute,
} from '@/lib/workspace-route-memory';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useCommandMenuVisibility } from '@/store/command-menu-visibility';
import { cn } from '@clio/view-kit/react/cn';
import { t, ph } from '@lingui/core/macro';

const { agent } = vocab;

/** The spec's row glyphs: this computer, a CLIO reached over SSH, or a service by address. */
function connectionSourceIcon(connection: KnownConnection) {
  if (connection.source === 'managed' || connection.infrastructure?.targetId === 'local') {
    return LaptopIcon;
  }
  if (connection.infrastructure) return TerminalSquareIcon;
  return ServerIcon;
}

function knownCandidate(connection: KnownConnection): ConnectionSettings {
  return {
    endpoint: connection.endpoint,
    token: connection.token,
    label: connection.label,
    location: connection.location,
    infrastructure: connection.infrastructure,
  };
}

export function ConnectionPage() {
  const searchOpen = useCommandMenuVisibility((state) => state.open);
  const submitAria = useKeysAria(SUBMIT_KEYS);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const {
    settings,
    recents,
    credentialsReady,
    managedConnection,
    managedConnectionReady,
    managedBackendStatus,
    managedInstallProgress,
    credentialError,
    retryManagedService,
    beginSwitch,
    cancelSwitch,
    isCurrentSwitch,
    resolveConnection,
    connect,
    forget,
    rename,
  } = useConnectionSettings();
  // The DEFAULT view: every CLIO the person can click without typing an
  // address (recents, the desktop-managed local service, reachable
  // Infrastructure deployments — see the hook). The manual "Connect by
  // address" form is secondary, reached only through `manualModeRequested`
  // (an explicit "Add an agent…" click) or because there is nothing known
  // yet to list at all — CLIO is for non-technical people, and ip:port is
  // the non-default way in.
  const knownConnections = useKnownConnections();
  const managedContext = useMemo(
    () => ({ managedConnection, managedConnectionReady }),
    [managedConnection, managedConnectionReady],
  );
  const initialKnownConnection =
    knownConnections.find((connection) =>
      matchesKnownConnection(connection, settings, managedContext),
    ) ?? knownConnections[0];
  const requestedMode = searchParams.get('mode');
  const [manualModeRequested, setManualModeRequested] = useState(requestedMode === 'address');
  const [selectedKey, setSelectedKey] = useState<string | undefined>(() =>
    initialKnownConnection ? knownConnectionKey(initialKnownConnection) : undefined,
  );
  // Empty, under the example placeholder: the page's own origin or a default
  // port is not an address the person chose (spec connect-infrastructure 04).
  const [endpointDraft, setEndpointDraft] = useState('');
  const [serviceNameDraft, setServiceNameDraft] = useState('');
  const [token, setToken] = useState('');
  const [deployOpen, setDeployOpen] = useState(inTauri() && requestedMode === 'deploy');
  // The CLIO menu links here while the page may already be open, so a new
  // `mode` must still open its form or dialog without a remount.
  const [handledMode, setHandledMode] = useState(requestedMode);
  if (handledMode !== requestedMode) {
    setHandledMode(requestedMode);
    if (requestedMode === 'address') setManualModeRequested(true);
    if (requestedMode === 'deploy' && inTauri()) setDeployOpen(true);
  }
  const selectedConnection =
    (selectedKey !== undefined
      ? knownConnections.find((connection) => knownConnectionKey(connection) === selectedKey)
      : undefined) ?? (selectedKey === undefined ? initialKnownConnection : undefined);
  const activeSelectedKey = selectedConnection
    ? knownConnectionKey(selectedConnection)
    : selectedKey;
  const knownConnectionsRef = useRef(knownConnections);
  const selectedKeyRef = useRef(activeSelectedKey);
  const manualModeRef = useRef(manualModeRequested);
  useLayoutEffect(() => {
    knownConnectionsRef.current = knownConnections;
    selectedKeyRef.current = activeSelectedKey;
    manualModeRef.current = manualModeRequested;
  }, [activeSelectedKey, knownConnections, manualModeRequested]);
  const autoConnectStarted = useRef(false);
  // Mirrors `autoConnectStarted.current` as real state -- read during
  // render below (a ref must never be, see the boot-gate comment there),
  // and set alongside the ref so both flip together the one time
  // auto-connect ever dispatches.
  const [autoConnectDispatched, setAutoConnectDispatched] = useState(false);
  const connectionIntent = searchParams.get('intent');
  // An agent-served page or dev server pointed at an explicit backend URL
  // connects automatically when nothing is remembered (#739 B7).
  const servedAgent =
    recents.length === 0 && connectionIntent !== 'connect'
      ? (servedEndpoint() ?? configuredDevEndpoint())
      : undefined;
  const servedProbe = useServedEndpointProbe(servedAgent);
  const shouldConnectAutomatically =
    (recents.length > 0 || managedConnectionReady || servedProbe.pending || servedProbe.answered) &&
    connectionIntent !== 'connect';
  const waitingForManagedService = inTauri() && !credentialsReady && connectionIntent !== 'connect';
  // The step the local service last reached, to mark where it stopped if it fails.
  const liveBootStage =
    managedBackendStatus?.kind === 'starting' || managedBackendStatus?.kind === 'needs_install'
      ? managedBootStage(managedBackendStatus)
      : undefined;
  const [lastBootStage, setLastBootStage] = useState<DesktopBootStage>('checking_existing');
  if (liveBootStage && liveBootStage !== lastBootStage) setLastBootStage(liveBootStage);
  const startupMessage = useStartupMessage();
  const autoConnectTarget = useMemo<ConnectionSettings>(
    () =>
      recents.length === 0 && !managedConnectionReady && servedAgent
        ? { endpoint: servedAgent }
        : settings,
    [managedConnectionReady, recents.length, servedAgent, settings],
  );
  // Latest switch generation owned by this page; Stop or a newer surface switch
  // invalidates it immediately, even during pending persistence.
  const activeSwitchGeneration = useRef<number | undefined>(undefined);
  const cancelCurrentAttempt = useCallback(() => {
    if (activeSwitchGeneration.current !== undefined) {
      cancelSwitch(activeSwitchGeneration.current);
      activeSwitchGeneration.current = undefined;
    }
  }, [cancelSwitch]);

  const mutation = useMutation({
    mutationFn: async (candidate: ConnectionSettings) => {
      const generation = beginSwitch();
      activeSwitchGeneration.current = generation;
      const isCurrent = () => isCurrentSwitch(generation);
      let resolved: ConnectionSettings | undefined;
      try {
        const next = await resolveConnection({
          ...candidate,
          endpoint: normalizeEndpoint(candidate.endpoint),
        });
        resolved = next;
        if (!isCurrent()) return undefined;
        const repository = createRepository(next);
        const capabilities = await assertServiceOpenable(repository, next.endpoint);
        if (!isCurrent()) return undefined;
        const scope = connectionScope(next);
        const rememberedRoute = lastWorkspaceRoute(next.endpoint, scope);
        const [workspaces, sessions] = await Promise.all([
          repository.workspaces(),
          connectionCandidateSessions(repository, rememberedRoute),
        ]);
        if (!isCurrent()) return undefined;
        const target = connectionSessionTargetForRoute(rememberedRoute, workspaces, sessions);
        const recent = latestConnectionSessionTarget(workspaces, sessions);
        const workspace =
          connectionWorkspaceForRoute(rememberedRoute, workspaces) ??
          recent?.workspace ??
          workspaces[0];
        const connected = await connect(next, { switchGeneration: generation });
        if (!connected || !isCurrent()) return undefined;
        queryClient.setQueryData(
          queryKeys.capabilities(next.endpoint, scope),
          capabilities,
        );
        queryClient.setQueryData(queryKeys.key('workspaces', next.endpoint), workspaces);
        // Opening a service must never persist an unused conversation. Defer the
        // route transition while search is open, including an in-flight startup.
        // A message typed while the local service started opens a new conversation
        // only for that managed local service.
        const route =
          target &&
          !hasStartupMessage({ settings: next, managedConnection, managedConnectionReady })
            ? connectionSessionRoute(target)
            : workspace
              ? newConversationRoute(workspace.id)
              : undefined;
        return {
          generation,
          next,
          capabilities,
          sessions,
          target: target ?? workspace,
          workspaces,
          route,
        };
      } catch (error) {
        if (!isCurrent()) {
          if (isIncompleteSignInCleanupError(error)) {
            warnIncompleteSignInCleanup(resolved ?? candidate, error);
          }
          return undefined;
        }
        throw error;
      }
    },
  });
  const mutationSubmittedAtRef = useRef(mutation.submittedAt);
  useLayoutEffect(() => {
    mutationSubmittedAtRef.current = mutation.submittedAt;
  }, [mutation.submittedAt]);
  // Monotonic intent counter: any selection change, manual edit, row action,
  // retry, or new submit invalidates an in-flight Remove-and-redeploy even if
  // the user later returns to the same row.
  const redeployIntentRef = useRef(0);
  const activeRedeployAttemptRef = useRef<number | null>(null);
  const inFlightRemovalsRef = useRef<Map<string, Promise<boolean>>>(new Map());
  const removeAndRedeploy = useMutation({
    mutationFn: async (input: {
      attempt: number;
      connection: KnownConnection;
      rowKey: string;
      submittedAt: number;
      initiatedInManualMode: boolean;
      initiatedSelectedKey: string | undefined;
    }) => {
      const existing = inFlightRemovalsRef.current.get(input.rowKey);
      const pending =
        existing ??
        forget(input.connection).finally(() => {
          if (inFlightRemovalsRef.current.get(input.rowKey) === pending) {
            inFlightRemovalsRef.current.delete(input.rowKey);
          }
        });
      if (!existing) {
        inFlightRemovalsRef.current.set(input.rowKey, pending);
      }
      const removed = await pending;
      return { ...input, removed };
    },
    onSuccess: ({
      attempt,
      removed,
      rowKey,
      submittedAt,
      initiatedInManualMode,
      initiatedSelectedKey,
    }) => {
      if (activeRedeployAttemptRef.current === attempt) {
        activeRedeployAttemptRef.current = null;
      }
      if (!removed) return;
      if (redeployIntentRef.current !== attempt) {
        if (
          activeRedeployAttemptRef.current === null &&
          mutationSubmittedAtRef.current === submittedAt
        ) {
          mutation.reset();
        }
        return;
      }
      if (mutationSubmittedAtRef.current !== submittedAt) return;
      mutation.reset();
      const stillIntended = initiatedInManualMode
        ? manualModeRef.current
        : !manualModeRef.current && selectedKeyRef.current === initiatedSelectedKey;
      if (!stillIntended) return;
      setManualModeRequested(false);
      if (selectedKeyRef.current === rowKey) {
        const next = knownConnectionsRef.current.find(
          (candidate) => knownConnectionKey(candidate) !== rowKey,
        );
        setSelectedKey(next ? knownConnectionKey(next) : undefined);
      }
      setDeployOpen(true);
    },
    onError: (_error, variables) => {
      if (activeRedeployAttemptRef.current === variables.attempt) {
        activeRedeployAttemptRef.current = null;
      }
    },
  });
  const cancelRemoveAndRedeploy = () => {
    redeployIntentRef.current += 1;
    activeRedeployAttemptRef.current = null;
    removeAndRedeploy.reset();
  };
  const setup = useMutation({
    mutationFn: async (input: {
      workspaceId?: string;
      workspaceName?: string;
      rootPath?: string;
      sessionTitle: string;
    }) => {
      if (!mutation.data) throw new Error(t`Connect to the service first.`);
      const repository = createRepository(mutation.data.next);
      const workspaceId =
        input.workspaceId ??
        (
          await repository.createWorkspace({
            name: input.workspaceName ?? t`My workspace`,
            root_path: input.rootPath ?? '',
          })
        ).id;
      const session = await repository.createSession({
        workspace_id: workspaceId,
        title: input.sessionTitle,
      });
      return { session, workspaceId };
    },
    onSuccess: ({ session, workspaceId }) => {
      if (mutation.data && isCurrentSwitch(mutation.data.generation)) {
        rememberWorkspaceRoute(
          mutation.data.next.endpoint,
          workspaceId,
          session.id,
          connectionScope(mutation.data.next),
        );
        navigate(
          `/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(session.id)}`,
        );
      }
    },
  });

  const retryWaitingAttempt = useCallback(
    (candidate: ConnectionSettings) => {
      if (
        activeSwitchGeneration.current !== undefined &&
        !isCurrentSwitch(activeSwitchGeneration.current)
      ) {
        return;
      }
      mutation.mutate(candidate);
    },
    [isCurrentSwitch, mutation],
  );
  const waitingAttempt = useMemo(
    () => ({
      isError: mutation.isError,
      isPending: mutation.isPending,
      error: mutation.error,
      variables: mutation.variables,
      submittedAt: mutation.submittedAt,
      mutate: retryWaitingAttempt,
    }),
    [
      mutation.error,
      mutation.isError,
      mutation.isPending,
      mutation.submittedAt,
      mutation.variables,
      retryWaitingAttempt,
    ],
  );
  const waiting = useConnectionWaiting(waitingAttempt, knownConnections, managedContext);
  const resolvedRoute = mutation.data?.route;
  const resolvedGeneration = mutation.data?.generation;
  useEffect(() => {
    if (
      resolvedRoute &&
      !searchOpen &&
      resolvedGeneration !== undefined &&
      isCurrentSwitch(resolvedGeneration)
    ) {
      navigate(resolvedRoute, { replace: true });
    }
  }, [isCurrentSwitch, navigate, resolvedGeneration, resolvedRoute, searchOpen]);

  const markAutoConnectHandled = useCallback(() => {
    autoConnectStarted.current = true;
    setAutoConnectDispatched(true);
  }, []);

  useEffect(() => {
    if (
      autoConnectStarted.current ||
      searchOpen ||
      !credentialsReady ||
      (recents.length === 0 && !managedConnectionReady && !servedProbe.answered) ||
      connectionIntent === 'connect'
    )
      return;
    markAutoConnectHandled();
    mutation.mutate(autoConnectTarget);
  }, [
    autoConnectTarget,
    connectionIntent,
    searchOpen,
    credentialsReady,
    managedConnectionReady,
    markAutoConnectHandled,
    mutation,
    recents.length,
    servedProbe.answered,
  ]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (mutation.isPending || connectingInRow || resolvedRoute) return;
    markAutoConnectHandled();
    cancelRemoveAndRedeploy();
    const candidate: ConnectionSettings =
      !showManualForm && selectedConnection
        ? knownCandidate(selectedConnection)
        : {
            endpoint: endpointDraft,
            token: token || undefined,
            label: serviceNameDraft.trim() || undefined,
          };
    mutation.mutate(candidate);
  };

  if (waitingForManagedService) {
    return (
      <DesktopStartingShell
        startup={{ install: managedInstallProgress, stage: managedBootStage(managedBackendStatus) }}
      />
    );
  }

  // A message typed while the local service started stays in its composer when the
  // service fails: the failure and its retry show in the left bar's setup item, not
  // the address form.
  if (
    inTauri() &&
    connectionIntent !== 'connect' &&
    credentialError &&
    !managedConnectionReady &&
    startupMessage.text.trim().length > 0
  ) {
    return (
      <DesktopStartingShell
        startup={{
          stage: lastBootStage,
          failure: {
            message: credentialError,
            onConnectElsewhere: () => void navigate('/?intent=connect'),
            onRetry: restartLocalService(retryManagedService),
          },
        }}
      />
    );
  }

  const bootHold =
    shouldConnectAutomatically &&
    // `mutation.status === 'idle'` alone used to gate this, to cover the one
    // render between mount and the auto-connect effect actually dispatching
    // (avoiding a flash of the form first). But `mutation.reset()` ALSO
    // returns status to 'idle' -- "Add an agent…" and its Cancel call
    // it to clear a stale error/success from a previous attempt -- which
    // made the boot hold come BACK after the one-shot auto-connect (gated by
    // `autoConnectStarted`, see the effect above) had already settled and
    // would never fire again. Once auto-connect has been dispatched at all,
    // 'idle' no longer means "about to auto-connect" -- only `isPending` (a
    // real attempt in flight) does.
    (!credentialsReady ||
      (!autoConnectDispatched && mutation.status === 'idle') ||
      mutation.isPending ||
      // Hysteresis (#739 B1): a service still starting fails the attempt between
      // retries, and a resolved attempt renders once before navigating. Neither may
      // flash the form in between.
      (autoConnectDispatched && waiting.retrying) ||
      (Boolean(resolvedRoute) && !searchOpen));
  const attemptTarget = mutation.variables ?? autoConnectTarget;
  // Only the desktop's own agent starts on this computer; anything else is reached, not started.
  const attemptIsLocal =
    !credentialsReady ||
    ownsStartupMessage({
      settings: attemptTarget,
      managedConnection,
      managedConnectionReady,
    });
  if (bootHold && attemptIsLocal) {
    return (
      <DesktopStartingShell
        startup={{
          detail: waiting.availability?.starting ? waiting.availability.detail : undefined,
          stage: 'opening_workspace',
        }}
      />
    );
  }

  // The local service started but could not open its workspace: the typed message
  // stays in view with the reason and a retry, as when the service could not start.
  const failedAttempt = mutation.variables;
  if (
    inTauri() &&
    connectionIntent !== 'connect' &&
    attemptIsLocal &&
    mutation.error &&
    !waiting.waiting &&
    startupMessage.text.trim().length > 0
  ) {
    return (
      <DesktopStartingShell
        startup={{
          stage: 'opening_workspace',
          failure: {
            message: mutation.error.message,
            onConnectElsewhere: () => void navigate('/?intent=connect'),
            onRetry: failedAttempt ? () => mutation.mutate(failedAttempt) : undefined,
          },
        }}
      />
    );
  }

  // Connecting to an agent elsewhere shows its progress in that agent's row (spec
  // connect-infrastructure "Connecting"): one line, one action.
  const connectingTarget =
    mutation.isPending || waiting.retrying || (Boolean(resolvedRoute) && !searchOpen)
      ? mutation.variables
      : bootHold
        ? autoConnectTarget
        : undefined;
  const connectingKnown =
    connectingTarget === undefined
      ? undefined
      : knownConnections.find((connection) =>
          matchesKnownConnection(connection, connectingTarget, managedContext),
        );
  // An agent-served page with nothing remembered is connecting to its own origin.
  const connectingRow: KnownConnection | undefined =
    connectingTarget !== undefined && connectingKnown === undefined && !manualModeRequested
      ? {
          endpoint: connectingTarget.endpoint,
          label: connectingTarget.label,
          location: connectingTarget.location,
          infrastructure: connectingTarget.infrastructure,
          source: 'recent',
          availability: { state: 'checking', label: t`Connecting`, detail: t`Connecting…` },
        }
      : undefined;
  const rows = connectingRow ? [connectingRow, ...knownConnections] : knownConnections;
  const showManualForm = manualModeRequested || rows.length === 0;
  const isConnectingRow = (connection: KnownConnection) =>
    connectingTarget !== undefined &&
    (connection === connectingRow ||
      matchesKnownConnection(connection, connectingTarget, managedContext));
  const stopConnecting = () => {
    cancelCurrentAttempt();
    markAutoConnectHandled();
    cancelRemoveAndRedeploy();
    mutation.reset();
  };

  const knownMode = !showManualForm;
  const connectingInRow = knownMode && connectingTarget !== undefined;
  const emptyService =
    mutation.isSuccess &&
    mutation.data !== undefined &&
    !mutation.data.target &&
    isCurrentSwitch(mutation.data.generation);
  const canCancelManual = showManualForm && knownConnections.length > 0;
  const backToKnown = () => {
    if (mutation.isPending) cancelCurrentAttempt();
    setManualModeRequested(false);
    cancelRemoveAndRedeploy();
    mutation.reset();
  };
  const cancelManual = backToKnown;
  const showCancel = canCancelManual;
  // In the list, progress shows only in the connecting row; the manual form has no row.
  const submitLabel = showManualForm
    ? mutation.isPending
      ? t`Connecting…`
      : t({ message: 'Connect', context: 'verb' })
    : t`Open workspace`;
  // A known service that does not answer cannot be opened; its row says so and offers Retry.
  const selectedFailed =
    knownMode &&
    selectedConnection !== undefined &&
    availabilityFailed(availabilityAfterAttempt(selectedConnection, mutation, managedContext));
  // The row already carries "no answer from …", so the form does not repeat it.
  const errorShownInRow =
    selectedFailed &&
    selectedConnection !== undefined &&
    noAnswer(attemptErrorFor(selectedConnection, mutation, managedContext));
  // One persistent polite region carries connection progress; regions inserted
  // together with their text are not reliably announced.
  const connectingConnection = connectingInRow ? rows.find(isConnectingRow) : undefined;
  const progressAnnouncement = connectingConnection
    ? connectingConnection.availability.starting
      ? connectingConnection.availability.detail
      : t`Connecting to ${ph({
          name: agentIdentity(
            connectingConnection.endpoint,
            connectingConnection.label,
            connectingConnection.location,
          ).name,
        })}`
    : showManualForm && mutation.isPending
      ? t`Connecting to ${ph({ name: mutation.variables?.endpoint ?? agent })}`
      : mutation.error && waiting.waiting
        ? t`Waiting for the service to start`
        : '';
  const retryKnown = (connection: KnownConnection) => {
    markAutoConnectHandled();
    cancelRemoveAndRedeploy();
    setSelectedKey(knownConnectionKey(connection));
    void queryClient.invalidateQueries({
      queryKey: connectionAvailabilityKey(connection),
      exact: true,
    });
    mutation.mutate(knownCandidate(connection));
  };
  const goneTarget =
    mutation.error instanceof InfrastructureTargetGoneError ? mutation.variables : undefined;
  const goneEndpoint = goneTarget?.endpoint;
  const goneRow = goneTarget
    ? knownConnections.find(
        (item) =>
          item.source === 'recent' && matchesKnownConnection(item, goneTarget, managedContext),
      )
    : undefined;

  const closeLabel = t`Back to the agent list`;
  const frame = (
    <ConnectFrame
      closeLabel={closeLabel}
      footer={
        emptyService ? undefined : (
          <>
            {inTauri() ? (
              <Button
                className={buttonClass}
                onClick={() => {
                  cancelRemoveAndRedeploy();
                  setDeployOpen(true);
                }}
                type="button"
                variant="ghost"
              >
                <ServerIcon aria-hidden="true" /> {t`Deploy ${agent}`}
              </Button>
            ) : null}
            <span className="flex-1" />
            {showCancel ? (
              <Button className={buttonClass} onClick={cancelManual} type="button" variant="ghost">
                {t`Cancel`}
              </Button>
            ) : null}
            <Button
              aria-keyshortcuts={submitAria}
              className={cn(buttonClass, 'bg-clip-border')}
              disabled={
                mutation.isPending ||
                connectingInRow ||
                (knownMode && !selectedConnection) ||
                selectedFailed
              }
              form="connect-form"
              type="submit"
            >
              {submitLabel}
              {/* The sheet under 600 px drops key hints first. */}
              <span aria-hidden="true" className="inline-flex max-[599px]:hidden">
                <ShortcutKeys className="border-current/45" keys={SUBMIT_KEYS} variant="inline" />
              </span>
            </Button>
          </>
        )
      }
      icon={showManualForm ? <GlobeIcon /> : <ServerIcon />}
      onClose={canCancelManual ? backToKnown : undefined}
      title={
        emptyService
          ? t`Open ${ph({ name: brand.name })}`
          : showManualForm
            ? t`Connect by address`
            : t`Switch to`
      }
    >
      <p aria-atomic="true" aria-live="polite" className="sr-only" role="status">
        {progressAnnouncement}
      </p>
      {inTauri() ? (
        <DeployClioDialog
          knownServices={knownConnections}
          onOpenChange={setDeployOpen}
          onReady={async (candidate, signal) => {
            if (signal?.aborted) return;
            markAutoConnectHandled();
            cancelRemoveAndRedeploy();
            const onAbort = () => cancelCurrentAttempt();
            signal?.addEventListener('abort', onAbort, { once: true });
            try {
              await mutation.mutateAsync(candidate);
            } finally {
              signal?.removeEventListener('abort', onAbort);
            }
          }}
          open={deployOpen}
        />
      ) : null}
      {emptyService && mutation.data ? (
        <ConnectionEmptyService
          error={setup.error?.message}
          onCreate={(input) => setup.mutateAsync(input).then(() => undefined)}
          pending={setup.isPending}
          workspaces={mutation.data.workspaces}
        />
      ) : (
        <form
          className="flex min-w-0 flex-col gap-[13px]"
          id="connect-form"
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return;
            event.preventDefault();
            event.currentTarget.requestSubmit();
          }}
          onSubmit={submit}
        >
          {knownMode ? (
            <div className="-mx-2 flex min-w-0 flex-col" role="group" aria-label={t`Switch to`}>
              {rows.map((connection) => {
                const rowKey = knownConnectionKey(connection);
                const selected = rowKey === activeSelectedKey;
                const Icon = connectionSourceIcon(connection);
                // The CLIO menu's identity: the name leads; the address is secondary.
                const identity = agentIdentity(
                  connection.endpoint,
                  connection.label,
                  connection.location,
                );
                const name = identity.name;
                const connecting = isConnectingRow(connection);
                const availability = availabilityAfterAttempt(connection, mutation, managedContext);
                const failed = !connecting && availabilityFailed(availability);
                const connectingDetail = connection.availability.starting
                  ? connection.availability.detail
                  : t`Connecting…`;
                return (
                  <ListRow
                    className="min-h-[30px]"
                    columns={
                      <span className="flex w-[104px] shrink-0 justify-end">
                        {connecting ? null : failed ? (
                          <IconButton
                            className="z-10"
                            disabled={mutation.isPending}
                            icon={<RetryIcon aria-hidden="true" />}
                            label={t`Retry`}
                            onClick={() => retryKnown(connection)}
                            size="sm"
                            type="button"
                          />
                        ) : (
                          <ConnectionAvailabilityIndicator
                            availability={{
                              ...availability,
                              label: agentAvailabilityLabel(
                                availability,
                                matchesKnownConnection(connection, settings, managedContext),
                              ),
                            }}
                            // Above the title's row-wide click target, like the row's other controls.
                            className="relative z-10"
                            compact
                            endpoint={connection.endpoint}
                          />
                        )}
                      </span>
                    }
                    description={
                      connecting ? (
                        <span className="inline-flex max-w-full min-w-0 items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className="block size-[9px] shrink-0 rounded-full border-[1.5px] border-primary border-t-transparent motion-safe:animate-spin"
                          />
                          <span className="min-w-0 truncate">{connectingDetail}</span>
                        </span>
                      ) : failed ? (
                        <span
                          className="inline-flex max-w-full min-w-0 items-center gap-1 text-destructive-foreground"
                          data-hint={
                            availability.diagnostics
                              ? `${availability.detail}\n\n${availability.diagnostics}`
                              : availability.detail
                          }
                        >
                          <TriangleAlertIcon
                            aria-hidden="true"
                            className="size-3 shrink-0 text-destructive"
                          />
                          <span className="min-w-0 truncate">
                            {knownServiceFailure(connection, availability, mutation, managedContext)}
                          </span>
                        </span>
                      ) : (
                        identity.address
                      )
                    }
                    icon={<Icon />}
                    key={rowKey}
                    layout="stacked"
                    primaryAction={
                      connecting ? (
                        <span className="relative z-10">
                          <IconButton
                            icon={<CloseIcon aria-hidden="true" />}
                            label={t`Stop connecting`}
                            onClick={stopConnecting}
                            size="sm"
                            type="button"
                          />
                        </span>
                      ) : (
                        <span className="relative z-10">
                          <KnownServiceActions
                            canForget={connection.source === 'recent'}
                            known={knownConnections}
                            name={name}
                            onActionOpen={cancelRemoveAndRedeploy}
                            onForget={async () => {
                              const removed = await forget(connection);
                              if (!removed) return;
                              if (
                                mutation.isError &&
                                mutation.variables &&
                                matchesKnownConnection(
                                  connection,
                                  mutation.variables,
                                  managedContext,
                                )
                              ) {
                                cancelRemoveAndRedeploy();
                                mutation.reset();
                              }
                              if (selectedKeyRef.current === rowKey) {
                                const next = knownConnectionsRef.current.find(
                                  (candidate) => knownConnectionKey(candidate) !== rowKey,
                                );
                                if (next) setSelectedKey(knownConnectionKey(next));
                                else {
                                  setSelectedKey(undefined);
                                  setManualModeRequested(true);
                                }
                              }
                            }}
                            onRename={(label) => rename(connection, label)}
                            service={connection}
                          />
                        </span>
                      )
                    }
                    selected={selected}
                    selectedTone="accent"
                    title={
                      <button
                        aria-pressed={selected}
                        className="text-left outline-none after:absolute after:inset-0 after:rounded-[6px] focus-visible:after:ring-1 focus-visible:after:ring-ring focus-visible:after:ring-inset"
                        onClick={() => {
                          cancelRemoveAndRedeploy();
                          setSelectedKey(rowKey);
                        }}
                        type="button"
                      >
                        {name}
                      </button>
                    }
                  />
                );
              })}
              <SavedHostsCheck />
              <button
                className="flex min-h-[30px] items-center gap-2.5 rounded-[6px] px-2 text-left text-menu text-accent-foreground outline-none hover:bg-hover focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
                onClick={() => {
                  cancelCurrentAttempt();
                  markAutoConnectHandled();
                  setManualModeRequested(true);
                  setEndpointDraft('');
                  setServiceNameDraft('');
                  setToken('');
                  cancelRemoveAndRedeploy();
                  mutation.reset();
                }}
                type="button"
              >
                <AddIcon aria-hidden="true" className="size-4" />
                {t`Add an agent…`}
              </button>
            </div>
          ) : (
            <ConnectAddressFields
              endpoint={endpointDraft}
              name={serviceNameDraft}
              onEndpointChange={(value) => {
                cancelRemoveAndRedeploy();
                setEndpointDraft(value);
              }}
              onNameChange={(value) => {
                cancelRemoveAndRedeploy();
                setServiceNameDraft(value);
              }}
              onTokenChange={(value) => {
                cancelRemoveAndRedeploy();
                setToken(value);
              }}
              token={token}
            />
          )}

          {mutation.error && waiting.waiting && !connectingInRow ? (
            <ConnectionWaitingNotice availability={waiting.availability} />
          ) : null}
          {mutation.error && !waiting.waiting && !errorShownInRow && !connectingInRow ? (
            <>
              <ConnectErrorLine
                error={mutation.error}
                onRetry={
                  mutation.variables
                    ? () => {
                        cancelRemoveAndRedeploy();
                        mutation.mutate(mutation.variables);
                      }
                    : undefined
                }
                recovery={
                  goneRow ? (
                    <Button
                      disabled={removeAndRedeploy.isPending}
                      onClick={() => {
                        const attempt = ++redeployIntentRef.current;
                        activeRedeployAttemptRef.current = attempt;
                        removeAndRedeploy.mutate({
                          attempt,
                          connection: goneRow,
                          rowKey: knownConnectionKey(goneRow),
                          submittedAt: mutation.submittedAt,
                          initiatedInManualMode: manualModeRequested,
                          initiatedSelectedKey: selectedKeyRef.current,
                        });
                      }}
                      size="compact"
                      type="button"
                      variant="outline"
                    >
                      {removeAndRedeploy.isPending ? t`Removing…` : t`Remove and redeploy`}
                    </Button>
                  ) : goneEndpoint && inTauri() ? (
                    <Button
                      onClick={() => {
                        cancelRemoveAndRedeploy();
                        mutation.reset();
                        setManualModeRequested(false);
                        setDeployOpen(true);
                      }}
                      size="compact"
                      type="button"
                      variant="outline"
                    >
                      {t`Deploy ${agent}`}
                    </Button>
                  ) : undefined
                }
                // A failed row already reads "Can't connect"; the line adds only the reason.
                title={selectedFailed ? undefined : t`Can't connect`}
                tokenSent={Boolean(mutation.variables?.token)}
              />
              {removeAndRedeploy.error ? (
                <p className="text-xs text-destructive" role="alert">
                  {safeConnectionRemovalError(
                    removeAndRedeploy.error,
                    t`Could not remove ${ph({
                      target:
                        mutation.variables?.label?.trim() ||
                        mutation.variables?.endpoint ||
                        agent,
                    })}`,
                  )}
                </p>
              ) : null}
            </>
          ) : null}
          {!mutation.error && credentialError ? (
            <ConnectErrorLine
              error={new Error(credentialError)}
              onRetry={
                retryManagedService
                  ? () => {
                      void retryManagedService().catch((error: unknown) => {
                        console.error('Could not restart the local service', error);
                      });
                    }
                  : undefined
              }
              title={
                managedBackendStatus?.kind === 'auth_unavailable'
                  ? t`Can't sign in to the running ${agent}`
                  : t`Local ${agent} could not start`
              }
            />
          ) : null}
        </form>
      )}
    </ConnectFrame>
  );

  return (
    <main className="relative h-full min-h-0 overflow-y-auto bg-background text-foreground">
      <div className="mx-auto flex min-h-full w-full max-w-[492px] flex-col justify-center gap-4 px-4 py-14">
        <p className="flex items-center gap-2 font-heading text-h3 font-semibold">
          <BrandIcon className="size-[22px] shrink-0 text-primary" />
          {brand.name}
        </p>
        {frame}
      </div>
    </main>
  );
}

const buttonClass = 'h-[30px] rounded-[6px] px-3 text-menu font-medium';
const SUBMIT_KEYS = ['Ctrl+Enter'] as const;
