import type { PendingInteraction, Message as DomainMessage } from '@clio/core/v3';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BookmarkIcon, CircleSlashIcon, GlobeIcon, MapIcon } from 'lucide-react';
import { m } from 'motion/react';
import { memo, useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import { cn } from '@clio/view-kit/react/cn';
import { formatClockTime, formatDateTime } from '@clio/view-kit/react/locale-format';
import { queryKeys } from '@/lib/query-keys';
import { collectMessageBrowserTabs } from '@/lib/reply-browser-tabs';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { Message, MessageContent } from '@/components/ai-elements/message';
import { ChangedMessageNote } from './behavior-notice';
import { answerRevisions } from './answer-revisions';
import { MessageBlockSequence, ReplyErrorLine } from './conversation-message-blocks';
import { isPreservedA2uiMessage } from '@/lib/a2ui/rewind-guard';
import { ReplyFooter } from './reply-footer';
import { useBrowserPages } from './use-browser-pages';
import { mergeGroundedSources, trailingGroundedSources } from '@/lib/grounded-message-sources';
import { useTurnMemorySources } from '@/lib/turn-memory-sources';
import { replyAwaitingFirstBlock, replyEnding } from './reply-ending';
import { replyFailureActionLabels, replyFailureNeedsProviderInstall } from './reply-failure';
import { ReplyRecoveryActions } from './reply-failure-recovery';
import { ConversationTurn } from './conversation-turn';
import { ConversationInteractionActivity } from './conversation-interaction-activity';
import { turnEndingApprovalsForMessage } from './agent-answer-domain';
import type { TurnEnd } from './conversation-activity-lane';
import { VariantRunsForMessage } from './variant-runs-for-message';
import { subagentsForTool } from './subagent-tool-link';
import type { ConversationMessageRowProps } from './conversation-types';
import { specialMessageExecutionMode } from './conversation-message-projection';
import { isScheduleInjectionText, scheduleIdFromInjectionText } from './injection-presentation';
import { McpAppResponseMessageRow } from './conversation-message-projections';
import { ClioCompactionProgress } from './conversation-summarization';
import { useConversationTurn } from './use-conversation-turn';
import { useMessageAttentionIndex } from './use-message-attention-index';
import { turnSignInProvider } from '@/lib/turn-sign-in-provider';
import { turnModelExhausted } from '@/lib/turn-model-exhausted';
import { TurnFailureRecovery } from './turn-provider-sign-in';
import { useAttentionEvidenceTarget } from '@/hooks/use-attention-evidence-target';
import { completionFooterShown, MessageCompletionFooter } from './message-completion-footer';
import {
  DeferredMessageActions,
  MessageRowActions,
  PendingCancelButton,
} from './message-row-actions';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { MessageEditor } from './message-edit';
import { Tag } from './primitives/tag';
import { messageToolCallCounts } from './message-tool-call-counts';
import { ConversationForkCheckpoint } from './conversation-fork-checkpoint';
import { canGroupUserMessages, feedbackMessage } from './conversation-user-group';
import { ParentDelegationMessage } from './parent-delegation-message';
import { isParentDelegation } from './parent-delegation';
import { ConversationSummonedWork } from './conversation-summoned-work';
import { SessionOwnFlowRun } from './session-own-flow-run';
import { DiffusionCanvas } from './diffusion-canvas';
import { ConversationModelDivider } from './transcript-divider';
import type { ConversationModelBoundary } from './conversation-model-boundaries';
import { t } from '@lingui/core/macro';

function modelBoundaryKey(boundary: ConversationModelBoundary | undefined): string {
  const id = (model: ConversationModelBoundary['model']) =>
    model ? `${model.provider_id}/${model.model_id}` : '';
  return boundary ? `${id(boundary.model)}<${id(boundary.previous)}` : '';
}

export const ConversationMessageRow = memo(function ConversationMessageRow({
  message,
  index,
  start,
  recent,
  measureElement,
  virtualized = false,
  displayMode,
  onDisplayModeChange,
  mcpAppResponse,
  messageCompactions,
  modelBoundary,
  feedbackMessages,
  injectionMessages,
  injectionsGrouped = false,
  active = false,
  liveActivityId,
  responseContinued = false,
  responseContinuation = false,
  resumedBy,
  userContinuation = false,
  userContinued = false,
  turnPresentation,
  replyRecovery,
  showSignInCard = true,
  ...entities
}: ConversationMessageRowProps) {
  useAttentionEvidenceTarget(
    message.id,
    useCallback(() => onDisplayModeChange('full'), [onDisplayModeChange]),
  );
  const scheduleIdFromMessage = (() => {
    const extractFromBlocks = (blocks: DomainMessage['blocks']) => {
      for (const block of blocks) {
        if (block.type === 'injection' || block.type === 'text') {
          const scheduleId = scheduleIdFromInjectionText(block.text);
          if (scheduleId) return scheduleId;
        }
      }
      return '';
    };
    if (typeof message.metadata?.schedule_id === 'string' && message.metadata.schedule_id) {
      return message.metadata.schedule_id;
    }
    const own = extractFromBlocks(message.blocks);
    if (own) return own;
    for (const entry of injectionMessages ?? []) {
      if (typeof entry.metadata?.schedule_id === 'string' && entry.metadata.schedule_id) {
        return entry.metadata.schedule_id;
      }
      const fromEntry = extractFromBlocks(entry.blocks);
      if (fromEntry) return fromEntry;
    }
    return '';
  })();
  const isScheduledReply = Boolean(
    scheduleIdFromMessage ||
      message.metadata?.scheduled === true ||
      message.blocks.some((b) => b.type === 'injection' && b.source === 'schedule') ||
      injectionMessages?.some(
        (entry) =>
          entry.metadata?.scheduled === true ||
          entry.blocks.some(
            (b) =>
              (b.type === 'injection' && b.source === 'schedule') ||
              (b.type === 'text' && isScheduleInjectionText(b.text)),
          ),
      ),
  );
  const repository = useRepository();
  const queryClient = useQueryClient();
  const {
    scope: connectionOriginScope,
    endpoint,
    captureOrigin,
    canApplyLiveUi,
  } = useConnectionActionOrigin();
  const runAutomationAgain = useMutation({
    onMutate: captureOrigin,
    mutationFn: () => repository.runScheduleNow(scheduleIdFromMessage),
    onSuccess: async (_result, _variables, origin) => {
      const targetScope = origin?.scope ?? connectionOriginScope;
      const targetEndpoint = origin?.endpoint ?? endpoint;
      if (canApplyLiveUi(origin)) {
        toast.success(t`Automation started`);
      }
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.sessionObservability(targetScope, message.session_id),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('tasks', targetEndpoint, targetScope),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('run-snapshot', targetEndpoint, targetScope),
        }),
      ]);
    },
    onError: (error: Error, _variables, origin) => {
      if (canApplyLiveUi(origin)) {
        toast.error(t`Couldn’t start automation`, { description: error.message });
      }
    },
  });
  const {
    errorCode: emptyResponseErrorCode,
    errorMessage: emptyResponseErrorMessage,
    cancelledByPerson: emptyResponseWasClientCancelled,
    interruptedByService,
    resumedAndFinished,
    failureReason,
    retryable: canRetry,
  } = replyEnding(message, resumedBy, { active, scheduled: isScheduledReply });
  const awaitingFirstBlock = replyAwaitingFirstBlock(message, active);
  const signInProvider = showSignInCard ? turnSignInProvider(message.error_info) : undefined;
  const modelExhausted = turnModelExhausted(message.error_info);
  const pendingSteer = message.role === 'user' && entities.pendingMessageIds?.has(message.id);
  const onRetryMessage = entities.onRetryMessage;
  const failureActionLabels = replyFailureActionLabels(isScheduledReply);
  const retryReply = isScheduledReply
    ? canRetry && scheduleIdFromMessage
      ? () => runAutomationAgain.mutate()
      : undefined
    : canRetry && onRetryMessage
      ? () => void onRetryMessage(message.id)
      : undefined;
  const retryingReply = isScheduledReply
    ? runAutomationAgain.isPending
    : entities.retryingMessageId === message.id;
  const continuedAt = resumedBy
    ? {
        label: t`Show where it continued`,
        icon: null, // not Retry's arrow: this moves to the continuation, it repeats nothing
        onClick: () =>
          document
            .querySelector(`[data-message-id="${CSS.escape(resumedBy)}"]`)
            ?.scrollIntoView({ block: 'start' }),
      }
    : undefined;
  // An inline reply line (didn’t load, didn’t finish, cancelled) already names the outcome.
  const replyLineShown =
    message.role === 'assistant' &&
    ((message.blocks.length === 0 && !message.canvas && !awaitingFirstBlock) ||
      (Boolean(emptyResponseErrorMessage) && !emptyResponseWasClientCancelled) ||
      message.blocks.some((block) => block.type === 'error'));

  const turn = useConversationTurn(
    message,
    entities.tools,
    entities.tasks,
    entities.subagents,
    feedbackMessages,
    injectionMessages,
    turnPresentation,
  );
  const { linkedSubagentIds, residualBlocks } = turn;
  const turnEndingApprovals = useMemo(() => {
    if (message.role !== 'assistant') return [];
    const turnToolIds = turn.iterations.flatMap((iteration) =>
      iteration.tools.map((tool) => tool.id),
    );
    return turnEndingApprovalsForMessage(message, entities.interactions, turnToolIds);
  }, [entities.interactions, message, turn.iterations]);
  const inlineActivityInteractions = useMemo(() => {
    if (turnEndingApprovals.length === 0 || !entities.interactions) return entities.interactions;
    const hoistedIds = new Set(turnEndingApprovals.map((item) => item.id));
    return entities.interactions.filter((item) => !hoistedIds.has(item.id));
  }, [entities.interactions, turnEndingApprovals]);
  // A delegation is recorded inside an assistant turn by the runtime. Keep its
  // input visible before the response while retaining later prompts at their step.
  const leadingDelegations = [];
  for (const segment of turn.segments) {
    if (segment.kind !== 'block' || !isParentDelegation(segment.block)) break;
    leadingDelegations.push(segment.block);
  }
  const leadingDelegationIds = new Set(leadingDelegations.map((block) => block.id));
  const childIds = [
    ...linkedSubagentIds,
    ...message.blocks.flatMap((block) => (block.type === 'subagent' ? [block.subagent_id] : [])),
  ];
  const pendingChildIds = [...new Set(childIds)].filter((id) => {
    const child = entities.subagents[id];
    return child && !['completed', 'failed', 'cancelled', 'interrupted'].includes(child.state);
  });
  const awaitingChild = pendingChildIds.length > 0;
  const visibleResidualBlocks = residualBlocks.filter(
    (block) => block.type !== 'subagent' || !linkedSubagentIds.has(block.subagent_id),
  );
  // The final answer has begun once any answer text below the activity exists;
  // the activity then folds away, as a finished thinking step does.
  const answerStarted = visibleResidualBlocks.some(
    (block) => block.type === 'text' && block.text.trim().length > 0,
  );
  // While the turn runs, its calls stay as rows; they fold into counted rows once it ends.
  const turnLive =
    active ||
    (liveActivityId !== undefined &&
      turn.iterations.some((iteration) => iteration.id === liveActivityId));
  // A turn that ended without finishing marks its last run so, never as done.
  const turnEnd: TurnEnd | undefined =
    message.role !== 'assistant' || turnLive || resumedAndFinished
      ? undefined
      : emptyResponseWasClientCancelled
        ? 'stopped'
        : interruptedByService
          ? 'interrupted'
          : emptyResponseErrorCode ||
              emptyResponseErrorMessage ||
              message.blocks.some((block) => block.type === 'error')
            ? 'failed'
            : undefined;
  const executionMode = specialMessageExecutionMode(message);
  const messageAttentionIndex = useMessageAttentionIndex(entities.attentionData, message);
  const turnMemorySources = useTurnMemorySources(message, entities.tools, entities.workspaceId);
  const revisedBlockIds =
    message.role === 'assistant' ? answerRevisions(message.blocks) : undefined;
  const lastAnswerTextBlock =
    message.role === 'assistant'
      ? [...message.blocks]
          .reverse()
          .find(
            (block): block is Extract<(typeof message.blocks)[number], { type: 'text' }> =>
              block.type === 'text' &&
              !block.streaming &&
              block.text.trim().length > 0 &&
              !revisedBlockIds?.has(block.id),
          )
      : undefined;
  const lastAnswerTextBlockId = lastAnswerTextBlock?.id;
  const footerArtifactBlockIds = new Set<string>();
  const footerArtifacts = [];
  if (message.role === 'assistant') {
    for (const candidate of message.blocks) {
      if (candidate.type !== 'artifact') continue;
      const artifact = entities.artifacts[candidate.artifact_id];
      if (!artifact) continue;
      footerArtifactBlockIds.add(candidate.id);
      footerArtifacts.push(artifact);
    }
  }
  const rawBrowserTabs = useMemo(
    () => (message.role === 'assistant' ? collectMessageBrowserTabs(message, entities.tools) : []),
    [entities.tools, message],
  );
  const { data: liveBrowserPages } = useBrowserPages(message.session_id, {
    enabled: rawBrowserTabs.length > 0,
  });
  const footerBrowserTabs = useMemo(
    () =>
      rawBrowserTabs.length > 0
        ? collectMessageBrowserTabs(message, entities.tools, liveBrowserPages)
        : rawBrowserTabs,
    [entities.tools, liveBrowserPages, message, rawBrowserTabs],
  );
  const footerSources =
    message.role === 'assistant'
      ? lastAnswerTextBlock
        ? mergeGroundedSources(trailingGroundedSources(lastAnswerTextBlock.text), turnMemorySources)
        : !turnLive
          ? turnMemorySources
          : []
      : [];

  if (mcpAppResponse) {
    return (
      <McpAppResponseMessageRow
        index={index}
        measureElement={measureElement}
        messageId={message.id}
        recent={recent}
        response={mcpAppResponse}
        start={start}
        virtualized={virtualized}
      />
    );
  }
  const marked = entities.markedMessageIds?.has(message.id) ?? false;
  const actions = (
    <DeferredMessageActions
      keep={message.role !== 'assistant' || marked || (canRetry && !isScheduledReply)}
    >
      <MessageRowActions
        active={active}
        canRetry={canRetry && !isScheduledReply}
        entities={entities}
        message={message}
      />
    </DeferredMessageActions>
  );
  if (
    injectionsGrouped ||
    (responseContinuation && turnPresentation?.segments.length === 0 && !message.error_info)
  ) {
    return (
      <div
        data-index={index}
        data-message-id={message.id}
        data-response-continuation={responseContinuation || undefined}
        data-session-id={message.session_id}
        id={`message-${message.id}`}
        ref={measureElement}
        className={virtualized ? 'absolute left-0 top-0 h-0 w-full' : 'h-0'}
        // i18n-ignore: CSS transform
        style={virtualized ? { transform: `translateY(${start ?? 0}px)` } : undefined}
      />
    );
  }

  return (
    <div
      className={cn(
        virtualized ? 'absolute left-0 top-0' : 'relative',
        'w-full px-(--conversation-gutter) outline-none target:rounded-xl target:ring-2 target:ring-primary/50',
        responseContinued || userContinued ? 'pb-0' : 'pb-1',
      )}
      data-index={index}
      data-message-id={message.id}
      data-response-continuation={responseContinuation || undefined}
      data-user-continuation={userContinuation || undefined}
      data-selection-surface={message.role === 'assistant' ? 'agent-answer' : undefined}
      data-session-id={message.session_id}
      id={`message-${message.id}`}
      ref={measureElement}
      // i18n-ignore: CSS transform
      style={virtualized ? { transform: `translateY(${start ?? 0}px)` } : undefined}
      tabIndex={-1}
    >
      {entities.forkOrigin?.message_count === 0 && index === 0 ? (
        <ConversationForkCheckpoint
          origin={entities.forkOrigin}
          workspaceId={entities.workspaceId}
        />
      ) : null}
      {modelBoundary ? <ConversationModelDivider boundary={modelBoundary} /> : null}
      {message.role === 'assistant' && leadingDelegations.length > 0 ? (
        <ParentDelegationMessage message={{ ...message, blocks: leadingDelegations }} />
      ) : null}
      {message.role === 'system' && message.blocks.some(isParentDelegation) ? (
        <>
          <ParentDelegationMessage message={message} />
          <MessageBlockSequence
            blocks={message.blocks.filter((block) => !isParentDelegation(block))}
            messageId={message.id}
            messageSessionId={message.session_id}
            readOnlySurfaces={isPreservedA2uiMessage(message)}
            {...entities}
          />
        </>
      ) : message.role === 'system' &&
        message.blocks.length > 0 &&
        message.blocks.every((block) => block.type === 'injection') ? (
        <div className="py-1">
          <ConversationTurn
            iterations={turn.iterations}
            mode={displayMode}
            subagents={entities.subagents}
            messageSessionId={message.session_id}
          />
        </div>
      ) : (
        <m.div
          animate={{ opacity: 1 }}
          initial={{ opacity: recent ? 0 : 1 }}
          transition={{ duration: 0.16 }}
        >
          <Message
            className={cn('gap-1', message.role === 'assistant' && 'group/reply')}
            from={message.role === 'unknown' ? 'system' : message.role}
          >
            {message.role !== 'assistant' && message.role !== 'user' && !responseContinuation ? (
              <div
                className="mb-1 flex h-[22px] items-center gap-3 text-label font-medium text-muted-foreground"
                data-slot="conversation-message-sender"
              >
                <span>{message.role === 'system' ? t`System` : t`Unknown sender`}</span>
                <time dateTime={message.created_at} data-hint={formatDateTime(message.created_at)}>
                  {formatClockTime(message.created_at)}
                </time>
                <div className="ml-auto">{actions}</div>
              </div>
            ) : null}
            {/* While it is edited, its editor stands here and hides the message (`peer`). */}
            <MessageEditor
              message={message}
              onEdit={entities.onEditMessage}
              unavailable={entities.editUnavailable}
            />
            <div
              className={
                message.role === 'user'
                  ? 'group/prompt relative mb-2 peer-data-[slot=message-editor]:hidden ml-auto flex w-fit min-w-0 max-w-[85%] flex-col items-end sm:max-w-[72%]'
                  : undefined
              }
            >
              <MessageContent
                className={cn(
                  message.role === 'assistant' &&
                    'w-full gap-1 [&>[data-slot=harness-injection]:first-child]:mt-1.5',
                  message.role === 'user' && 'max-w-full',
                )}
              >
                {message.blocks.length === 0 &&
                message.role === 'assistant' &&
                !message.canvas &&
                !awaitingFirstBlock &&
                !injectionMessages?.length ? (
                  <>
                    <ReplyErrorLine
                      icon={emptyResponseWasClientCancelled ? CircleSlashIcon : undefined}
                      kind={
                        emptyResponseWasClientCancelled || resumedAndFinished ? 'marker' : 'error'
                      }
                      reason={
                        emptyResponseWasClientCancelled || resumedAndFinished
                          ? undefined
                          : (failureReason ?? t`No response content was recorded for this turn.`)
                      }
                      technical={emptyResponseWasClientCancelled ? undefined : message.error_info}
                      onRetry={retryReply}
                      retryLabel={failureActionLabels.label}
                      retryingLabel={failureActionLabels.busyLabel}
                      reportSessionId={resumedAndFinished ? undefined : message.session_id}
                      action={continuedAt}
                      retrying={retryingReply}
                      title={
                        emptyResponseWasClientCancelled
                          ? t`Reply cancelled`
                          : resumedAndFinished
                            ? t`The agent service restarted during this reply; it resumed and finished`
                            : interruptedByService
                              ? t`This reply was interrupted`
                              : t`This reply didn’t finish`
                      }
                    >
                      {replyRecovery ? (
                        <ReplyRecoveryActions
                          onForkFromMessage={entities.onForkFromMessage}
                          onRewindToMessage={entities.onRewindToMessage}
                          point={replyRecovery}
                        />
                      ) : null}
                    </ReplyErrorLine>
                    <TurnFailureRecovery
                      messageId={message.id}
                      modelExhausted={modelExhausted}
                      needsProviderInstall={replyFailureNeedsProviderInstall(message.error_info)}
                      onResend={retryReply}
                      resendLabel={failureActionLabels.label}
                      resending={retryingReply}
                      sessionId={message.session_id}
                      signInProvider={signInProvider}
                    />
                  </>
                ) : message.role === 'assistant' &&
                  (turnPresentation ||
                    turn.iterations.length > 0 ||
                    turn.segments.some(
                      (segment) => segment.kind === 'block' && isParentDelegation(segment.block),
                    ) ||
                    Boolean(feedbackMessages?.length)) ? (
                  <>
                    {(() => {
                      const visibleSegments = turn.segments.filter(
                        (segment) =>
                          !(
                            segment.kind === 'block' && leadingDelegationIds.has(segment.block.id)
                          ) &&
                          (segment.kind !== 'block' ||
                            segment.block.type !== 'subagent' ||
                            !linkedSubagentIds.has(segment.block.subagent_id)),
                      );
                      type GroupedSegment =
                        | (typeof visibleSegments)[number]
                        | {
                            kind: 'blocks';
                            blocks: Array<
                              Extract<(typeof visibleSegments)[number], { kind: 'block' }>['block']
                            >;
                          };
                      const groupedSegments: GroupedSegment[] = [];
                      for (const segment of visibleSegments) {
                        if (segment.kind === 'block' && !isParentDelegation(segment.block)) {
                          const prev = groupedSegments[groupedSegments.length - 1];
                          if (prev && prev.kind === 'blocks') {
                            prev.blocks.push(segment.block);
                          } else {
                            groupedSegments.push({ kind: 'blocks', blocks: [segment.block] });
                          }
                        } else {
                          groupedSegments.push(segment);
                        }
                      }
                      return groupedSegments.map((segment, segmentIndex, segments) =>
                        segment.kind === 'feedback' ? (
                          <ConversationMessageRow
                            {...entities}
                            key={segment.message.id}
                            message={segment.message}
                            userContinuation={canGroupUserMessages(
                              feedbackMessage(segments[segmentIndex - 1]),
                              segment.message,
                            )}
                            userContinued={canGroupUserMessages(
                              segment.message,
                              feedbackMessage(segments[segmentIndex + 1]),
                            )}
                            index={-1}
                            recent={false}
                            displayMode={displayMode}
                            onDisplayModeChange={onDisplayModeChange}
                          />
                        ) : segment.kind === 'blocks' ? (
                          <MessageBlockSequence
                            omitTrailingSourcesBlockId={lastAnswerTextBlockId}
                            omittedArtifactBlockIds={
                              footerArtifactBlockIds.size > 0 ? footerArtifactBlockIds : undefined
                            }
                            blocks={segment.blocks}
                            messageBlocks={message.blocks}
                            key={segment.blocks[0]?.id ?? `blocks-${segmentIndex}`}
                            messageId={message.id}
                            messageAttentionIndex={messageAttentionIndex}
                            messageSessionId={message.session_id}
                            readOnlySurfaces={isPreservedA2uiMessage(message)}
                            {...entities}
                            interactions={inlineActivityInteractions}
                          />
                        ) : segment.kind === 'block' ? (
                          <ParentDelegationMessage
                            key={segment.block.id}
                            message={{ ...message, blocks: [segment.block] }}
                          />
                        ) : (
                          <div key={segment.iterations[0]?.id}>
                            <ConversationTurn
                              followLiveActivity={segment.iterations.some(
                                (iteration) => iteration.id === liveActivityId,
                              )}
                              holdsWaitingCalls={
                                turnLive &&
                                segmentIndex ===
                                  segments.findLastIndex((later) => later.kind === 'iterations')
                              }
                              turnLive={
                                // Anything the agent did after these calls means it moved on.
                                turnLive &&
                                !segments
                                  .slice(segmentIndex + 1)
                                  .some((later) => later.kind !== 'feedback')
                              }
                              turnRunning={
                                // Anything the agent did after these calls (media, ParaView,
                                // text, compaction, or another block) closes the earlier lane
                                // so it folds into its counted row while the turn works on.
                                turnLive &&
                                !segments
                                  .slice(segmentIndex + 1)
                                  .some((later) => later.kind !== 'feedback')
                              }
                              turnEnd={
                                segmentIndex ===
                                segments.findLastIndex((later) => later.kind === 'iterations')
                                  ? turnEnd
                                  : undefined
                              }
                              answerStarted={answerStarted}
                              artifacts={entities.artifacts}
                              interactions={inlineActivityInteractions}
                              iterations={segment.iterations}
                              mcpAppRepository={entities.mcpAppRepository}
                              messageAttentionIndex={messageAttentionIndex}
                              messageSessionId={message.session_id}
                              mode={displayMode}
                              opensReply={segmentIndex === 0}
                              onOpenSubagent={entities.onOpenSubagent}
                              onOpenArtifact={entities.onOpenArtifact}
                              onOpenFile={entities.onOpenFile}
                              onInteractionResponse={entities.onInteractionResponse}
                              subagents={entities.subagents}
                            />
                          </div>
                        ),
                      );
                    })()}
                    <VariantRunsForMessage message={message} />
                    <ConversationSummonedWork metadata={message.metadata} />
                  </>
                ) : (
                  <>
                    <MessageBlockSequence
                      omitTrailingSourcesBlockId={lastAnswerTextBlockId}
                      omittedArtifactBlockIds={
                        footerArtifactBlockIds.size > 0 ? footerArtifactBlockIds : undefined
                      }
                      blocks={message.blocks}
                      messageId={message.id}
                      messageAttentionIndex={messageAttentionIndex}
                      messageSessionId={message.session_id}
                      readOnlySurfaces={isPreservedA2uiMessage(message)}
                      resourcesFirst={message.role === 'user'}
                      compactReferences={message.role === 'user'}
                      {...entities}
                      interactions={inlineActivityInteractions}
                    />
                    <VariantRunsForMessage message={message} />
                    <ConversationSummonedWork metadata={message.metadata} />
                  </>
                )}
                {message.role === 'assistant' ? (
                  <ReplyFooter
                    artifacts={footerArtifacts}
                    browserTabs={footerBrowserTabs}
                    onOpenArtifact={entities.onOpenArtifact}
                    sessionId={message.session_id}
                    sources={footerSources}
                  />
                ) : null}
                {message.role === 'assistant' && message.canvas ? (
                  <DiffusionCanvas canvas={message.canvas} />
                ) : null}
                {messageCompactions?.map((compaction) => (
                  <ClioCompactionProgress compaction={compaction} key={compaction.compaction_id} />
                ))}
                {message.role === 'assistant' &&
                message.blocks.length > 0 &&
                emptyResponseErrorMessage &&
                !emptyResponseWasClientCancelled &&
                !message.blocks.some((block) => block.type === 'error') ? (
                  <>
                    <ReplyErrorLine
                      kind={resumedAndFinished ? 'marker' : 'error'}
                      reason={resumedAndFinished ? undefined : failureReason}
                      technical={message.error_info}
                      onRetry={retryReply}
                      retryLabel={failureActionLabels.label}
                      retryingLabel={failureActionLabels.busyLabel}
                      reportSessionId={resumedAndFinished ? undefined : message.session_id}
                      action={continuedAt}
                      retrying={retryingReply}
                      title={
                        resumedAndFinished
                          ? t`The agent service restarted during this reply; it resumed and finished`
                          : interruptedByService
                            ? t`This reply was interrupted`
                            : t`This reply didn’t finish`
                      }
                    />
                    <TurnFailureRecovery
                      messageId={message.id}
                      modelExhausted={modelExhausted}
                      needsProviderInstall={replyFailureNeedsProviderInstall(message.error_info)}
                      onResend={retryReply}
                      resendLabel={failureActionLabels.label}
                      resending={retryingReply}
                      sessionId={message.session_id}
                      signInProvider={signInProvider}
                    />
                  </>
                ) : null}
                {message.role === 'assistant' && turnEndingApprovals.length > 0 ? (
                  <div className="flex min-w-0 flex-col gap-1" data-slot="turn-ending-approvals">
                    {turnEndingApprovals.map((interaction) => (
                      <div
                        className={interaction.status === 'pending' ? 'my-1.5' : undefined}
                        key={interaction.id}
                      >
                        <ConversationInteractionActivity
                          artifacts={entities.artifacts}
                          interaction={interaction}
                          onOpenArtifact={entities.onOpenArtifact}
                          onResponse={entities.onInteractionResponse}
                        />
                      </div>
                    ))}
                  </div>
                ) : null}
              </MessageContent>
              {message.role === 'user' ? <ChangedMessageNote message={message} /> : null}
              {message.role === 'user' ? (
                <div
                  // The spec's `.rft`: one 24px line under the bubble. With only the hover
                  // time and actions in it, a pointer screen gives it no room (spec `.ub`
                  // margin 8 + gap 4 to the next row): it shows beside the bubble's last
                  // line, in the free space, so it never covers the first row's columns.
                  className={cn(
                    'flex h-6 max-w-full items-center justify-end gap-3 whitespace-nowrap text-label text-muted-foreground',
                    !(pendingSteer || executionMode || marked) &&
                      'sm:pointer-events-none sm:absolute sm:right-full sm:bottom-1 sm:mr-2 sm:max-w-none',
                  )}
                  data-slot="user-message-actions"
                >
                  <div
                    className={cn(
                      'flex items-center gap-3',
                      // Time and actions show on hover; opacity, not visibility, keeps them focusable.
                      // They come first: hidden, they still take their width, and after the
                      // mode tag they pushed it off the bubble's edge (live 2026-11-18).
                      marked && entities.onMarkMessage
                        ? 'sm:pointer-events-auto sm:opacity-100'
                        : 'sm:pointer-events-none sm:opacity-0 sm:group-focus-within/prompt:pointer-events-auto sm:group-focus-within/prompt:opacity-100 sm:group-hover/prompt:pointer-events-auto sm:group-hover/prompt:opacity-100',
                    )}
                  >
                    <time
                      dateTime={message.created_at}
                      data-hint={formatDateTime(message.created_at)}
                    >
                      {formatClockTime(message.created_at)}
                    </time>
                    {actions}
                  </div>
                  {pendingSteer ? (
                    <>
                      {/* runs-attention: Queued is an empty ring and the word. */}
                      <StatusIndicator label={t`Queued`} tone="idle" />
                      <PendingCancelButton entities={entities} message={message} />
                    </>
                  ) : null}
                  {executionMode ? (
                    <span
                      aria-label={
                        executionMode === 'plan'
                          ? t`Sent in Plan mode`
                          : t`Sent in Deep research mode`
                      }
                      className="inline-flex"
                      role="img"
                    >
                      <Tag width="auto">
                        <span className="inline-flex items-center gap-1">
                          {executionMode === 'plan' ? (
                            <MapIcon aria-hidden="true" className="size-3" />
                          ) : (
                            <GlobeIcon aria-hidden="true" className="size-3" />
                          )}
                          {executionMode === 'plan' ? t`Plan` : t`Deep research`}
                        </span>
                      </Tag>
                    </span>
                  ) : null}
                  {marked && !entities.onMarkMessage ? (
                    <BookmarkIcon
                      aria-label={t`Marked message`}
                      className="size-3.5 shrink-0"
                      fill="currentColor"
                      role="img"
                    />
                  ) : null}
                </div>
              ) : null}
            </div>
            {message.role === 'assistant' ? (
              <MessageCompletionFooter
                active={active || awaitingChild || responseContinued}
                agentName={entities.agentName}
                message={message}
                outcomeShown={replyLineShown}
                {...messageToolCallCounts(message, entities.tools)}
              >
                {actions}
              </MessageCompletionFooter>
            ) : null}
            {message.role === 'assistant' &&
            canRetry &&
            !active &&
            !message.completed_at &&
            !message.stop_reason ? (
              <div className="flex h-6 items-center">{actions}</div>
            ) : message.role === 'assistant' &&
              marked &&
              !completionFooterShown(message, active || awaitingChild || responseContinued) ? (
              <div className="mb-1.5 flex h-6 items-center gap-1.5 text-label text-muted-foreground">
                <BookmarkIcon
                  aria-label={t`Marked message`}
                  className="size-3.5"
                  fill="currentColor"
                  role="img"
                />
                {t`Marked`}
              </div>
            ) : null}
          </Message>
          {message.role === 'user' ? (
            // The run the prompt started is the conversation's work, not part of the
            // right-aligned prompt: it lines up with the replies, at their width.
            <SessionOwnFlowRun messageId={message.id} sessionId={message.session_id} />
          ) : null}
        </m.div>
      )}
      {entities.forkOrigin?.message_id === message.id ? (
        <ConversationForkCheckpoint
          origin={entities.forkOrigin}
          workspaceId={entities.workspaceId}
        />
      ) : null}
    </div>
  );
}, conversationMessageRowPropsEqual);

