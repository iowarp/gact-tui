import { ActionAlertCard } from './action-alert-card';
import { responseArtifactBlocks } from '@/lib/artifact-presentation';
import type { A2UIActionLifecycle, A2UISurface, Artifact, MessageBlock } from '@clio/core/v3';
import { AlertTriangleIcon, ExternalLinkIcon, RouteIcon } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Plan,
  PlanAction,
  PlanDescription,
  PlanHeader,
  PlanTitle,
  PlanTrigger,
} from '@/components/ai-elements/plan';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { ClioA2UISurface } from './a2ui-surface';
import { useSuspendedA2uiViewer } from './a2ui-suspended-viewer';
import { A2uiViewerLease, A2uiViewerLeaseContext } from './a2ui-viewer-lease';
import { ExternalLink } from '@/components/ui/external-link';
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
import { TechnicalDetails } from './technical-details';
import { ClioStatus } from './status';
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
import { StateView, type StateAction, type StateViewProps } from './primitives/state-view';
import { tourAnchor } from '@/lib/school/anchors';
import { requestReportProblem } from '@/hooks/use-open-report-problem';
import { t, ph } from '@lingui/core/macro';

type ResourceBlock = Extract<MessageBlock, { type: 'resource' }>;

export function DeferredA2UISurface({
  actionLifecycle,
  surface,
}: {
  actionLifecycle?: A2UIActionLifecycle;
  surface: A2UISurface;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const target = useQuestionAnswer()?.surfaceTarget;
  const targeted = target?.sessionId === surface.session_id && target.surfaceId === surface.id;
  // Mount once so the reserved geometry is measured before a completed surface
  // can be suspended. This prevents the transcript from jumping when an older
  // map or chart re-enters the viewport.
  const [nearViewport, setNearViewport] = useState(true);
  const [reservedHeight, setReservedHeight] = useState(1);
  const [hasInteracted, setHasInteracted] = useState(false);
  const live = ['creating', 'updating', 'pending_action'].includes(surface.state);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || live || typeof IntersectionObserver === 'undefined') {
      setNearViewport(true);
      return;
    }

    const updateProximity = (intersecting = false) => {
      const rect = host.getBoundingClientRect();
      // A virtualized transcript can move the reserved host through a CSS
      // transform without the viewport observer reporting the new position.
      // Check its actual screen bounds on scroll too; otherwise a visible
      // completed surface can remain an empty 68px placeholder.
      setNearViewport(intersecting || (rect.top < window.innerHeight + 800 && rect.bottom > -800));
    };
    const observer = new IntersectionObserver(
      ([entry]) => updateProximity(entry?.isIntersecting ?? false),
      { rootMargin: '800px 0px' },
    );
    observer.observe(host);
    updateProximity();
    window.addEventListener('scroll', onScroll, true);
    function onScroll() {
      updateProximity();
    }
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [live, surface.id]);

  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !nearViewport || typeof ResizeObserver === 'undefined') return;
    const rememberHeight = () => {
      const height = Math.ceil(host.getBoundingClientRect().height);
      if (height > 1) setReservedHeight(height);
    };
    rememberHeight();
    const observer = new ResizeObserver(rememberHeight);
    observer.observe(host);
    return () => observer.disconnect();
  }, [nearViewport]);

  // Suspending a surface destroys its processor and unsent client data.
  // Keep a surface mounted after the person starts interacting with it, even
  // if scrolling or a transcript resize temporarily moves it out of view.
  const suspended = !(live || nearViewport || hasInteracted || targeted);
  // A suspended surface stays capturable: its viewer keeps one lease across mounting
  // and suspension, and a capture mounts it out of sight in its reserved height.
  const [lease] = useState(() => new A2uiViewerLease());
  const [captureMounts, setCaptureMounts] = useState(0);
  const mountForCapture = useCallback(
    (mounted: boolean) => setCaptureMounts((count) => Math.max(0, count + (mounted ? 1 : -1))),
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
          <ClioA2UISurface actionLifecycle={actionLifecycle} surface={surface} />
        </A2uiViewerLeaseContext.Provider>
      ) : null}
    </div>
  );
}

/** Keeps an A2UI surface from an unmounted virtualized row capturable without affecting scroll layout. */
export function SuspendedVirtualizedA2UISurface({
  actionLifecycle,
  surface,
}: {
  actionLifecycle?: A2UIActionLifecycle;
  surface: A2UISurface;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [lease] = useState(() => new A2uiViewerLease());
  const [captureMounts, setCaptureMounts] = useState(0);
  const mountForCapture = useCallback(
    (mounted: boolean) => setCaptureMounts((count) => Math.max(0, count + (mounted ? 1 : -1))),
    [],
  );
  useSuspendedA2uiViewer(hostRef, surface, lease, true, mountForCapture);
  const leaseContext = useMemo(() => ({ lease, suspended: true }), [lease]);
  const captureMounted = captureMounts > 0;
  return (
    <div
      aria-hidden="true"
      data-a2ui-viewport={captureMounted ? 'capture' : 'deferred'}
      data-slot="virtualized-a2ui-capture-host"
      inert
      ref={hostRef}
      style={
        captureMounted
          ? {
              position: 'fixed',
              left: -20000,
              top: 0,
              width: 'min(896px, calc(100vw - 96px))',
              pointerEvents: 'none',
            }
          : {
              position: 'fixed',
              left: -20000,
              top: 0,
              width: 1,
              height: 1,
              overflow: 'hidden',
              pointerEvents: 'none',
            }
      }
    >
      {captureMounted ? (
        <A2uiViewerLeaseContext.Provider value={leaseContext}>
          <ClioA2UISurface actionLifecycle={actionLifecycle} surface={surface} />
        </A2uiViewerLeaseContext.Provider>
      ) : null}
    </div>
  );
}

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
        <div className="flex items-center gap-2 rounded-lg border bg-muted/35 px-3 py-2 text-xs text-muted-foreground">
          <RouteIcon aria-hidden="true" className="size-3.5" />
          <span>{block.label}</span>
          {block.detail ? <span>{block.detail}</span> : null}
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
