import { ActionAlertCard } from './action-alert-card';
import { responseArtifactBlocks } from '@/lib/artifact-presentation';
import type {
  A2UIActionLifecycle,
  A2UISurface,
  A2uiCaptureRequest,
  A2uiViewerReport,
  Artifact,
  MessageBlock,
  PendingInteraction,
} from '@clio/core/v3';
import { AlertTriangleIcon, ExternalLinkIcon, RouteIcon } from 'lucide-react';
import {
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  Plan,
  PlanAction,
  PlanDescription,
  PlanHeader,
  PlanTitle,
  PlanTrigger,
} from '@/components/ai-elements/plan';
import { Alert, AlertDescription, AlertTitle } from '@clio/view-kit/react/alert';
import { useRepository } from '@/hooks/use-repository';
import { ClioA2UISurface } from './a2ui-surface';
import {
  CHANGED_BEFORE_CAPTURE,
  SUSPENDED_CONTROL_REFUSAL,
  SUSPENDED_VIEW_STATE,
  mountedSurfaceRoot,
  useSuspendedA2uiViewer,
} from './a2ui-suspended-viewer';
import { A2uiViewerLease, A2uiViewerLeaseContext } from './a2ui-viewer-lease';
import { A2uiViewerReporter } from './a2ui-viewer-reporter';
import { captureVisualRequest, displayed, runCaptureBudget } from './a2ui-visual-viewer';
import { TranscriptScrollContext } from './transcript-scroll-context';
import { ExternalLink } from '@clio/view-kit/a2ui/external-link';
import { McpAppReopenableCard } from './mcp-app-reopen';
import { ClioArtifactAttachments, ClioArtifactCard } from './artifact-card';
import { ReferencedArtifact, ReferencedArtifactGroup } from './referenced-artifact';
import type { ClioConversationProps } from './conversation-types';
import { ConversationProcessSequence } from './conversation-process-sequence';
import { PROTOCOL } from '@/lib/brand-vocabulary';
import { ContextReferenceLink } from './context-reference-link';
import { CommentReviewChip } from './comment-review-chip';
import { commentReview, foldCommentReviews } from '@/lib/comment-review-reference';
import { inlinedReferenceIds, type InlineReferenceBlock } from '@/lib/sent-inline-references';
import { SummonChip } from './summon-chip';
import { sentDataReferences } from '@/lib/sent-data-references';
import { humanizeProtocolValue } from './presentation-labels';
import { replyFailureReason } from './reply-failure';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';
import { ClioStatus } from '@clio/view-kit/react/status';
import { TranscriptResourceAttachments } from './transcript-resource-attachment';
import { TranscriptTextBlock } from './transcript-text-block';
import type { GroundedMessageSource } from '@/lib/grounded-message-sources';
import { toolOutputDiffKey, toolShowsDiff } from './declared-diff-key';
import { TranscriptDiffCard } from './transcript-diff-card';
import { surfaceAwaitsPendingResponse } from './conversation-message-projection';
import { AnswerHookNotice } from './answer-hook-notice';
import { ANSWER_HOOK_SOURCE, answerRevisions } from './answer-revisions';
import { SummarizationInjection, TranscriptNotice } from './conversation-summarization';
import { HarnessInjection } from './conversation-harness-injection';
import type { MessageAttentionIndex } from '@/lib/attention-tool-index';
import { useQuestionAnswer } from './question-answer-context';
import { StateView, type StateAction, type StateViewProps } from '@clio/view-kit/react/state-view';
import { tourAnchor } from '@/lib/school/anchors';
import { requestReportProblem } from '@/hooks/use-open-report-problem';
import { t, ph } from '@lingui/core/macro';

type ResourceBlock = Extract<MessageBlock, { type: 'resource' }>;

const VIEWPORT_PROXIMITY_MARGIN_PX = 800;
const DEFAULT_DEFERRED_SURFACE_HEIGHT_PX = 240;
const MAX_REMEMBERED_SURFACE_HEIGHTS = 500;
const rememberedSurfaceHeights = new Map<string, number>();

function surfaceHeightKey(sessionId: string, surfaceId: string): string {
  return `${sessionId}:${surfaceId}`;
}

function getRememberedSurfaceHeight(sessionId: string, surfaceId: string): number | undefined {
  return rememberedSurfaceHeights.get(surfaceHeightKey(sessionId, surfaceId));
}

function rememberSurfaceHeight(sessionId: string, surfaceId: string, height: number): void {
  const key = surfaceHeightKey(sessionId, surfaceId);
  if (rememberedSurfaceHeights.has(key)) {
    rememberedSurfaceHeights.delete(key);
  } else if (rememberedSurfaceHeights.size >= MAX_REMEMBERED_SURFACE_HEIGHTS) {
    const oldest = rememberedSurfaceHeights.keys().next().value;
    if (oldest !== undefined) rememberedSurfaceHeights.delete(oldest);
  }
  rememberedSurfaceHeights.set(key, height);
}