interface MessageEntityRefs {
  artifacts: Set<string>;
  subagents: Set<string>;
  surfaces: Set<string>;
  tasks: Set<string>;
  tools: Set<string>;
  resources: Set<string>;
}

const messageEntityRefsCache = new WeakMap<DomainMessage, MessageEntityRefs>();

function messageEntityRefs(message: DomainMessage): MessageEntityRefs {
  const cached = messageEntityRefsCache.get(message);
  if (cached) return cached;
  const refs: MessageEntityRefs = {
    artifacts: new Set(),
    subagents: new Set(),
    surfaces: new Set(),
    tasks: new Set(),
    tools: new Set(),
    resources: new Set(),
  };
  for (const block of message.blocks) {
    if (block.type === 'artifact') refs.artifacts.add(block.artifact_id);
    else if (block.type === 'subagent' || block.type === 'agent_message')
      refs.subagents.add(block.subagent_id);
    else if (block.type === 'a2ui') refs.surfaces.add(block.surface_id);
    else if (block.type === 'task') refs.tasks.add(block.task_id);
    else if (block.type === 'tool') refs.tools.add(block.tool_id);
    else if (block.type === 'resource') refs.resources.add(block.resource_id);
  }
  messageEntityRefsCache.set(message, refs);
  return refs;
}

