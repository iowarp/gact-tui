import {
  A2UI_VERSION,
  TransportError,
  type A2UIActionLifecycle,
  type A2uiActionReply,
  type A2UISurface as DomainSurface,
} from '@clio/core/v3';
import { renderMarkdown } from '@a2ui/markdown-it';
import { MarkdownContext } from '@a2ui/react/v0_9';
import type { A2uiClientAction } from '@a2ui/web_core/v0_9';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangleIcon, Loader2Icon, PlugIcon } from 'lucide-react';
import {
  Component,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { useRepository } from '@/hooks/use-repository';
import { A2uiSurface } from '@/lib/a2ui/kernel-catalog';
import {
  a2uiCatalogsKey,
  useA2uiCatalogRegistry,
  useA2uiSurfaceModel,
  type A2uiProcessorResult,
} from '@/lib/a2ui/processor-store';
import { showReplyToast } from '@/lib/a2ui/action-toast';
import { A2uiReferenceSessionProvider } from '@/lib/a2ui/reference-session';
import { AutoDatasetSelectionProvider } from '@/lib/a2ui/auto-dataset-selection';
import { A2uiUrlViolationProvider } from '@/lib/a2ui/url-guard';
import { useOpenedViewSelection } from '@/lib/a2ui/open-view';
import { useA2uiAwaitingApproval } from '@/lib/a2ui/awaiting-approval';
import { cn } from '@/lib/utils';
import { ClioA2UIActionLifecycle } from './a2ui-action-lifecycle';
import { dataSourceIntent, serverDataSourceProvider } from '@/lib/a2ui/data-source-action';
import { useSourceSignIn, useSourceSignInWorkspace } from '@/lib/a2ui/source-sign-in-context';
import {
  isServerOwned,
  serverActionFailure,
  serverActionResult,
  serverActionSubject,
  serverOwnerName,
  type ServerActionResult,
} from '@/lib/a2ui/server-surface';
import { StateView } from './primitives/state-view';
import { vocab } from '@/lib/brand-vocabulary';
import { ClioStatus, type ClioStatusValue } from './status';
import { TechnicalDetails } from './technical-details';
import { a2uiSurfaceDomId, a2uiSurfaceKind } from './a2ui-presentation';
import { A2uiRegionCaptureProvider } from './a2ui-region-capture';
import { SurfaceAttentionProvider } from '@/lib/a2ui/attention-selection';
import type { A2uiRegistrySnapshot } from '@/lib/a2ui/registry-store';
import { useA2uiVisualViewer } from './a2ui-visual-viewer';
import { useQuestionAnswer } from './question-answer-context';
import { questionTabPath, SurfaceQuestionTabs } from '@/lib/a2ui/question-navigation';
import { t, ph } from '@lingui/core/macro';

function SurfaceFailure({ detail, message }: { detail?: string; message: string }) {
  return (
    <section
      aria-label={t`Interactive agent surface unavailable`}
      className="overflow-hidden rounded-xl border border-destructive/40 bg-destructive/5"
    >
      <div className="flex items-center gap-2 border-b border-destructive/30 px-4 py-2 text-xs">
        <AlertTriangleIcon aria-hidden="true" className="size-3.5 text-destructive" />
        <span className="font-medium">{t`Interactive surface unavailable`}</span>
        <ClioStatus className="ml-auto" label={t`Failed safely`} value="failed" />
      </div>
      <p className="px-4 py-3 text-xs text-muted-foreground">
        {t`${message} The conversation remains available, and no action was taken by this view.`}
      </p>
      <TechnicalDetails
        className="border-t border-destructive/20 px-4 py-2 text-xs text-muted-foreground"
        title={t`Validation detail`}
      >
        <p className="mt-2 font-mono">{detail ?? message}</p>
      </TechnicalDetails>
    </section>
  );
}

interface SurfaceBoundaryProps {
  children: ReactNode;
}

interface SurfaceBoundaryState {
  error?: Error;
}

class SurfaceBoundary extends Component<SurfaceBoundaryProps, SurfaceBoundaryState> {
  public state: SurfaceBoundaryState = {};

  public static getDerivedStateFromError(error: Error): SurfaceBoundaryState {
    return { error };
  }

  public componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // The fallback is intentional containment; transport and validation tests
    // retain the detailed failure without taking down the workspace route.
  }

  public render(): ReactNode {
    return this.state.error ? (
      <SurfaceFailure message={this.state.error.message} />
    ) : (
      this.props.children
    );
  }
}