function isHostNearViewport(host: HTMLElement, scrollContainer: HTMLElement | null): boolean {
  const rect = host.getBoundingClientRect();
  if (scrollContainer) {
    const bounds = scrollContainer.getBoundingClientRect();
    return (
      rect.top < bounds.bottom + VIEWPORT_PROXIMITY_MARGIN_PX &&
      rect.bottom > bounds.top - VIEWPORT_PROXIMITY_MARGIN_PX
    );
  }
  return (
    rect.top < window.innerHeight + VIEWPORT_PROXIMITY_MARGIN_PX &&
    rect.bottom > -VIEWPORT_PROXIMITY_MARGIN_PX
  );
}

export function DeferredA2UISurface({
  actionLifecycle,
  readOnly = false,
  registerClientMetadata = true,
  surface,
}: {
  actionLifecycle?: A2UIActionLifecycle;
  readOnly?: boolean;
  registerClientMetadata?: boolean;
  surface: A2UISurface;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const transcriptScroll = useContext(TranscriptScrollContext);
  const target = useQuestionAnswer()?.surfaceTarget;
  const targeted = target?.sessionId === surface.session_id && target.surfaceId === surface.id;
  const live = ['creating', 'updating', 'pending_action'].includes(surface.state);
  const [hasInteracted, setHasInteracted] = useState(false);
  const eager = live || hasInteracted || targeted;
  // In a conversation transcript, start unmounted so far overscan rows and
  // fast-scrolled rows do not construct heavy surfaces or open viewer leases
  // before proximity is checked at rest.
  const [nearViewport, setNearViewport] = useState(
    () => eager || !transcriptScroll || typeof IntersectionObserver === 'undefined',
  );
  const [reservedHeight, setReservedHeight] = useState(
    () =>
      getRememberedSurfaceHeight(surface.session_id, surface.id) ??
      DEFAULT_DEFERRED_SURFACE_HEIGHT_PX,
  );
  const { session_id: sessionId, id: surfaceId } = surface;

  // Check proximity before paint when mounting at rest so visible surfaces
  // render on the very first frame without a placeholder flash, while far
  // overscan rows stay unmounted.
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (eager || !transcriptScroll || !host || typeof IntersectionObserver === 'undefined') {
      return;
    }
    if (transcriptScroll.isScrolling()) return;
    // oxlint-disable-next-line react/set-state-in-effect -- commit initial viewport proximity before paint at rest
    setNearViewport(isHostNearViewport(host, transcriptScroll.scrollContainerRef.current));
  }, [eager, surfaceId, transcriptScroll]);

  useEffect(() => {
    const host = hostRef.current;
    if (eager || !host || typeof IntersectionObserver === 'undefined') {
      return;
    }

    const updateProximity = (intersecting = false) => {
      if (transcriptScroll?.isScrolling()) return;
      setNearViewport(
        intersecting ||
          isHostNearViewport(host, transcriptScroll?.scrollContainerRef.current ?? null),
      );
    };
    const root = transcriptScroll?.scrollContainerRef.current ?? null;
    const observer = new IntersectionObserver(
      ([entry]) => updateProximity(entry?.isIntersecting ?? false),
      { root, rootMargin: `${VIEWPORT_PROXIMITY_MARGIN_PX}px 0px` },
    );
    observer.observe(host);
    const unsubscribeScroll = transcriptScroll?.subscribe(() => {
      if (!transcriptScroll.isScrolling()) updateProximity();
    });
    return () => {
      observer.disconnect();
      unsubscribeScroll?.();
    };
  }, [eager, surfaceId, transcriptScroll]);

  const mounted = eager || nearViewport;

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !mounted || typeof ResizeObserver === 'undefined') return;
    const rememberHeight = () => {
      const height = Math.ceil(host.getBoundingClientRect().height);
      if (height > 1) {
        rememberSurfaceHeight(sessionId, surfaceId, height);
        setReservedHeight(height);
      }
    };
    rememberHeight();
    const observer = new ResizeObserver(rememberHeight);
    observer.observe(host);
    return () => observer.disconnect();
  }, [mounted, sessionId, surfaceId]);

  // Suspending a surface destroys its processor and unsent client data.
  // Keep a surface mounted after the person starts interacting with it, even
  // if scrolling or a transcript resize temporarily moves it out of view.
  const suspended = !mounted;
  // A suspended surface stays capturable: its viewer keeps one lease across mounting
  // and suspension, and a capture mounts it out of sight in its reserved height.
  const [lease] = useState(() => new A2uiViewerLease());
  const [captureMounts, setCaptureMounts] = useState(0);
  const mountForCapture = useCallback(
    (isMounted: boolean) => setCaptureMounts((count) => Math.max(0, count + (isMounted ? 1 : -1))),
    [],
  );
  useSuspendedA2uiViewer(hostRef, surface, lease, suspended, mountForCapture);
  const leaseContext = useMemo(() => ({ lease, suspended }), [lease, suspended]);
  const captureMounted = suspended && captureMounts > 0;
  const renderSurface = !suspended || captureMounted;
  // The label belongs on this wrapper only while it IS the accessible
  // content — an empty reserved-height placeholder before the surface has
  // scrolled near. Once mounted, `ClioA2UISurface` renders its own labeled
  // `<section aria-label="Interactive surface, …">`; a named `<section>`
  // carries an implicit `role="region"`, so its `aria-label` is valid, but
  // a bare `<div>` has no role at all — carrying the SAME kind of label
  // here unconditionally put `aria-label` on a role-less div once mounted
  // (an axe `aria-prohibited-attr` violation) and duplicated the surface's
  // own name besides. `role="group"` on the placeholder is enough to make
  // its OWN label valid while it is genuinely all there is to announce.
  // Mounted only for a capture, the surface keeps exactly its reserved height, so
  // nothing in the transcript moves, and is inert: out of focus and the accessibility tree.
  return (
    <div
      aria-label={suspended ? t`${ph({ a2ui: PROTOCOL.a2ui })} surface` : undefined}
      className="min-w-0 max-w-full"
      data-a2ui-viewport={captureMounted ? 'capture' : suspended ? 'deferred' : 'mounted'}
      inert={captureMounted}
      {...tourAnchor('interactive-surface')}
      onFocusCapture={() => setHasInteracted(true)}
      onPointerDownCapture={() => setHasInteracted(true)}
      ref={hostRef}
      role={suspended ? 'group' : undefined}
      style={
        captureMounted
          ? { height: reservedHeight, overflow: 'hidden' }
          : suspended
            ? { minHeight: reservedHeight }
            : undefined
      }
    >
      {renderSurface ? (
        <A2uiViewerLeaseContext.Provider value={leaseContext}>
          <ClioA2UISurface
            actionLifecycle={actionLifecycle}
            readOnly={readOnly}
            registerClientMetadata={registerClientMetadata}
            surface={surface}
          />
        </A2uiViewerLeaseContext.Provider>
      ) : null}
    </div>
  );
}

