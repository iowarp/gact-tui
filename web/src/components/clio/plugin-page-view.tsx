import type { A2uiClientAction } from '@a2ui/web_core/v0_9';
import {
  TransportError,
  type A2uiActionReply,
  type PendingInteraction,
  type PendingInteractionResponse,
  type PluginPage,
} from '@clio/core/v3';
import { type QueryClient, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangleIcon } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { localizedPluginPageTitle } from '@/lib/a2ui/plugin-pages';
import { isPendingInteractionEvent } from '@/hooks/use-session-live-stream';
import { invalidatePluginPages } from '@/lib/a2ui/plugin-pages';
import { A2uiAwaitingApprovalProvider } from '@/lib/a2ui/awaiting-approval';
import { A2uiPageAsksProvider } from '@clio/view-kit/a2ui/page-asks';
import { connectionIsLocal } from '@/lib/connection';
import { explicitRetryAfterMs, startupRetryAfterMs } from '@/lib/connection-attempt';
import { abortableDelay } from '@/lib/streaming/reconnect';
import { useLinkBrowserHost } from '@/lib/open-link';
import {
  cancelPluginPageOpen,
  dispatchPluginTabFrame,
  openPluginPage,
  pluginsUpdatedByFrame,
  releasePluginPage,
  rereadPluginPages,
  seedPluginPage,
  usePluginPageState,
} from '@/lib/a2ui/plugin-tab-store';
import {
  readStoredPluginPage,
  storePluginPage,
  type StoredPluginPage,
} from '@/lib/a2ui/plugin-page-snapshot';
import {
  a2uiCapabilitiesQueryKey,
  a2uiCatalogsQueryKey,
  invalidateA2uiSessionCatalogs,
  renegotiateA2uiSessionCapabilities,
  useA2uiCatalogRegistry,
  useA2uiSessionRegistry,
} from '@/lib/a2ui/processor-store';
import { serverSurfaceReason } from '@/lib/a2ui/server-surface';
import {
  dispatchServerSurfaceRefusalFrame,
  useServerSurfaceRefusals,
} from '@/lib/a2ui/server-surface-refusals';
import { connectionScope } from '@/lib/connection-scope';
import { RetryIcon } from '@clio/view-kit/react/icon-vocabulary';
import { useConnectionSettings } from '@/providers/connection-provider';
import { tourAnchor } from '@/lib/school/anchors';
import { usePracticeLayer } from '@/lib/school/practice/practice-layer-context';
import { ClioA2UISurface } from './a2ui-surface';
import {
  dispatchA2uiVisualRequestFrame,
  notifyA2uiViewersReconnected,
} from './a2ui-viewer-reporter';
import { ClioPendingInteractions } from './pending-interactions';
import { PluginOpenWaitingLine, PluginOpenWaitingState } from './plugin-open-waiting';
import { PluginLeftBarPage } from './plugin-view/plugin-page-tab';
import { PluginOpenSteps } from './plugin-open-steps';
import { PluginPageBrowser } from './plugin-page-browser';
import { RingSpinner } from '@clio/view-kit/react/ring-spinner';
import { StateView } from '@clio/view-kit/react/state-view';
import { SettingsSectionHeading } from './settings-section-heading';
import { ServerSurfaceRefusalRow } from './server-surface-refusal-row';
import { ph, t } from '@lingui/core/macro';

/** After a dropped stream, wait this long before listening again. Unit: ms. */
const RECONNECT_MS = 2_000;
/** A live view is stored this long after it last changed, so a burst of updates writes once. Unit: ms. */
const STORE_DELAY_MS = 500;

/**
 * Follows a page's context while the page shows: its surfaces' `plugin_page.*`
 * events, the views CLIO refused, and the questions and consent its server
 * asks. The replay is bounded, so a reconnect or a gap reads the page again.
 */
