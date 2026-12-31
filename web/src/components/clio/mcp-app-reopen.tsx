import {
  MCP_APP_RETRYABLE_REOPEN_REASONS,
  type ClioRepository,
  type ClosedViewRecord,
  type McpAppReopenedView,
  type McpAppSavedCall,
} from '@clio/core/v3';
import { AlertTriangleIcon, PanelsTopLeftIcon } from 'lucide-react';
import { RetryIcon } from '@clio/view-kit/react/icon-vocabulary';
import { splitTrailingErrorCode } from '@/lib/trailing-error-code';
import { vocab } from '@/lib/brand-vocabulary';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@clio/view-kit/react/alert';
import { Button } from '@clio/view-kit/react/button';
import { useRepository } from '@/hooks/use-repository';
import { ClosedViewCard } from './closed-view-card';
import { McpAppCard } from './mcp-app-card';
import type { McpAppBlockFields } from './mcp-app-host-hooks';
import {
  findReplacementMcpApp,
  markMcpAppEnded,
  mcpAppIdentity,
  mcpAppLabel,
  noteMcpApp,
  openMcpAppInTab,
  standInForCard,
  useMcpAppClosedView,
  useMcpAppCloseReason,
  useMcpAppLiveSetStore,
  useMcpAppPresence,
} from './mcp-app-live-set';
import {
  formatArguments,
  replaceReopenedMcpApp,
  setReopenedMcpApp,
  useMcpAppHeld,
  useReopenedMcpApp,
} from './mcp-app-reopen-store';
import { McpAppTabPanel } from './mcp-app-tab-panel';
import { mcpAppTab, type McpAppTabTarget, type WorkbenchTab } from './workbench-shared';
import { ph, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';

type ReopenClient = Pick<ClioRepository, 'reopenMcpApp'> &
  Partial<Pick<ClioRepository, 'closedMcpApp'>>;

function McpAppPending({ label }: { label?: string }) {
  return (
    <div
      aria-busy="true"
      className="flex min-h-10 items-center rounded-lg border bg-muted/20 px-3 text-sm text-muted-foreground"
    >
      {label ? t`Checking ${ph({ name: label })}…` : t`Checking interactive view…`}
    </div>
  );
}

type ReopenState =
  | { phase: 'idle' }
  | { phase: 'reopening' }
  | { phase: 'failed'; reason: string; detail: string; savedCall: McpAppSavedCall | null };

export interface McpAppReopenLineProps {
  appInstanceId: string;
  /** Replay at once instead of waiting for the person (a restored tab on first focus). */
  autoReopen?: boolean;
  /** Capability token for reading the closed-view record & kept frames when ended. */
  dataRef?: string;
  /** The App's name (its tool's title); the tool's name when absent. */
  label?: string;
  /** Called when a fetched closed-view record resolves (e.g. restored tab discovering `replaced`). */
  onClosedView?: (record: ClosedViewRecord) => void;
  onReopened: (view: McpAppReopenedView, savedCall: McpAppSavedCall | null) => void;
  repository: ReopenClient;
  sessionId: string;
  sourceServer: string;
  toolName: string;
}

/**
 * A closed view's line, with Reopen (plan MA19). When the backend kept a typed
 * closed-view record (and optional frames), renders the shared ClosedViewCard
 * instead of a bare closed row.
 */
export function McpAppReopenLine(props: McpAppReopenLineProps) {
  const { appInstanceId, autoReopen, dataRef, onClosedView, onReopened, repository, sessionId } =
    props;
  const [state, setState] = useState<ReopenState>({ phase: 'idle' });
  const streamedClosedView = useMcpAppClosedView(appInstanceId);
  const closeReason = useMcpAppCloseReason(appInstanceId);
  const fetchKey = `${sessionId}\n${appInstanceId}\n${dataRef ?? ''}`;
  const [fetched, setFetched] = useState<{ key: string; record?: ClosedViewRecord } | undefined>(
    undefined,
  );
  const needsClosedFetch = Boolean(!streamedClosedView && dataRef && repository.closedMcpApp);
  const closedViewSettled = !needsClosedFetch || fetched?.key === fetchKey;
  const closedView =
    streamedClosedView ?? (fetched?.key === fetchKey ? fetched.record : undefined);
  useEffect(() => {
    if (!needsClosedFetch || !dataRef || !repository.closedMcpApp) return;
    let active = true;
    const controller = new AbortController();
    void repository
      .closedMcpApp({ sessionId, appInstanceId, dataRef }, controller.signal)
      .then((record) => {
        if (!active) return;
        setFetched({ key: fetchKey, record });
        onClosedView?.(record);
      })
      .catch(() => {
        if (active && !controller.signal.aborted) setFetched({ key: fetchKey, record: undefined });
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [appInstanceId, dataRef, fetchKey, needsClosedFetch, onClosedView, repository, sessionId]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const reopen = useCallback(() => {
    setState({ phase: 'reopening' });
    void repository
      .reopenMcpApp(sessionId, appInstanceId)
      .then((result) => {
        if (!mounted.current) return;
        if (result.ok) {
          setState({ phase: 'idle' });
          onReopened(result.view, result.savedCall);
        } else {
          setState({
            phase: 'failed',
            reason: result.reason,
            detail: result.detail,
            savedCall: result.savedCall,
          });
        }
      })
      .catch((thrown: unknown) => {
        if (!mounted.current) return;
        setState({
          phase: 'failed',
          reason: 'request_failed',
          detail: thrown instanceof Error ? thrown.message : t`${ph({ agent: vocab.agent })} could not be reached.`,
          savedCall: null,
        });
      });
  }, [appInstanceId, onReopened, repository, sessionId]);
  const effectiveReason = closedView?.reason ?? closeReason;
  const cannotReopen =
    closedView?.can_reopen === false ||
    effectiveReason === 'run_ended' ||
    effectiveReason === 'replaced';
  const started = useRef(false);
  useEffect(() => {
    if (!autoReopen || !closedViewSettled || cannotReopen || closedView || started.current) return;
    started.current = true;
    reopen();
  }, [autoReopen, cannotReopen, closedView, closedViewSettled, reopen]);

  const displayName =
    props.label || props.toolName || props.sourceServer || 'interactive_tool';
  if (autoReopen && !closedViewSettled) {
    return <McpAppPending label={displayName} />;
  }
  if (closedView) {
    return <ClosedViewCard fallbackName={displayName} record={closedView} />;
  }
  if (cannotReopen && state.phase === 'idle') {
    return (
      <div
        className="flex min-h-10 flex-wrap items-center gap-2 rounded-lg border bg-muted/20 px-3 py-1.5 text-sm"
        data-mcp-app-reopen={appInstanceId}
        data-reopen-reason={effectiveReason}
      >
        <PanelsTopLeftIcon aria-hidden="true" className="size-4" />
        <span className="min-w-0 flex-1 truncate text-foreground/85">{displayName}</span>
        <span aria-live="polite" className="shrink-0 text-xs text-muted-foreground">
          {effectiveReason === 'run_ended'
            ? t`Run finished; this view is no longer active`
            : t`This interactive view is no longer running`}
        </span>
      </div>
    );
  }
  if (state.phase === 'failed') {
    const failure = splitTrailingErrorCode(state.detail);
    const retryable =
      state.reason === 'request_failed' || MCP_APP_RETRYABLE_REOPEN_REASONS.has(state.reason);
    return (
      <Alert data-mcp-app-reopen={appInstanceId} data-reopen-reason={state.reason}>
        <AlertTriangleIcon aria-hidden="true" />
        <AlertTitle>{t`Could not reopen ${displayName}`}</AlertTitle>
        <AlertDescription className="grid gap-2">
          <p>{failure.sentence}</p>
          {state.savedCall ? <SavedCallLine call={state.savedCall} /> : null}
          {failure.code ? (
            <p className="text-xs text-muted-foreground">
              <Trans>
                Technical details: <span className="font-mono">{failure.code}</span>
              </Trans>
            </p>
          ) : null}
          {retryable ? (
            <Button className="justify-self-start" onClick={reopen} size="sm" variant="outline">
              <RetryIcon aria-hidden="true" />
              {t`Retry`}
            </Button>
          ) : null}
        </AlertDescription>
      </Alert>
    );
  }
  const reopening = state.phase === 'reopening';
  return (
    <div
      className="flex min-h-10 flex-wrap items-center gap-2 rounded-lg border bg-muted/20 px-3 py-1.5 text-sm"
      data-mcp-app-reopen={appInstanceId}
    >
      <PanelsTopLeftIcon aria-hidden="true" className="size-4" />
      <span className="min-w-0 flex-1 truncate text-foreground/85">{displayName}</span>
      <span aria-live="polite" className="shrink-0 text-xs text-muted-foreground">
        {reopening ? t`Reopening` : t`View closed`}
      </span>
      <Button disabled={reopening} onClick={reopen} size="sm" variant="outline">
        <RetryIcon aria-hidden="true" />
        {t({ message: 'Reopen', context: 'verb' })}
      </Button>
    </div>
  );
}

/** The saved call, as the person can read it: service, tool and arguments. */
export function SavedCallLine({ call }: { call: McpAppSavedCall }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5 text-xs">
      <dt className="text-muted-foreground">{t`Saved call`}</dt>
      <dd className="min-w-0 break-words">
        {t`${ph({ tool: call.label || call.tool })} from ${ph({ server: call.server })}`}
      </dd>
      <dt className="text-muted-foreground">{t({ message: 'With', context: 'saved call arguments' })}</dt>
      <dd className="min-w-0 font-mono break-words">{formatArguments(call)}</dd>
    </dl>
  );
}

function viewTarget(view: McpAppReopenedView, sessionId: string, title?: string): McpAppTabTarget {
  return {
    label: mcpAppLabel(view.toolName, view.sourceServer, title),
    appInstanceId: view.appInstanceId,
    dataRef: view.dataRef,
    sessionId,
    resourceUri: view.resourceUri,
    sourceServer: view.sourceServer,
    toolName: view.toolName,
  };
}

/**
 * A transcript card for one MCP App, with reopening (MA19). The card shows the
 * view it reopened when it has one, else its own. A view CLIO no longer holds,
 * or an older card the live set closed, is the line that reopens it.
 */
export function McpAppReopenableCard({
  block,
  repository,
  sessionId,
}: {
  block: McpAppBlockFields;
  repository?: ClioRepository;
  sessionId?: string;
}) {
  const session = sessionId ?? '';
  const reopened = useReopenedMcpApp(session, block.app_instance_id);
  const effective = useMemo<McpAppBlockFields>(
    () =>
      reopened
        ? {
            ...block,
            app_instance_id: reopened.appInstanceId,
            data_ref: reopened.dataRef,
            resource_uri: reopened.resourceUri,
            source_server: reopened.sourceServer,
            tool_name: reopened.toolName,
          }
        : block,
    [block, reopened],
  );
  // After a reload the live set knows the reopened view only by its own id: tie it to this card.
  useEffect(() => {
    if (reopened) standInForCard(reopened.appInstanceId, block.app_instance_id);
  });
  const { placement, latest } = useMcpAppPresence(effective.app_instance_id, session);
  // Only the conversation's latest App lives inline (MA5): a reopened view mounts in its card
  // only when that card is the latest. One reopened from an older card lives in its tab.
  const cardLatest = useMcpAppLiveSetStore((state) =>
    [undefined, block.app_instance_id].includes(state.latest[session]),
  );
  const wantsFrame = placement === 'inline' && (latest || (Boolean(reopened) && cardLatest));
  const held = useMcpAppHeld(
    repository,
    session,
    effective.app_instance_id,
    effective.data_ref,
    wantsFrame && Boolean(repository && sessionId),
  );
  useEffect(() => {
    if (held === false) markMcpAppEnded(effective.app_instance_id);
  }, [effective.app_instance_id, held]);
  const onReopened = useCallback(
    (view: McpAppReopenedView) => {
      const target = viewTarget(view, session, block.title);
      setReopenedMcpApp(session, block.app_instance_id, view);
      noteMcpApp(target, repository);
      standInForCard(view.appInstanceId, block.app_instance_id);
      const latestCard = useMcpAppLiveSetStore.getState().latest[session];
      const older = latestCard !== undefined && latestCard !== block.app_instance_id;
      // An older card has no live inline place (MA5), so its view opens in its tab (MA7).
      if (view.displayMode === 'fullscreen' || older) openMcpAppInTab(target, repository);
    },
    [block.app_instance_id, block.title, repository, session],
  );

  if (!repository || !sessionId) {
    return <McpAppCard block={block} repository={repository} sessionId={sessionId} />;
  }
  const closed = placement === 'ended' || held === false || (placement === 'inline' && !wantsFrame);
  if (closed) {
    return (
      <McpAppReopenLine
        // The newest view this card showed: its saved call holds the mode it was last in.
        appInstanceId={reopened?.appInstanceId ?? block.app_instance_id}
        dataRef={effective.data_ref}
        label={mcpAppLabel(block.tool_name, block.source_server, block.title)}
        onReopened={onReopened}
        repository={repository}
        sessionId={sessionId}
        sourceServer={block.source_server}
        toolName={block.tool_name}
      />
    );
  }
  if (wantsFrame && held === undefined) {
    return <McpAppPending label={mcpAppLabel(block.tool_name, block.source_server, block.title)} />;
  }
  return (
    <McpAppCard
      block={effective}
      reopened={Boolean(reopened)}
      repository={repository}
      sessionId={sessionId}
    />
  );
}

/**
 * An App tab (MA1) that may have been restored after CLIO restarted (MA19).
 * While CLIO holds the view it is the ordinary tab panel. A restored tab whose
 * view CLIO no longer holds replays its saved call the first time it is shown,
 * then becomes the fresh view's tab; a failed replay stays in the tab with the
 * reason, the saved call and Retry.
 */
export function McpAppRestoringTab({
  onReplaceTab,
  target,
}: {
  onReplaceTab: (tabId: string, replacement: WorkbenchTab) => void;
  target: McpAppTabTarget;
}) {
  const repository = useRepository();
  const gone = useMcpAppLiveSetStore((state) => state.apps[target.appInstanceId]?.gone === true);
  const closeReason = useMcpAppCloseReason(target.appInstanceId);
  const streamedClosedView = useMcpAppClosedView(target.appInstanceId);
  const [fetchedClosedView, setFetchedClosedView] = useState<ClosedViewRecord | undefined>(
    undefined,
  );
  const closedView = streamedClosedView ?? fetchedClosedView;
  const effectiveReason = closedView?.reason ?? closeReason;
  const isReplaced = effectiveReason === 'replaced';
  const cannotReopen =
    closedView?.can_reopen === false || effectiveReason === 'run_ended' || isReplaced;
  const replacement = useMcpAppLiveSetStore((state) =>
    isReplaced
      ? findReplacementMcpApp(state, target.sessionId, target.appInstanceId, target.sourceServer)
      : undefined,
  );
  const held = useMcpAppHeld(
    repository,
    target.sessionId,
    target.appInstanceId,
    target.dataRef,
    true,
  );
  const [shown, setShown] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  const movedToReplacement = useRef(false);
  // On `reason="replaced"`, move this tab to the replacement view rather than staying on a dead id.
  useEffect(() => {
    if (!isReplaced || !replacement || movedToReplacement.current) return;
    movedToReplacement.current = true;
    const next: McpAppTabTarget = {
      label: replacement.label,
      appInstanceId: replacement.appInstanceId,
      dataRef: replacement.dataRef,
      sessionId: replacement.sessionId,
      resourceUri: replacement.resourceUri,
      sourceServer: replacement.sourceServer,
      toolName: replacement.toolName,
    };
    const entry = noteMcpApp(next, repository, 'tab');
    if (entry.placement === 'inline') {
      useMcpAppLiveSetStore.setState((state) => ({
        apps: { ...state.apps, [next.appInstanceId]: { ...entry, placement: 'tab' } },
      }));
      void repository
        .setMcpAppDisplayMode(mcpAppIdentity(next), 'fullscreen')
        .catch(() => undefined);
    }
    onReplaceTab(`mcp-app:${target.appInstanceId}`, mcpAppTab(next));
  }, [isReplaced, onReplaceTab, replacement, repository, target.appInstanceId]);
  // The view's place is this tab even before it replays, so its card shows the in-tab row.
  useEffect(() => {
    if (held !== false || isReplaced) return;
    const entry = noteMcpApp(target, repository, 'tab');
    if (entry.placement === 'inline') {
      useMcpAppLiveSetStore.setState((state) => ({
        apps: { ...state.apps, [target.appInstanceId]: { ...entry, placement: 'tab' } },
      }));
    }
  }, [held, isReplaced, repository, target]);
  useEffect(() => {
    const element = frame.current;
    if (!element || shown) return;
    // A hidden tab panel is `display: none`, so it has no size until it is first shown.
    const observer = new ResizeObserver(() => {
      if (element.clientWidth > 0) setShown(true);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [shown]);
  const onReopened = useCallback(
    (view: McpAppReopenedView) => {
      const next = viewTarget(view, target.sessionId);
      next.label = target.label;
      replaceReopenedMcpApp(target.sessionId, target.appInstanceId, view);
      markMcpAppEnded(target.appInstanceId);
      noteMcpApp(next, repository, 'tab');
      const card = useMcpAppLiveSetStore.getState().apps[target.appInstanceId]?.card;
      standInForCard(view.appInstanceId, card ?? target.appInstanceId);
      onReplaceTab(`mcp-app:${target.appInstanceId}`, mcpAppTab(next));
    },
    [onReplaceTab, repository, target],
  );

  if (held === true && !gone) return <McpAppTabPanel target={target} />;
  return (
    <div className="grid h-full min-h-0 content-start p-4" ref={frame}>
      {held === undefined || (isReplaced && replacement) ? (
        <McpAppPending />
      ) : (
        <McpAppReopenLine
          appInstanceId={target.appInstanceId}
          autoReopen={shown && !gone && !cannotReopen}
          dataRef={target.dataRef}
          label={target.label}
          onClosedView={setFetchedClosedView}
          onReopened={onReopened}
          repository={repository}
          sessionId={target.sessionId}
          sourceServer={target.sourceServer}
          toolName={target.toolName}
        />
      )}
    </div>
  );
}