interface SuspendedBridgeEntry {
  surface: A2UISurface;
  sessionId: string;
  revision: number;
  epoch: number;
  lease: A2uiViewerLease;
  reporter: A2uiViewerReporter;
}

interface ActiveVirtualizedCapture {
  requestId: string;
  surface: A2UISurface;
  lease: A2uiViewerLease;
  actionLifecycle?: A2UIActionLifecycle;
}

/** Delay after scrolling stops before syncing suspended leases, avoiding churn mid-scroll. */
const VIRTUALIZED_SUSPENDED_SCROLL_IDLE_MS = 500;
/** Hard O(1) ceiling on concurrent off-screen suspended leases in very long conversations. */
const MAX_SUSPENDED_VIRTUALIZED_VIEWERS = 32;

/**
 * Keeps A2UI surfaces from unmounted virtualized rows capturable with O(1) DOM and
 * network cost: renders zero capture hosts at rest or during scroll, caps concurrent
 * off-screen leases (prioritizing most recently revised / latest rows), and lazily
 * mounts a single off-screen host only for the duration of an active capture request.
 */
export const VirtualizedA2uiCaptureBridge = memo(function VirtualizedA2uiCaptureBridge({
  actionLifecycles,
  getMountedRowIndices,
  interactions,
  referencedSurfaceRowIndices,
  scrollContainerRef,
  surfaces,
}: {
  actionLifecycles?: Record<string, A2UIActionLifecycle>;
  getMountedRowIndices: () => readonly number[];
  interactions?: readonly PendingInteraction[];
  referencedSurfaceRowIndices: ReadonlyMap<string, readonly number[]>;
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  surfaces: Record<string, A2UISurface>;
}) {
  const repository = useRepository();
  const entriesRef = useRef(new Map<string, SuspendedBridgeEntry>());
  const captureHostRef = useRef<HTMLDivElement>(null);
  const captureQueueRef = useRef<Promise<void>>(Promise.resolve());
  const actionLifecyclesRef = useRef(actionLifecycles);
  useEffect(() => {
    actionLifecyclesRef.current = actionLifecycles;
  }, [actionLifecycles]);
  const seenRevisionRef = useRef(new Map<string, number>());
  const touchedOrderRef = useRef(new Map<string, number>());
  const touchSeqRef = useRef(0);
  const scrollIdleTimerRef = useRef(0);
  const scrollingRef = useRef(false);
  const [activeCapture, setActiveCapture] = useState<ActiveVirtualizedCapture | null>(null);

  const reconcile = useCallback(() => {
    const entries = entriesRef.current;
    if (!repository.reportA2uiViewer) {
      for (const entry of entries.values()) {
        entry.reporter.stop();
        entry.lease.advance();
      }
      entries.clear();
      return;
    }

    const mountedRows = new Set(getMountedRowIndices());
    const candidates: Array<{ surface: A2UISurface; priority: number; latestRow: number }> = [];
    for (const surface of Object.values(surfaces)) {
      const prevRev = seenRevisionRef.current.get(surface.id);
      if (prevRev !== surface.revision) {
        seenRevisionRef.current.set(surface.id, surface.revision);
        if (prevRev !== undefined) {
          touchSeqRef.current += 1;
          touchedOrderRef.current.set(surface.id, touchSeqRef.current);
        }
      }
      if (
        surface.state === 'deleted' ||
        surfaceAwaitsPendingResponse(interactions, surface.id)
      ) {
        continue;
      }
      const ownerRows = referencedSurfaceRowIndices.get(surface.id);
      if (!ownerRows?.length) continue;
      if (ownerRows.every((rowIndex) => !mountedRows.has(rowIndex))) {
        const latestRow = ownerRows[ownerRows.length - 1] ?? 0;
        candidates.push({
          surface,
          priority: touchedOrderRef.current.get(surface.id) ?? 0,
          latestRow,
        });
      }
    }

    candidates.sort((left, right) => right.priority - left.priority || right.latestRow - left.latestRow);
    const needed = new Map<string, A2UISurface>();
    for (const item of candidates.slice(0, MAX_SUSPENDED_VIRTUALIZED_VIEWERS)) {
      needed.set(item.surface.id, item.surface);
    }

    for (const [surfaceId, entry] of entries) {
      const next = needed.get(surfaceId);
      if (!next || next.session_id !== entry.sessionId) {
        entry.reporter.stop();
        entry.lease.advance();
        entries.delete(surfaceId);
      }
    }

    for (const [surfaceId, surface] of needed) {
      const existing = entries.get(surfaceId);
      if (existing) {
        existing.surface = surface;
        if (existing.revision !== surface.revision) {
          existing.revision = surface.revision;
          existing.epoch = existing.lease.advance();
          existing.reporter.wake();
        }
        continue;
      }

      const lease = new A2uiViewerLease();
      const entry: SuspendedBridgeEntry = {
        surface,
        sessionId: surface.session_id,
        revision: surface.revision,
        epoch: lease.advance(),
        lease,
        reporter: null as unknown as A2uiViewerReporter,
      };
      const report = (): A2uiViewerReport => {
        const container = scrollContainerRef.current;
        return {
          viewer_id: lease.viewerId,
          surface_id: entry.surface.id,
          revision: entry.revision,
          view_revision: entry.epoch,
          artifact_id: '',
          state: SUSPENDED_VIEW_STATE,
          visible: Boolean(container && displayed(container)) && document.visibilityState === 'visible',
          ready: true,
        };
      };
      const capture = (request: A2uiCaptureRequest, signal: AbortSignal) => {
        const matches = () =>
          !signal.aborted &&
          lease.epoch === entry.epoch &&
          request.revision === entry.revision &&
          request.view_revision === entry.epoch;
        if (request.data_model_update) {
          return Promise.resolve({
            error: SUSPENDED_CONTROL_REFUSAL,
            view_revision: entry.epoch,
            previous_view_revision: request.view_revision,
          });
        }
        if (!matches()) return Promise.resolve({ error: CHANGED_BEFORE_CAPTURE });
        let resolveOutcome!: (outcome: { png_base64?: string; error?: string }) => void;
        const resultPromise = new Promise<{ png_base64?: string; error?: string }>((resolve) => {
          resolveOutcome = resolve;
        });
        captureQueueRef.current = captureQueueRef.current
          .catch(() => undefined)
          .then(async () => {
            if (!matches()) {
              resolveOutcome({ error: CHANGED_BEFORE_CAPTURE });
              return;
            }
            setActiveCapture({
              requestId: request.request_id,
              surface: entry.surface,
              lease,
              actionLifecycle: actionLifecyclesRef.current?.[entry.surface.id],
            });
            try {
              const { png, error } = await runCaptureBudget(async () =>
                captureVisualRequest(
                  await mountedSurfaceRoot(captureHostRef, matches),
                  request,
                  matches,
                ),
              );
              resolveOutcome(error ? { error } : { png_base64: png });
            } catch (err) {
              resolveOutcome({
                error: err instanceof Error ? err.message : String(err),
              });
            } finally {
              setActiveCapture((current) =>
                current?.requestId === request.request_id ? null : current,
              );
            }
          });
        return resultPromise;
      };
      entry.reporter = new A2uiViewerReporter({
        viewerId: lease.viewerId,
        watchChanges: false,
        shouldDeferKeepalive: () => scrollingRef.current,
        report,
        post: (current, signal, keepalive) =>
          repository.reportA2uiViewer!(entry.sessionId, current, signal, keepalive),
        respond: async (request, reporter) => {
          const outcome = await capture(request, reporter.signal);
          await reporter.send();
          await repository.completeA2uiCapture(
            entry.sessionId,
            {
              request_id: request.request_id,
              viewer_id: lease.viewerId,
              revision: request.revision,
              view_revision: request.view_revision,
              ...outcome,
            },
            reporter.signal,
          );
        },
      });
      entries.set(surfaceId, entry);
    }
  }, [
    getMountedRowIndices,
    interactions,
    referencedSurfaceRowIndices,
    repository,
    scrollContainerRef,
    surfaces,
  ]);

  const reconcileRef = useRef(reconcile);
  // Surface creation/revision or interaction changes reconcile immediately so an off-screen
  // revision is announced without delay.
  useEffect(() => {
    reconcileRef.current = reconcile;
    reconcile();
  }, [reconcile]);

  // Passive scroll listener keeps scrollingRef true until scrolling settles for 500ms,
  // pausing suspended keepalive POSTs and lease churn mid-scroll.
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const scheduleSettle = () => {
      window.clearTimeout(scrollIdleTimerRef.current);
      scrollIdleTimerRef.current = window.setTimeout(() => {
        scrollingRef.current = false;
        reconcileRef.current();
        for (const entry of entriesRef.current.values()) {
          entry.reporter.flushDeferredKeepalive();
        }
      }, VIRTUALIZED_SUSPENDED_SCROLL_IDLE_MS);
    };
    const onScroll = () => {
      scrollingRef.current = true;
      scheduleSettle();
    };
    container.addEventListener('scroll', onScroll, { passive: true });
    let resizeObserver: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        if (!scrollingRef.current) scheduleSettle();
      });
      resizeObserver.observe(container);
    }
    return () => {
      container.removeEventListener('scroll', onScroll);
      resizeObserver?.disconnect();
      window.clearTimeout(scrollIdleTimerRef.current);
    };
  }, [scrollContainerRef]);

  useEffect(
    () => () => {
      for (const entry of entriesRef.current.values()) {
        entry.reporter.stop();
        entry.lease.advance();
      }
      entriesRef.current.clear();
    },
    [],
  );

  const activeLeaseContext = useMemo(
    () => (activeCapture ? { lease: activeCapture.lease, suspended: true } : null),
    [activeCapture],
  );

  if (!activeCapture || !activeLeaseContext) return null;

  return (
    <div
      aria-hidden="true"
      data-a2ui-viewport="capture"
      data-slot="virtualized-a2ui-capture-host"
      inert
      ref={captureHostRef}
      style={{
        position: 'fixed',
        left: -20000,
        top: 0,
        width: 'min(896px, calc(100vw - 96px))',
        pointerEvents: 'none',
      }}
    >
      <A2uiViewerLeaseContext.Provider value={activeLeaseContext}>
        <ClioA2UISurface
          actionLifecycle={activeCapture.actionLifecycle}
          registerClientMetadata={false}
          surface={activeCapture.surface}
        />
      </A2uiViewerLeaseContext.Provider>
    </div>
  );
});