function usePluginPageStream(contextSessionId: string | undefined) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  useEffect(() => {
    if (!contextSessionId) return;
    const controller = new AbortController();
    const interactionsKey = [
      'plugin-page-interactions',
      scope,
      contextSessionId,
    ];
    const listen = async () => {
      let cursor: string | undefined;
      let first = true;
      while (!controller.signal.aborted) {
        let lastError: unknown;
        try {
          if (!first) {
            rereadPluginPages(scope);
            notifyA2uiViewersReconnected();
            renegotiateA2uiSessionCapabilities(queryClient, scope, contextSessionId);
          }
          first = false;
          for await (const frame of repository.stream(
            { connection_id: 'active', session_id: contextSessionId },
            cursor,
            controller.signal,
          )) {
            if (frame.cursor) cursor = frame.cursor;
            dispatchPluginTabFrame(frame, contextSessionId, scope);
            dispatchServerSurfaceRefusalFrame(frame, contextSessionId);
            dispatchA2uiVisualRequestFrame(frame);
            if (frame.eventName === 'stream.gap') {
              rereadPluginPages(scope);
              notifyA2uiViewersReconnected();
              renegotiateA2uiSessionCapabilities(queryClient, scope, contextSessionId);
            }
            if (pluginsUpdatedByFrame(frame)) {
              invalidatePluginPages(queryClient, scope);
              invalidateA2uiSessionCatalogs(queryClient, scope, contextSessionId);
            }
            if (frame.eventName && isPendingInteractionEvent(frame.eventName))
              void queryClient.invalidateQueries({ queryKey: interactionsKey });
          }
        } catch (error) {
          if (controller.signal.aborted) break;
          lastError = error;
          // A dropped stream reconnects below.
        }
        if (controller.signal.aborted) break;
        await abortableDelay(
          controller,
          startupRetryAfterMs(lastError) ??
            Math.max(RECONNECT_MS, explicitRetryAfterMs(lastError) ?? 0),
        );
      }
    };
    void listen();
    return () => controller.abort();
  }, [contextSessionId, queryClient, repository, scope]);
}

/**
 * The context's stored catalog reads, entered as already stale so the live
 * reads still run. A read that already answered is kept.
 */
function seedStoredCatalogs(
  queryClient: QueryClient,
  scope: string,
  stored: StoredPluginPage,
): void {
  const context = stored.contextSessionId;
  if (!context) return;
  const seeds: [readonly string[], unknown][] = [
    [a2uiCatalogsQueryKey(scope, context), stored.catalogs],
    [a2uiCapabilitiesQueryKey(scope, context), stored.capabilities],
  ];
  for (const [key, data] of seeds) {
    if (data === undefined || queryClient.getQueryData(key) !== undefined) continue;
    queryClient.setQueryData(key, data, { updatedAt: 0 });
  }
}

/** A plugin's page in the left bar: a page of its own, or the surfaces its server sends. */
export function PluginPageView(props: Parameters<typeof PluginSurfacesPage>[0]) {
  return props.page.content === 'page' ? (
    <PluginLeftBarPage page={props.page} />
  ) : (
    <PluginSurfacesPage {...props} />
  );
}

/**
 * A plugin's page of surfaces in the main area (its left-bar entry): those its
 * server sends for the page, full width, with the questions and consent the
 * server asks shown on the page. Any plugin can offer one; the content is the
 * plugin's. Actions go back to the server through the page.
 */