/** Every declared surface state keeps its own honest status; none defaults to success. */
function surfaceStatusValue(state: DomainSurface['state']): ClioStatusValue {
  switch (state) {
    case 'ready':
      return 'healthy';
    case 'creating':
    case 'updating':
      return 'running';
    case 'pending_action':
      return 'waiting_user';
    case 'cancelled':
      return 'cancelled';
    case 'disconnected':
      return 'offline';
    case 'failed':
      return 'failed';
    case 'deleted':
    case 'unknown':
      return 'unavailable';
    default: {
      const unhandled: never = state;
      void unhandled;
      return 'unavailable';
    }
  }
}

export type A2UIRemoteActionHandler = (message: {
  version: string;
  action: A2uiClientAction;
}) => Promise<A2uiActionReply | void>;

export type A2UILocalActionHandler = (
  action: A2uiClientAction,
) => string | void | Promise<string | void>;

const LEGACY_LOCAL_ACTIONS = new Set(['artifact.open', 'data.select', 'workflow.focus']);

/** One press sent to a surface's owner, kept so its result can name it and Retry resend it. */
interface ServerSend {
  action: A2uiClientAction;
  /** The button that was pressed, held disabled while the server works on it. */
  control?: HTMLButtonElement;
  /** What the press does, for "Couldn't …" ("cancel train-ensemble"). */
  subject?: string;
}