type MessageBlockViewProps = Omit<ClioConversationProps, 'messages'> & {
  block: MessageBlock;
  messageId?: string;
  messageAttentionIndex?: MessageAttentionIndex;
  messageSessionId?: string;
  reasoningDefaultOpen?: boolean;
  compactReferences?: boolean;
  /** Reference blocks a sent message can show at their `@mention` in its text. */
  inlineReferences?: readonly InlineReferenceBlock[];
  /** The message already shows answer text, so an error stopped it partway. */
  replyStarted?: boolean;
  /** Extra turn-level sources (such as memories read or loaded) attached to one text block. */
  additionalSources?: readonly GroundedMessageSource[];
  additionalSourcesBlockId?: string;
  /** Omit trailing standalone Sources from this text block when rendered in ReplyFooter. */
  omitTrailingSourcesBlockId?: string;
  /** Resolved trailing artifact block IDs rendered in ReplyFooter instead of inline. */
  omittedArtifactBlockIds?: ReadonlySet<string>;
  /** True for preserved audit carriers (`msg_a2ui_preserved_*`) that must stay read-only. */
  readOnlySurfaces?: boolean;
};

/**
 * A reply that failed, as one 28px error line: what happened in product words
 * and Retry beside it. The reason follows as a short visible sentence; ways to
 * recover (`children`) and the service's own record (Technical details) go under it.
 */