function PluginSurfacesPage({
  page,
  keepOpen = false,
  onActionCompleted,
  embedded = false,
}: {
  page: PluginPage;
  /** When the parent owns the page's lifecycle (e.g. ComputePageView), don't release on unmount. */
  keepOpen?: boolean;
  /** Called after a remote A2UI action on this page finishes without a tool error. */
  onActionCompleted?: (action: A2uiClientAction, reply: A2uiActionReply) => void;
  /** Hide the outer page title when embedded inside a host page that owns the header. */
  embedded?: boolean;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const inPractice = usePracticeLayer();
  const pageId = page.id;
  const scope = connectionScope(settings);
  const state = usePluginPageState(pageId, scope);
  const reopen = useCallback(
    () => void openPluginPage(repository, pageId, { scope }),
    [repository, pageId, scope],
  );
  const retry = useCallback(
    () => void openPluginPage(repository, pageId, { retry: true, scope }),
    [repository, pageId, scope],
  );
  const cancel = useCallback(() => cancelPluginPageOpen(pageId, scope), [pageId, scope]);
  const needsRead = !state || state.stale;
  // Before the first paint: the last stored view shows while the live read runs.
  useLayoutEffect(() => {
    if (!needsRead) return;
    if (!inPractice) {
      const stored = readStoredPluginPage(scope, pageId);
      if (stored) {
        seedPluginPage(pageId, stored, scope);
        seedStoredCatalogs(queryClient, scope, stored);
      }
    }
    reopen();
  }, [inPractice, needsRead, reopen, scope, pageId, queryClient]);
  // Each live view is kept for the next open.
  useEffect(() => {
    if (
      inPractice ||
      !state ||
      state.stored ||
      state.status !== 'ready' ||
      state.surfaces.length === 0
    )
      return;
    const timer = window.setTimeout(() => {
      const context = state.contextSessionId;
      storePluginPage(scope, pageId, {
        surfaces: state.surfaces,
        owner: state.owner,
        contextSessionId: context,
        catalogs: context
          ? queryClient.getQueryData(a2uiCatalogsQueryKey(scope, context))
          : undefined,
        capabilities: context
          ? queryClient.getQueryData(a2uiCapabilitiesQueryKey(scope, context))
          : undefined,
      });
    }, STORE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [inPractice, state, scope, pageId, queryClient]);
  // The page's surfaces and watch end when it leaves the screen, unless the parent keeps it open.
  useEffect(() => {
    if (keepOpen) return;
    return () => releasePluginPage(pageId, scope);
  }, [keepOpen, pageId, scope]);
  const contextSessionId = state?.contextSessionId ?? page.context_session_id ?? undefined;
  usePluginPageStream(contextSessionId);
  // Links open in the Browser sheet beside the page; it has no tabs for a new-tab click.
  useLinkBrowserHost(repository, contextSessionId, {
    tabs: false,
    localAgent: connectionIsLocal(settings),
  });
  // The first open created the context: read the list again so the page's requests route here.
  const contextIsNew = Boolean(state?.contextSessionId) && !page.context_session_id;
  useEffect(() => {
    if (contextIsNew) invalidatePluginPages(queryClient, scope);
  }, [contextIsNew, queryClient, scope]);
  // The page is its context's only view, so it owns that context's catalogs.
  useA2uiSessionRegistry(contextSessionId ? [contextSessionId] : [], {
    negotiateIds: contextSessionId ? [contextSessionId] : [],
  });
  // A cached read can predate a plugin update made while the page was away.
  useEffect(() => {
    if (contextSessionId) invalidateA2uiSessionCatalogs(queryClient, scope, contextSessionId);
  }, [contextSessionId, queryClient, scope]);
  const catalogRegistry = useA2uiCatalogRegistry(contextSessionId ?? '');
  const refusals = useServerSurfaceRefusals(contextSessionId);
  const interactionsKey = ['plugin-page-interactions', connectionScope(settings), contextSessionId];
  const interactions = useQuery({
    queryKey: interactionsKey,
    queryFn: ({ signal }) =>
      repository.pendingInteractionProjection(contextSessionId!, true, signal),
    enabled: Boolean(contextSessionId),
    retry: false,
  });
  const respond = useCallback(
    async (interaction: PendingInteraction, response: PendingInteractionResponse) => {
      if (!contextSessionId) return;
      try {
        await repository.respondInteraction(contextSessionId, interaction.id, response);
      } finally {
        void queryClient.invalidateQueries({ queryKey: interactionsKey });
      }
    },
    // The key is rebuilt from these each render.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [contextSessionId, queryClient, repository, settings],
  );
  const { captureOrigin, canApplyLiveUi } = useConnectionActionOrigin();
  const onRemoteAction = useCallback(
    async (message: { version: string; action: A2uiClientAction }) => {
      const origin = captureOrigin();
      try {
        const reply = await repository.pluginPageAction(pageId, message);
        if (reply.outcome !== 'tool_error') onActionCompleted?.(message.action, reply);
        return reply;
      } catch (error) {
        // The service forgot the page (it restarted): read it again.
        if (
          error instanceof TransportError &&
          error.code === 'plugin_page_not_open' &&
          canApplyLiveUi(origin)
        ) {
          reopen();
        }
        throw error;
      }
    },
    [canApplyLiveUi, captureOrigin, onActionCompleted, pageId, reopen, repository],
  );

  const label = localizedPluginPageTitle(page);
  const reason = state?.reason ? serverSurfaceReason(state.reason) : undefined;
  const unavailable = state?.status === 'unavailable';
  const longWait =
    state?.surfaces.length === 0 &&
    refusals.length === 0 &&
    (state.status === 'cancelled' || (state.status === 'loading' && state.stillWaiting));
  const pending = interactions.data?.interactions ?? [];
  const awaitingApproval = pending.some(
    (entry) => entry.kind === 'permission' && entry.status === 'pending',
  );
  // An open server dialog covers the footer and makes it inert, so it holds the asks.
  const [heldByDialogs, setHeldByDialogs] = useState(0);
  const hold = useCallback(() => {
    setHeldByDialogs((count) => count + 1);
    return () => setHeldByDialogs((count) => count - 1);
  }, []);
  const asks = useMemo(
    () =>
      contextSessionId && pending.length ? (
        <ClioPendingInteractions
          interactions={pending}
          onResponse={respond}
          viewedSessionId={contextSessionId}
        />
      ) : null,
    // `pending` is read from `interactions.data`.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
    [contextSessionId, interactions.data, respond],
  );
  const pageAsks = useMemo(() => ({ asks, hold }), [asks, hold]);
  let body;
  if (longWait)
    body = (
      <div className="flex w-full min-w-0 flex-col gap-3">
        <PluginOpenWaitingState label={label} onCancel={cancel} onRetry={retry} state={state} />
        {state?.status === 'loading' ? <PluginOpenSteps pageId={pageId} /> : null}
      </div>
    );
  else if (!state || (state.status === 'loading' && state.surfaces.length === 0))
    body = (
      <StateView kind="loading" size="viewer" title={t`Opening ${ph({ label })}`}>
        <PluginOpenSteps pageId={pageId} />
      </StateView>
    );
  else if (unavailable && state.surfaces.length === 0)
    body = (
      <StateView
        detail={
          reason && state.detail ? `${reason} (${state.detail})` : (reason ?? state.detail)
        }
        kind="unavailable"
        size="viewer"
        title={t`${ph({ label })} is unavailable`}
      >
        <Button
          className="rounded-[7px] border-input text-foreground"
          onClick={reopen}
          size="xs"
          variant="outline"
        >
          <RetryIcon aria-hidden="true" className="size-3.5" />
          {t`Retry`}
        </Button>
      </StateView>
    );
  else if (state.status === 'error')
    body = (
      <StateView
        detail={state.detail}
        kind="error"
        size="viewer"
        title={t`${ph({ label })} could not be opened`}
      >
        <Button
          className="rounded-[7px] border-input text-foreground"
          onClick={reopen}
          size="xs"
          variant="outline"
        >
          <RetryIcon aria-hidden="true" className="size-3.5" />
          {t`Retry`}
        </Button>
      </StateView>
    );
  else if (state.surfaces.length === 0 && refusals.length === 0)
    body = (
      <StateView kind="empty" size="viewer" title={t`${ph({ label })} has nothing to show yet`} />
    );
  else
    body = (
      <div className="flex w-full min-w-0 flex-col gap-5 text-menu">
        <PluginOpenWaitingLine label={label} onCancel={cancel} onRetry={retry} state={state} />
        {unavailable ? (
          <p
            className="flex min-w-0 items-start gap-1.5 text-xs text-muted-foreground"
            data-slot="plugin-page-unavailable"
            role="status"
          >
            <AlertTriangleIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
            <span className="min-w-0">
              {reason
                ? t`${ph({ label })} is unavailable, so this is its last view. ${reason}`
                : t`${ph({ label })} is unavailable, so this is its last view.`}
            </span>
          </p>
        ) : null}
        {state.surfaces.map((surface) => (
          <A2uiAwaitingApprovalProvider key={surface.id} value={awaitingApproval}>
            <A2uiPageAsksProvider value={pageAsks}>
              <ClioA2UISurface
                catalogRegistry={contextSessionId ? catalogRegistry : undefined}
                onRemoteAction={onRemoteAction}
                ownerAttribution={false}
                readOnly={unavailable || Boolean(state.stored)}
                surface={surface}
              />
            </A2uiPageAsksProvider>
          </A2uiAwaitingApprovalProvider>
        ))}
        {refusals.map((refusal) => (
          <ServerSurfaceRefusalRow key={refusal.id} refusal={refusal} />
        ))}
      </div>
    );
  const storedStatus = state?.stored ? (
    state.status === 'loading' ? (
      <span
        className="flex items-center gap-1.5 text-xs text-muted-foreground"
        data-slot="plugin-page-updating"
        role="status"
      >
        <RingSpinner />
        {t`Updating`}
      </span>
    ) : state.status === 'cancelled' ? (
      <Button
        className="rounded-[7px] border-input text-foreground"
        onClick={retry}
        size="xs"
        variant="outline"
      >
        <RetryIcon aria-hidden="true" className="size-3.5" />
        {t`Retry`}
      </Button>
    ) : undefined
  ) : undefined;
  return (
    <div
      className="flex h-full min-h-0 flex-col bg-background"
      data-plugin={page.plugin}
      data-slot="plugin-page"
      {...tourAnchor('plugin-page')}
    >
      <div className="clio-scrollbar min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
        <div
          className={
            embedded
              ? '@container mx-auto flex w-full max-w-[1280px] min-w-0 flex-col gap-3 px-3 pt-4 pb-8 sm:px-6'
              : '@container mx-auto flex w-full max-w-[960px] min-w-0 flex-col gap-3 px-4 pt-5 pb-8 sm:px-6'
          }
        >
          {embedded ? (
            storedStatus ? <div className="flex justify-end">{storedStatus}</div> : null
          ) : (
            <SettingsSectionHeading actions={storedStatus} title={label} />
          )}
          {body}
        </div>
      </div>
      {asks && heldByDialogs === 0 ? (
        <div className="mx-auto w-full max-w-[960px] min-w-0 shrink-0 px-4 pb-3 sm:px-6">
          {asks}
        </div>
      ) : null}
      <PluginPageBrowser sessionId={contextSessionId} />
    </div>
  );
}