function referencedRowsEqual<T>(
  left: Record<string, T>,
  right: Record<string, T>,
  ids: ReadonlySet<string>,
): boolean {
  for (const id of ids) {
    if (left[id] !== right[id]) return false;
  }
  return true;
}

function linkedSubagentsEqual(
  left: ConversationMessageRowProps,
  right: ConversationMessageRowProps,
  toolIds: ReadonlySet<string>,
): boolean {
  for (const toolId of toolIds) {
    const leftRows = subagentsForTool(left.tools[toolId], left.subagents);
    const rightRows = subagentsForTool(right.tools[toolId], right.subagents);
    if (
      leftRows.length !== rightRows.length ||
      leftRows.some((row, index) => row !== rightRows[index])
    ) {
      return false;
    }
  }
  return true;
}

// The memo boundary's equality check is exported for a direct regression test:
// every callback prop the row closes over must be enumerated here, or a fresh
// callback the app passed down is silently discarded for a stale one.
// oxlint-disable-next-line react/only-export-components
export function conversationMessageRowPropsEqual(
  left: ConversationMessageRowProps,
  right: ConversationMessageRowProps,
): boolean {
  if (
    left.message !== right.message ||
    left.active !== right.active ||
    left.liveActivityId !== right.liveActivityId ||
    left.responseContinued !== right.responseContinued ||
    left.responseContinuation !== right.responseContinuation ||
    left.resumedBy !== right.resumedBy ||
    left.userContinuation !== right.userContinuation ||
    left.userContinued !== right.userContinued ||
    left.turnPresentation !== right.turnPresentation ||
    (Boolean(left.turnPresentation) &&
      (left.subagents !== right.subagents || left.interactions !== right.interactions)) ||
    left.feedbackMessages !== right.feedbackMessages ||
    left.injectionMessages !== right.injectionMessages ||
    left.injectionsGrouped !== right.injectionsGrouped ||
    left.displayMode !== right.displayMode ||
    left.index !== right.index ||
    left.start !== right.start ||
    left.recent !== right.recent ||
    left.measureElement !== right.measureElement ||
    left.virtualized !== right.virtualized ||
    left.forkingMessageId !== right.forkingMessageId ||
    left.markingMessageId !== right.markingMessageId ||
    (left.markedMessageIds?.has(left.message.id) ?? false) !==
      (right.markedMessageIds?.has(right.message.id) ?? false) ||
    left.onMarkMessage !== right.onMarkMessage ||
    left.rewindingMessageId !== right.rewindingMessageId ||
    left.retryingMessageId !== right.retryingMessageId ||
    left.cancellingPendingMessageId !== right.cancellingPendingMessageId ||
    left.onActionCardAction !== right.onActionCardAction ||
    left.onForkFromMessage !== right.onForkFromMessage ||
    left.onRewindToMessage !== right.onRewindToMessage ||
    left.onEditMessage !== right.onEditMessage ||
    (left.message.role === 'user' && left.editUnavailable !== right.editUnavailable) ||
    left.onRestoreCheckpoint !== right.onRestoreCheckpoint ||
    left.onRetryMessage !== right.onRetryMessage ||
    left.onCancelPendingSteer !== right.onCancelPendingSteer ||
    left.onInteractionResponse !== right.onInteractionResponse ||
    left.mcpAppRepository !== right.mcpAppRepository ||
    left.mcpAppResponse !== right.mcpAppResponse ||
    left.messageCompactions !== right.messageCompactions ||
    left.replyRecovery !== right.replyRecovery ||
    modelBoundaryKey(left.modelBoundary) !== modelBoundaryKey(right.modelBoundary) ||
    left.forkOrigin !== right.forkOrigin ||
    left.agentName !== right.agentName ||
    left.attentionData !== right.attentionData ||
    !routedInteractionsEqual(left, right, messageEntityRefs(left.message).tools) ||
    left.onOpenArtifact !== right.onOpenArtifact ||
    left.onOpenFile !== right.onOpenFile ||
    left.onOpenWork !== right.onOpenWork ||
    left.onOpenTasks !== right.onOpenTasks ||
    left.onOpenReference !== right.onOpenReference ||
    left.onOpenResource !== right.onOpenResource ||
    left.onOpenSubagent !== right.onOpenSubagent ||
    left.pendingMessageIds?.has(left.message.id) !==
      right.pendingMessageIds?.has(right.message.id) ||
    left.cancellablePendingMessageIds?.has(left.message.id) !==
      right.cancellablePendingMessageIds?.has(right.message.id)
  ) {
    return false;
  }
  const refs = messageEntityRefs(left.message);
  return (
    referencedRowsEqual(left.artifacts, right.artifacts, refs.artifacts) &&
    referencedRowsEqual(left.subagents, right.subagents, refs.subagents) &&
    referencedRowsEqual(left.surfaces, right.surfaces, refs.surfaces) &&
    referencedRowsEqual(left.tasks, right.tasks, refs.tasks) &&
    referencedRowsEqual(left.tools, right.tools, refs.tools) &&
    referencedRowsEqual(left.resources ?? {}, right.resources ?? {}, refs.resources) &&
    linkedSubagentsEqual(left, right, refs.tools)
  );
}

function routedInteractionsEqual(
  left: ConversationMessageRowProps,
  right: ConversationMessageRowProps,
  toolIds: ReadonlySet<string>,
): boolean {
  if (toolIds.size === 0) return true;
  const relevant = (rows: readonly PendingInteraction[] | undefined) =>
    (rows ?? []).filter((row) => row.source.invocation_id && toolIds.has(row.source.invocation_id));
  const leftRows = relevant(left.interactions);
  const rightRows = relevant(right.interactions);
  return (
    leftRows.length === rightRows.length &&
    leftRows.every((row, index) => row === rightRows[index]) &&
    // A plan review opens the artifact its payload names, not one of the message's blocks;
    // the registry can arrive after the transcript.
    rightRows.every((row) => {
      const artifactId = row.payload?.plan_exit?.artifact_ref?.artifact_id;
      return !artifactId || left.artifacts[artifactId] === right.artifacts[artifactId];
    })
  );
}