export function ReplyErrorLine({
  title,
  reason,
  onRetry,
  retrying = false,
  retryLabel,
  retryingLabel,
  kind = 'error',
  icon,
  reportSessionId,
  technical,
  children,
  action,
}: {
  title: string;
  reason?: string;
  /** Present while this reply can be retried. */
  onRetry?: () => void;
  retrying?: boolean;
  retryLabel?: string;
  retryingLabel?: string;
  kind?: 'error' | 'marker';
  icon?: StateViewProps['icon'];
  /** A failed reply's conversation: Report this opens Report a problem about it. */
  reportSessionId?: string;
  /** The service's error record, shown only inside Technical details. */
  technical?: Record<string, unknown>;
  children?: ReactNode;
  /** Shown instead of Retry, such as where a resumed reply continued. */
  action?: StateAction;
}) {
  const retry: StateAction | undefined = onRetry
    ? {
        label: retrying ? (retryingLabel ?? t`Retrying`) : (retryLabel ?? t`Retry`),
        disabled: retrying,
        onClick: onRetry,
      }
    : action;
  const report: StateAction | undefined =
    reportSessionId && kind === 'error'
      ? { label: t`Report this`, onClick: () => requestReportProblem(reportSessionId) }
      : undefined;
  return (
    <div className="my-px w-fit min-w-0 max-w-full" data-slot="reply-error">
      <StateView
        action={retry}
        icon={icon}
        kind={kind}
        secondaryAction={report}
        size="row"
        title={title}
      />
      {reason || children || technical ? (
        // Aligned under the line's text, past its icon.
        <div className="flex min-w-0 flex-col gap-1.5 pb-1 pl-[30px] pr-2 text-menu">
          {reason ? (
            <p
              className="text-muted-foreground [overflow-wrap:anywhere]"
              data-slot="reply-error-reason"
            >
              {reason}
            </p>
          ) : null}
          {children}
          {technical ? (
            <TechnicalDetails className="text-caption" title={t`Technical details`}>
              <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-caption whitespace-pre-wrap [overflow-wrap:anywhere]">
                {JSON.stringify(technical, null, 2)}
              </pre>
            </TechnicalDetails>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ReplyError({
  block,
  messageId,
  onRetryMessage,
  retrying,
  sessionId,
}: {
  block: Extract<MessageBlock, { type: 'error' }>;
  messageId?: string;
  sessionId?: string;
  onRetryMessage?: (messageId: string) => void | Promise<unknown>;
  replyStarted?: boolean;
  retrying: boolean;
}) {
  return (
    <ReplyErrorLine
      reason={replyFailureReason(block.code, block.message)}
      technical={{ code: block.code, message: block.message, recoverable: block.recoverable }}
      onRetry={
        block.recoverable && messageId && onRetryMessage
          ? () => void onRetryMessage(messageId)
          : undefined
      }
      reportSessionId={sessionId}
      retrying={retrying}
      title={t`This reply didn’t finish`}
    />
  );
}

function MessageBlockView({
  block,
  tools,
  tasks,
  subagents,
  artifacts,
  surfaces,
  actionLifecycles,
  resources,
  onActionCardAction,
  onOpenArtifact,
  onOpenFile,
  onOpenResource,
  onOpenReference,
  onOpenSubagent,
  reasoningDefaultOpen,
  mcpAppRepository,
  messageId,
  messageAttentionIndex,
  messageSessionId,
  interactions,
  onInteractionResponse,
  compactReferences,
  inlineReferences,
  onRetryMessage,
  replyStarted,
  retryingMessageId,
  additionalSources,
  additionalSourcesBlockId,
  omitTrailingSourcesBlockId,
  readOnlySurfaces = false,
}: MessageBlockViewProps) {
  switch (block.type) {
    case 'text': {
      return (
        <TranscriptTextBlock
          additionalSources={
            additionalSources?.length && block.id === additionalSourcesBlockId
              ? additionalSources
              : undefined
          }
          omitTrailingSources={block.id === omitTrailingSourcesBlockId}
          block={block}
          messageId={messageId}
          compactReferences={compactReferences}
          inlineReferences={inlineReferences}
          onOpenReference={onOpenReference}
        />
      );
    }
    case 'reasoning':
    case 'tool':
    case 'task':
    case 'subagent':
    case 'agent_message':
      return (
        <ConversationProcessSequence
          block={block}
          artifacts={artifacts}
          messageId={messageId}
          messageAttentionIndex={messageAttentionIndex}
          messageSessionId={messageSessionId}
          onInteractionResponse={onInteractionResponse}
          onOpenArtifact={onOpenArtifact}
          onOpenSubagent={onOpenSubagent}
          reasoningDefaultOpen={reasoningDefaultOpen}
          subagents={subagents}
          tasks={tasks}
          tools={tools}
          interactions={interactions}
        />
      );
    case 'plan':
      return (
        <Plan>
          <PlanHeader>
            <div>
              <PlanTitle>{block.title}</PlanTitle>
              {block.detail ? <PlanDescription>{block.detail}</PlanDescription> : null}
            </div>
            <PlanAction>
              <PlanTrigger />
            </PlanAction>
          </PlanHeader>
        </Plan>
      );
    case 'injection':
      // A variant try's injection renders inside that try's tab, not the turn.
      if (block.variants_id) return null;
      // The generic tool-use prompt is harness guidance, while actual calls
      // already appear in Activity. Showing it as a transcript item looks like
      // a second, unnamed tool call beside the generated surface.
      if (block.source === 'tool_use') return null;
      return block.source === 'summarization' ? (
        <SummarizationInjection block={block} label={t`Summarization`} />
      ) : (
        <HarnessInjection block={block} />
      );
    case 'notice':
      return <TranscriptNotice block={block} />;
    case 'artifact': {
      const artifact = artifacts[block.artifact_id];
      return artifact ? (
        <ClioArtifactCard artifact={artifact} onOpen={onOpenArtifact} presentation="response" />
      ) : (
        <ReferencedArtifact
          artifactId={block.artifact_id}
          sessionId={messageSessionId ?? ''}
          onOpen={onOpenArtifact}
        />
      );
    }
    case 'action_card':
      return <ActionAlertCard block={block} onAction={onActionCardAction} />;
    case 'a2ui': {
      const surface = surfaces[block.surface_id];
      if (surfaceAwaitsPendingResponse(interactions, block.surface_id)) return null;
      return surface?.state === 'deleted' ? (
        <ClioStatus label={t`${ph({ a2ui: PROTOCOL.a2ui })} surface removed`} value="cancelled" />
      ) : surface ? (
        <DeferredA2UISurface
          actionLifecycle={actionLifecycles?.[block.surface_id]}
          readOnly={readOnlySurfaces}
          registerClientMetadata={!readOnlySurfaces}
          surface={surface}
        />
      ) : (
        <ClioStatus
          label={t`${ph({ a2ui: PROTOCOL.a2ui })} surface unavailable`}
          value="unavailable"
        />
      );
    }
    case 'mcp_app':
      return (
        <McpAppReopenableCard
          block={block}
          repository={mcpAppRepository}
          sessionId={messageSessionId}
        />
      );
    case 'citation':
      return (
        <ExternalLink
          className="inline-flex items-center gap-1.5 text-sm text-primary underline-offset-4 hover:underline"
          href={block.uri}
        >
          {block.label}
          <ExternalLinkIcon aria-hidden="true" className="size-3" />
        </ExternalLink>
      );
    case 'diff':
      return <TranscriptDiffCard block={block} onOpenFile={onOpenFile} />;
    case 'error':
      return (
        <ReplyError
          block={block}
          messageId={messageId}
          onRetryMessage={onRetryMessage}
          replyStarted={replyStarted}
          retrying={retryingMessageId !== undefined && retryingMessageId === messageId}
          sessionId={messageSessionId}
        />
      );
    case 'routing':
      if (block.label === 'Unknown' && !block.detail) return null;
      return (
        <div className="flex items-start gap-2 rounded-lg border bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
          <RouteIcon aria-hidden="true" className="mt-px size-3.5 shrink-0" />
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p>{block.label}</p>
            {block.detail ? (
              <p className="mt-0.5 whitespace-pre-line text-foreground">{block.detail}</p>
            ) : null}
          </div>
        </div>
      );
    case 'resource':
      // Reached only for a lone resource block; a run of adjacent ones is
      // grouped into a single grid by MessageBlockSequence below.
      return (
        <TranscriptResourceAttachments
          blocks={[block]}
          onOpen={onOpenResource}
          resources={resources}
        />
      );
    case 'context_reference': {
      const review = commentReview(block);
      return review ? (
        <CommentReviewChip block={block} onOpenReference={onOpenReference} review={review} />
      ) : (
        <ContextReferenceLink block={block} onOpenReference={onOpenReference} />
      );
    }
    case 'summon':
      return <SummonChip block={block} />;
    case 'unknown':
      return (
        <Alert>
          <AlertTriangleIcon aria-hidden="true" />
          <AlertTitle>{t`New message content`}</AlertTitle>
          <AlertDescription>
            {t`This service sent a ${ph({ type: humanizeProtocolValue(block.original_type) })} block that this version cannot display yet. The rest of the conversation remains available.`}
          </AlertDescription>
        </Alert>
      );
  }
}

function sentInlineReferences(blocks: readonly MessageBlock[]) {
  const references = blocks.filter(
    (block): block is InlineReferenceBlock =>
      (block.type === 'context_reference' && !commentReview(block)) || block.type === 'summon',
  );
  const texts = blocks.flatMap((block) =>
    block.type === 'text' && !block.streaming ? [sentDataReferences(block.text).text] : [],
  );
  return { references, shown: inlinedReferenceIds(texts, references) };
}

export function MessageBlockSequence({
  blocks,
  messageBlocks,
  resourcesFirst = false,
  ...props
}: Omit<MessageBlockViewProps, 'block'> & {
  blocks: readonly MessageBlock[];
  /** The whole message's blocks, when `blocks` is one segment of it. */
  messageBlocks?: readonly MessageBlock[];
  resourcesFirst?: boolean;
}) {
  const uniqueBlocks = responseArtifactBlocks(
    foldCommentReviews([...new Map(blocks.map((block) => [block.id, block] as const)).values()]),
    props.artifacts,
  ).filter((block) => !(block.type === 'artifact' && props.omittedArtifactBlockIds?.has(block.id)));
  const orderedBlocks = resourcesFirst
    ? [
        ...uniqueBlocks.filter((block) => block.type === 'resource'),
        ...uniqueBlocks.filter((block) => block.type !== 'resource'),
      ]
    : uniqueBlocks;
  const rendered: ReactNode[] = [];
  const inlineDiffTools = orderedBlocks.flatMap((block) => {
    if (block.type !== 'tool') return [];
    const tool = props.tools[block.tool_id];
    return tool && toolOutputDiffKey(tool) ? [tool] : [];
  });
  // An answer a hook revised folds behind the hook's `revised` notice.
  const revisions = answerRevisions(messageBlocks ?? orderedBlocks);
  // A sent message shows each reference where it was typed; the rest stay below it.
  const inline = props.compactReferences
    ? sentInlineReferences(messageBlocks ?? orderedBlocks)
    : undefined;
  const replyStarted = (messageBlocks ?? orderedBlocks).some(
    (block) => block.type === 'text' && block.text.trim().length > 0,
  );
  let index = 0;

  while (index < orderedBlocks.length) {
    const block = orderedBlocks[index];
    if (!block) break;
    const keyIndex = index;

    if (block.type === 'text' && revisions.has(block.id)) {
      index += 1;
      continue;
    }

    if (block.type === 'notice' && block.source === ANSWER_HOOK_SOURCE) {
      const original = block.metadata?.revises ? revisions.get(block.metadata.revises) : undefined;
      // A check recorded before a later revision judged the original answer, not the one shown.
      const revisedLater = orderedBlocks
        .slice(index + 1)
        .some(
          (later) =>
            later.type === 'notice' &&
            later.source === ANSWER_HOOK_SOURCE &&
            later.code === 'revised',
        );
      rendered.push(
        <AnswerHookNotice
          block={block}
          checkedOriginal={revisedLater && String(block.code ?? '').startsWith('check_')}
          key={`${block.id}-${keyIndex}`}
          original={original}
          sessionId={props.messageSessionId}
        />,
      );
      index += 1;
      continue;
    }

    if (
      (block.type === 'context_reference' || block.type === 'summon') &&
      inline?.shown.has(block.id)
    ) {
      index += 1;
      continue;
    }

    if (block.type === 'diff' && inlineDiffTools.some((tool) => toolShowsDiff(tool, block))) {
      index += 1;
      continue;
    }

    if (block.type === 'resource') {
      const resourceBlocks: ResourceBlock[] = [];
      const firstBlockId = block.id;
      while (index < orderedBlocks.length) {
        const candidate = orderedBlocks[index];
        if (candidate?.type !== 'resource') break;
        resourceBlocks.push(candidate);
        index += 1;
      }
      rendered.push(
        <TranscriptResourceAttachments
          blocks={resourceBlocks}
          key={`resource-attachments-${firstBlockId}-${keyIndex}`}
          onOpen={props.onOpenResource}
          resources={props.resources}
        />,
      );
      continue;
    }

    if (block.type === 'artifact' && !props.artifacts[block.artifact_id]) {
      const unresolvedIds: string[] = [];
      const firstBlockId = block.id;
      while (index < orderedBlocks.length) {
        const candidate = orderedBlocks[index];
        if (!candidate || candidate.type !== 'artifact' || props.artifacts[candidate.artifact_id]) {
          break;
        }
        unresolvedIds.push(candidate.artifact_id);
        index += 1;
      }
      rendered.push(
        <ReferencedArtifactGroup
          artifactIds={unresolvedIds}
          key={`referenced-artifacts-${firstBlockId}-${keyIndex}`}
          onOpen={props.onOpenArtifact}
          sessionId={props.messageSessionId ?? ''}
        />,
      );
      continue;
    }

    if (block.type !== 'artifact') {
      rendered.push(
        <MessageBlockView
          block={block}
          inlineReferences={inline?.references}
          key={`${block.id}-${keyIndex}`}
          replyStarted={replyStarted}
          {...props}
        />,
      );
      index += 1;
      continue;
    }

    const artifacts: Artifact[] = [];
    const firstBlockId = block.id;
    while (index < orderedBlocks.length) {
      const candidate = orderedBlocks[index];
      if (!candidate || candidate.type !== 'artifact') break;
      const artifact = props.artifacts[candidate.artifact_id];
      if (!artifact) break;
      artifacts.push(artifact);
      index += 1;
    }
    rendered.push(
      <ClioArtifactAttachments
        artifacts={artifacts}
        key={`artifact-attachments-${firstBlockId}-${keyIndex}`}
        onOpen={props.onOpenArtifact}
      />,
    );
  }

  return rendered;
}