function ClioA2UISurfaceContent({
  actionLifecycle,
  onLocalAction,
  onRemoteAction,
  surface,
  viewport,
  readOnly: archived,
  catalogRegistry,
  captureArtifactId,
  visualFeedback,
  ownerAttribution,
}: {
  /**
   * The server-truth footer's data (dispatcher slice S5,
   * `docs/design/a2ui-compat-campaign-2026-09.md`): `a2ui.action.*` events
   * folded into `EntityState.a2ui_action_lifecycles[surface.id]` and threaded
   * down by the caller (S8 gact-tui#409 item 2 — the main transcript, the
   * subagent canvas, and `pending-interactions.tsx`'s cross-session surfaces
   * all wire it). Rendered by the footer, `a2ui-action-lifecycle.tsx`.
   */
  actionLifecycle?: A2UIActionLifecycle;
  onLocalAction?: A2UILocalActionHandler;
  onRemoteAction?: A2UIRemoteActionHandler;
  surface: DomainSurface;
  viewport: 'inline' | 'fullscreen';
  readOnly: boolean;
  catalogRegistry?: A2uiRegistrySnapshot;
  captureArtifactId?: string;
  visualFeedback?: boolean;
  ownerAttribution: boolean;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const serverOwner = isServerOwned(surface.owner) ? surface.owner : undefined;
  const ownerName = serverOwner ? serverOwnerName(serverOwner) : '';
  // HS2: once the owning server is gone the view stays, read-only.
  const [serverGone, setServerGone] = useState(false);
  const readOnly = archived || serverGone;
  // A read-only server view sends nothing: its controls are drawn disabled.
  const actionsOff = Boolean(serverOwner) && readOnly;
  const [serverResult, setServerResult] = useState<
    ServerActionResult & { revision: number; send: ServerSend }
  >();
  // The control the person last pressed, so a result can name it and a
  // pending one can be held disabled until the server answers.
  const pressedControl = useRef<HTMLButtonElement | null>(null);
  const signInWorkspace = useSourceSignInWorkspace();
  const sessionRegistry = useA2uiCatalogRegistry(surface.session_id);
  const { registry, catalogs, isLoading: catalogsLoading } = catalogRegistry ?? sessionRegistry;
  const [validationPostFailure, setValidationPostFailure] = useState<{
    revision: number;
    message: string;
  }>();
  const catalogsKey = a2uiCatalogsKey(catalogs);
  // A notice belongs to the catalogs it was raised under: a catalog that resolves
  // again with the missing component rebuilds the surface and retires it.
  const [validationNotice, setValidationNotice] = useState<{
    revision: number;
    catalogs: string;
    message: string;
  }>();
  // A degraded update protocol is a producer detail, not the surface's
  // content: it stays under collapsed Technical details.
  const [protocolNotice, setProtocolNotice] = useState<string>();
  const [localNotice, setLocalNotice] = useState<string>();
  const [localActionPending, setLocalActionPending] = useState(false);
  const [localActionStatus, setLocalActionStatus] = useState<string>();
  const openSourceSignIn = useSourceSignIn();
  // The surface model the processor built, for a toast's Undo sent after the reply.
  const modelRef = useRef<A2uiProcessorResult['model']>(undefined);
  const {
    error,
    isPending,
    mutateAsync,
    variables: lastSend,
  } = useMutation({
    mutationFn: async (send: ServerSend): Promise<A2uiActionReply | void> => {
      const clientAction = send.action;
      const message = { version: `v${A2UI_VERSION}`, action: clientAction };
      setServerResult(undefined);
      try {
        const reply = onRemoteAction
          ? await onRemoteAction(message)
          : await repository.a2uiAction(surface.session_id, message, {
              run_id: surface.run_id,
              message_id: surface.message_id,
              part_id: surface.part_id,
            });
        if (serverOwner) {
          const result = serverActionResult(reply, ownerName, send.subject);
          if (result) setServerResult({ ...result, revision: surface.revision, send });
        }
        if (reply?.toast)
          showReplyToast(reply.toast, () => modelRef.current, clientAction.sourceComponentId);
        return reply;
      } catch (actionError) {
        if (!serverOwner) throw actionError;
        const failure = serverActionFailure(actionError, ownerName);
        if (failure.serverGone) setServerGone(true);
        throw new Error(failure.message, { cause: actionError });
      }
    },
  });
  const handleAction = useCallback(
    async (clientAction: A2uiClientAction) => {
      if (serverOwner && clientAction.name.startsWith('data_source/')) {
        try {
          const provider = serverDataSourceProvider(clientAction);
          if (readOnly) {
            setLocalNotice(t`Private sign-in is unavailable in this archive.`);
            return;
          }
          if (!provider || !openSourceSignIn || !signInWorkspace) {
            throw new Error(t`Private sign-in is unavailable in this workspace view.`);
          }
          // The host owns this sign-in: the server's empty context is filled
          // with this workspace's owner, never with anything the server sent.
          const message = { version: `v${A2UI_VERSION}`, action: clientAction };
          const [owner] = await Promise.all([
            repository.storageProviders(),
            onRemoteAction
              ? onRemoteAction(message)
              : repository.a2uiAction(surface.session_id, message, {
                  run_id: surface.run_id,
                  message_id: surface.message_id,
                  part_id: surface.part_id,
                }),
          ]);
          if (!owner.clio_id) throw new Error(t`This workspace has no account owner to sign in.`);
          openSourceSignIn({ provider, clioId: owner.clio_id, workspaceId: signInWorkspace });
        } catch (sourceError) {
          setLocalNotice(
            sourceError instanceof TransportError && serverOwner
              ? serverActionFailure(sourceError, ownerName).message
              : sourceError instanceof Error
                ? sourceError.message
                : t`Sign-in is unavailable.`,
          );
        }
        return;
      }
      if (clientAction.name.startsWith('data_source/')) {
        try {
          const intent = dataSourceIntent(clientAction);
          if (readOnly) {
            setLocalNotice(t`Private sign-in is unavailable in this archive.`);
            return;
          }
          if (!intent || !openSourceSignIn) {
            throw new Error('Private sign-in is unavailable in this workspace view.');
          }
          if (
            registry.eventRoute(surface.catalog_id, clientAction.name)?.destination !== 'client'
          ) {
            throw new Error('This workspace does not support private sign-in actions.');
          }
          const reply = await repository.a2uiAction(
            surface.session_id,
            { version: `v${A2UI_VERSION}`, action: clientAction },
            {
              run_id: surface.run_id,
              message_id: surface.message_id,
              part_id: surface.part_id,
            },
          );
          if (reply.destination !== 'client' || reply.state !== 'consumed') {
            throw new Error(`${vocab.agent} did not accept this private sign-in action.`);
          }
          openSourceSignIn(intent);
        } catch (sourceError) {
          setLocalNotice(
            sourceError instanceof Error ? sourceError.message : t`Sign-in is unavailable.`,
          );
        }
        return;
      }
      if (LEGACY_LOCAL_ACTIONS.has(clientAction.name)) {
        if (!onLocalAction) {
          setLocalNotice(t`${ph({ action: clientAction.name })} is unavailable in this workspace.`);
          return;
        }
        setLocalNotice(undefined);
        setLocalActionPending(true);
        try {
          const status = await onLocalAction(clientAction);
          setLocalActionStatus(status || t`${ph({ action: clientAction.name })} completed locally`);
        } catch (localError) {
          setLocalNotice(
            localError instanceof Error
              ? localError.message
              : t`${ph({ action: clientAction.name })} failed`,
          );
        } finally {
          setLocalActionPending(false);
        }
        return;
      }
      if (!serverOwner) {
        await mutateAsync({ action: clientAction });
        return;
      }
      if (actionsOff) return;
      // The server is still working on this control's last press: a second
      // press would submit it twice.
      if (
        serverResult?.kind === 'running' &&
        serverResult.revision === surface.revision &&
        serverResult.send.action.sourceComponentId === clientAction.sourceComponentId
      )
        return;
      const control = pressedControl.current;
      await mutateAsync({
        action: clientAction,
        control: control ?? undefined,
        subject: serverActionSubject(control?.textContent ?? undefined, clientAction),
      });
    },
    [
      actionsOff,
      mutateAsync,
      onLocalAction,
      onRemoteAction,
      ownerName,
      readOnly,
      registry,
      repository,
      surface,
      openSourceSignIn,
      serverOwner,
      serverResult,
      signInWorkspace,
    ],
  );
  const pendingControl =
    serverResult?.kind === 'running' && serverResult.revision === surface.revision
      ? serverResult.send.control
      : undefined;
  // The processor keeps the handler it was built with; this one always runs
  // the current handler, so a pending press or a read-only state is seen.
  const handleActionRef = useRef(handleAction);
  useLayoutEffect(() => {
    handleActionRef.current = handleAction;
  }, [handleAction]);
  const latestHandleAction = useCallback(
    (clientAction: A2uiClientAction) => handleActionRef.current(clientAction),
    [],
  );
  useEffect(() => {
    if (!pendingControl) return;
    pendingControl.setAttribute('data-a2ui-pending', 'true');
    pendingControl.setAttribute('aria-disabled', 'true');
    return () => {
      pendingControl.removeAttribute('data-a2ui-pending');
      pendingControl.removeAttribute('aria-disabled');
    };
  }, [pendingControl]);
  const handleValidationFailed = useCallback(
    async (validationError: { code: string; path?: string; message: string }) => {
      // Only a real VALIDATION_FAILED belongs on the wire (owner decision
      // 11); a local resolution problem (e.g. openArtifact's own failure,
      // dispatched the same way) is worded in this card and never posted.
      if (validationError.code === 'a2ui_stamps_unavailable') {
        setProtocolNotice(validationError.message);
        return;
      }
      if (validationError.code !== 'VALIDATION_FAILED') {
        setValidationNotice({
          revision: surface.revision,
          catalogs: catalogsKey,
          message: validationError.message,
        });
        return;
      }
      // A render-time report (the Image/Video/AudioPlayer URL-scheme guard)
      // carries a `path` and already renders its own inline notice in place
      // of the component (`UrlBlocked`) — wording it again here would be a
      // redundant second copy. A function-level report with no single
      // component to replace (e.g. openUrl's own scheme guard,
      // `kernel-catalog-functions.ts`) has no such inline notice, so it is
      // worded here too — a blocked click must never look like it silently
      // did nothing (S8 gact-tui#409 item 1, adversarial finding).
      if (!validationError.path) {
        setValidationNotice({
          revision: surface.revision,
          catalogs: catalogsKey,
          message: validationError.message,
        });
      }
      setValidationPostFailure(undefined);
      // A server-owned surface is not the agent's: the conversation's error
      // door does not know it and the owning server's action route takes only
      // actions, so the notice worded above is where its failure belongs.
      if (serverOwner) return;
      if (readOnly) {
        setValidationNotice({
          revision: surface.revision,
          catalogs: catalogsKey,
          message: validationError.message,
        });
        return;
      }
      try {
        await repository.a2uiAction(surface.session_id, {
          version: `v${A2UI_VERSION}`,
          error: {
            code: validationError.code,
            surfaceId: surface.id,
            path: validationError.path ?? '',
            message: validationError.message,
          },
        });
      } catch (postError) {
        // S5 has not landed the error door server-side yet (a 404 today);
        // never an unhandled rejection — worded in the card, typed locally.
        setValidationPostFailure({
          revision: surface.revision,
          message:
            postError instanceof Error ? postError.message : t`The request could not be completed.`,
        });
      }
    },
    [
      repository,
      surface.id,
      surface.revision,
      surface.session_id,
      readOnly,
      serverOwner,
      catalogsKey,
    ],
  );
  const { model, failure } = useA2uiSurfaceModel(
    surface,
    catalogs,
    catalogsLoading,
    latestHandleAction,
    handleValidationFailed,
    !readOnly,
  );
  useEffect(() => {
    modelRef.current = model;
  }, [model]);
  const visualRoot = useRef<HTMLDivElement>(null);
  useA2uiVisualViewer(visualRoot, surface, model, captureArtifactId, visualFeedback);
  useOpenedViewSelection(surface.session_id, surface.id, model);
  const awaitingApproval = useA2uiAwaitingApproval();
  const reportUrlViolation = useCallback(
    (componentId: string, propName: string, message: string) => {
      void model?.dispatchError({
        code: 'VALIDATION_FAILED',
        path: `/${componentId}/${propName}`,
        message,
      });
    },
    [model],
  );
  const surfaceKind = a2uiSurfaceKind(surface.messages);
  const unresolvedCatalogId =
    failure && !catalogsLoading && registry.get(surface.catalog_id) === undefined
      ? surface.catalog_id
      : undefined;

  // The registry is refetched exactly once per (surface, catalogId) so a
  // catalog installed moments ago (e.g. a pack just activated) resolves
  // without a manual retry — an effect, never during render, per this
  // codebase's "no ref/query access during render" rule.
  useEffect(() => {
    if (!unresolvedCatalogId) return;
    void queryClient.invalidateQueries({ queryKey: ['a2ui-catalogs', surface.session_id] });
  }, [unresolvedCatalogId, queryClient, surface.session_id]);

  if (failure) {
    // An unresolvable/unknown catalog gets its own worded card — the
    // catalogId URI is technical detail (CLAUDE.md: never product copy) and
    // stays out of the primary message, in the hidden detail section only.
    if (unresolvedCatalogId) {
      const reason = registry.reasonFor(unresolvedCatalogId);
      return (
        <SurfaceFailure
          detail={reason ? `${reason.code}: ${reason.detail}` : failure.message}
          message={t`This view uses a catalog this workspace does not have installed.`}
        />
      );
    }
    return <SurfaceFailure message={failure.message} />;
  }
  if (surface.error || surface.state === 'failed') {
    return (
      <SurfaceFailure
        message={surface.error || t`The service reported that this surface failed.`}
      />
    );
  }
  if (surface.state === 'deleted') return null;
  if (!model) {
    if (catalogsLoading) {
      return (
        <div className="flex items-center gap-2 rounded-xl border bg-card/70 px-4 py-3 text-xs text-muted-foreground">
          <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
          {t`Resolving the interactive catalog for this session…`}
        </div>
      );
    }
    return null;
  }
  const renderedSurface = (
    <div
      className={cn(
        'min-w-0 [--a2ui-tabs-content-padding:0]',
        viewport === 'fullscreen' && 'min-h-full [--a2ui-map-height:calc(100dvh-12rem)]',
      )}
      // The one marker every surface host shares, framed or bare, inline or
      // full screen: the surface host's dialog (and
      // `pending-a2ui-response.tsx`'s own) portals this div's subtree
      // directly, bypassing each host's own `id`/`data-slot` wrapper, so a
      // CSS patch scoped to those misses the dialog (#1549 G9 #25). This
      // div is the thing being moved in every case, so index.css scopes its
      // catalog-wide patches (ChoicePicker, TextField/Label) here instead.
      data-slot="a2ui-surface-root"
      data-a2ui-actions={actionsOff ? 'off' : undefined}
      onClickCapture={
        serverOwner
          ? (event) => {
              pressedControl.current =
                event.target instanceof Element ? event.target.closest('button') : null;
            }
          : undefined
      }
      ref={visualRoot}
    >
      <MarkdownContext.Provider value={renderMarkdown}>
        <A2uiUrlViolationProvider value={reportUrlViolation}>
          <A2uiReferenceSessionProvider value={surface.session_id}>
            <AutoDatasetSelectionProvider>
              <SurfaceAttentionProvider surface={surface} disabled={readOnly}>
                <A2uiRegionCaptureProvider surface={surface}>
                  <A2uiSurface surface={model} />
                </A2uiRegionCaptureProvider>
              </SurfaceAttentionProvider>
            </AutoDatasetSelectionProvider>
          </A2uiReferenceSessionProvider>
        </A2uiUrlViolationProvider>
      </MarkdownContext.Provider>
    </div>
  );
  const surfaceFeedback = (
    <>
      <ClioA2UIActionLifecycle lifecycle={actionLifecycle} surface={surface} />
      {localActionPending || localActionStatus ? (
        <div aria-live="polite" className="py-2 text-xs">
          <ClioStatus
            label={
              localActionPending
                ? t`Applying action in this workspace`
                : localActionStatus || t`Action completed`
            }
            value={localActionPending ? 'running' : 'completed'}
          />
        </div>
      ) : null}
      {localNotice ? <p className="py-2 text-xs text-destructive">{localNotice}</p> : null}
      {validationNotice?.revision === surface.revision &&
      validationNotice.catalogs === catalogsKey ? (
        <p className="py-2 text-xs text-destructive">{validationNotice.message}</p>
      ) : null}
      {validationPostFailure?.revision === surface.revision ? (
        <p className="py-2 text-xs text-destructive">
          {t`The service could not record the rendering problem: ${ph({ message: validationPostFailure.message })}`}
        </p>
      ) : null}
      {error ? (
        serverOwner ? (
          <StateView
            action={
              lastSend && !actionsOff
                ? { label: t`Retry`, onClick: () => void mutateAsync(lastSend).catch(() => {}) }
                : undefined
            }
            className="py-1"
            kind="error"
            size="row"
            title={error.message}
          />
        ) : (
          <p className="py-2 text-xs text-destructive">{error.message}</p>
        )
      ) : null}
      {serverResult?.revision === surface.revision ? (
        serverResult.kind === 'error' ? (
          <StateView
            action={
              actionsOff
                ? undefined
                : {
                    label: t`Retry`,
                    onClick: () => void mutateAsync(serverResult.send).catch(() => {}),
                  }
            }
            className="py-1"
            detail={serverResult.detail}
            kind="error"
            size="row"
            title={serverResult.message}
            wrapDetail
          />
        ) : (
          <div aria-live="polite" className="py-2 text-xs">
            <ClioStatus
              label={serverResult.message}
              value={serverResult.kind === 'running' ? 'running' : 'completed'}
            />
          </div>
        )
      ) : null}
      {protocolNotice && !serverOwner ? (
        <TechnicalDetails
          className="py-1 text-xs text-muted-foreground"
          hint={t`Updates reset unsent input`}
          title={t`Technical details`}
        >
          <p className="mt-1">{protocolNotice}</p>
        </TechnicalDetails>
      ) : null}
    </>
  );
  const statusNotice =
    isPending || surface.state !== 'ready' ? (
      <div aria-live="polite" className="mb-2 flex items-center text-xs">
        <ClioStatus
          label={
            isPending
              ? awaitingApproval
                ? t`Waiting for approval`
                : t`Sending action`
              : surface.state.replaceAll('_', ' ')
          }
          value={
            isPending
              ? awaitingApproval
                ? 'waiting_permission'
                : 'running'
              : surfaceStatusValue(surface.state)
          }
        />
      </div>
    ) : null;
  return (
    <section
      aria-label={t`Interactive surface, ${surfaceKind}`}
      className="scroll-m-8 min-w-0 focus:outline-2 focus:outline-offset-2 focus:outline-primary"
      id={a2uiSurfaceDomId(surface.id)}
      tabIndex={-1}
    >
      {statusNotice}
      {serverOwner && ownerAttribution ? (
        <TechnicalDetails
          beside={
            <span className="flex min-w-0 items-center gap-1.5">
              <PlugIcon aria-hidden="true" className="size-3 shrink-0" />
              <span className="truncate">{t`From ${ph({ name: ownerName })}`}</span>
            </span>
          }
          className="mb-1.5 min-w-0 text-meta text-muted-foreground"
          title={t`Technical details`}
        >
          <dl
            className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-0.5"
            data-slot="a2ui-surface-owner"
          >
            <dt>{t`Plugin`}</dt>
            <dd className="truncate font-mono">{serverOwner.plugin}</dd>
            <dt>{t`Server`}</dt>
            <dd className="truncate font-mono">{serverOwner.server}</dd>
            {serverOwner.namespace ? (
              <>
                <dt>{t`Namespace`}</dt>
                <dd className="truncate font-mono">{serverOwner.namespace}</dd>
              </>
            ) : null}
          </dl>
        </TechnicalDetails>
      ) : null}
      {renderedSurface}
      {surfaceFeedback}
    </section>
  );
}

export function ClioA2UISurface({
  actionLifecycle,
  onLocalAction,
  onRemoteAction,
  surface,
  viewport = 'inline',
  readOnly = false,
  catalogRegistry,
  captureArtifactId,
  visualFeedback,
  ownerAttribution = true,
}: {
  actionLifecycle?: A2UIActionLifecycle;
  onLocalAction?: A2UILocalActionHandler;
  onRemoteAction?: A2UIRemoteActionHandler;
  surface: DomainSurface;
  viewport?: 'inline' | 'fullscreen';
  readOnly?: boolean;
  catalogRegistry?: A2uiRegistrySnapshot;
  captureArtifactId?: string;
  visualFeedback?: boolean;
  /** Names a plugin server's view's owner; a plugin's own tab already says it. */
  ownerAttribution?: boolean;
}) {
  const target = useQuestionAnswer()?.surfaceTarget;
  const navigation = useMemo(
    () =>
      target?.sessionId === surface.session_id && target.surfaceId === surface.id
        ? { tabs: questionTabPath(surface, target.answerAction), request: target.request }
        : undefined,
    [surface, target],
  );
  return (
    <SurfaceBoundary key={surface.id}>
      <SurfaceQuestionTabs.Provider value={navigation}>
        <ClioA2UISurfaceContent
          actionLifecycle={actionLifecycle}
          onLocalAction={onLocalAction}
          onRemoteAction={onRemoteAction}
          surface={surface}
          viewport={viewport}
          readOnly={readOnly}
          catalogRegistry={catalogRegistry}
          captureArtifactId={captureArtifactId}
          visualFeedback={visualFeedback}
          ownerAttribution={ownerAttribution}
        />
      </SurfaceQuestionTabs.Provider>
    </SurfaceBoundary>
  );
}
