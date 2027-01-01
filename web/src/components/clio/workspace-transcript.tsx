import type {
  Artifact,
  RunState,
  Session,
  ToolInvocation,
  WorkspaceReference,
} from '@clio/core/v3';
import { AnimatePresence, LayoutGroup, useResetProjection } from 'motion/react';
import { useCallback, useLayoutEffect, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import type { useAttentionMode } from '@/hooks/use-attention-mode';
import { useLiveStreamHealthy } from '@/hooks/use-live-poll-interval';
import type { useRepository } from '@/hooks/use-repository';
import { useStableCallback } from '@/hooks/use-stable-callback';
import type { useSessionHistoryActions } from '@/hooks/use-session-history-actions';
import type { useSessionMutations } from '@/hooks/use-session-mutations';
import type { useWorkbenchNavigation } from '@/hooks/use-workbench-navigation';
import type { useWorkspaceData } from '@/hooks/use-workspace-data';
import type { useWorkspaceNavigationActions } from '@/hooks/use-workspace-navigation-actions';
import type { useWorkspaceResourceMap } from '@/hooks/use-workspace-resource-map';
import { isClioCoder, sessionExternalAgentMeta } from '@/lib/external-agents';
import { canForkSession, isSessionActive } from '@/lib/session-state';
import { ClioConversationWelcome } from './conversation-welcome';
import type { EditMessage } from './message-edit';
import { CheckpointRecovery } from './message-history-actions';
import { SessionAttentionTools } from './session-attention-tools';
import type { useWorkspaceQuestions } from './use-workspace-questions';
import { WorkspaceLiveConversation } from './workspace-live-projections';
import * as workspaceRouteState from './workspace-route-state';
import {
  TranscriptPresenceSurface,
  WorkspaceActionAlerts,
  WorkspaceTranscriptAlerts,
} from './workspace-route-surfaces';
import { t } from '@lingui/core/macro';

type WorkspaceData = ReturnType<typeof useWorkspaceData>;
type SessionMutations = ReturnType<typeof useSessionMutations>;

/**
 * The session's central column: transcript alerts, the attention banner, the
 * welcome screen or the live conversation, and the docked message box. The
 * attention heat and the way it is painted reach the conversation here.
 */
export function WorkspaceTranscript({
  surfaceRef,
  session,
  sessionId,
  workspaceId,
  state,
  data,
  mutations,
  history,
  navigation,
  attention,
  resources,
  repository,
  messageCount,
  damaged,
  navigationActions,
  showWelcome,
  dockedComposerHeight,
  composer,
  onEditMessage,
  onOpenReference,
  onOpenTasks,
  onInteractionResponse,
}: {
  surfaceRef: RefObject<HTMLElement | null>;
  session: Session;
  sessionId: string;
  workspaceId: string;
  state: RunState;
  data: Pick<
    WorkspaceData,
    | 'agentLabel'
    | 'artifacts'
    | 'interactions'
    | 'processes'
    | 'streamError'
    | 'subagents'
    | 'transcript'
    | 'transcriptError'
    | 'transcriptKey'
  >;
  mutations: Pick<
    SessionMutations,
    'actionCard' | 'cancelPendingSteer' | 'pendingSteers' | 'retry' | 'send'
  >;
  history: Pick<ReturnType<typeof useSessionHistoryActions>, 'fork' | 'rewind' | 'restore'>;
  navigation: Pick<
    ReturnType<typeof useWorkbenchNavigation>,
    'conversationNavigation' | 'openFlow' | 'openRun' | 'openSubagent' | 'revealWorkbench'
  >;
  attention: ReturnType<typeof useAttentionMode>;
  resources: ReturnType<typeof useWorkspaceResourceMap>;
  repository: ReturnType<typeof useRepository>;
  messageCount: number;
  /** The stored transcript cannot be read; its error stays visible with a removal offer. */
  damaged: boolean;
  navigationActions: ReturnType<typeof useWorkspaceNavigationActions>['navigationActions'];
  showWelcome: boolean;
  dockedComposerHeight: number;
  composer: (variant: 'docked' | 'welcome') => ReactNode;
  /** Sends an edited text in place of a message the person sent. */
  onEditMessage: EditMessage;
  onOpenReference: (reference: WorkspaceReference) => void;
  /** A background task's link opens the session's background tasks (Evidence). */
  onOpenTasks: () => void;
  onInteractionResponse: ReturnType<typeof useWorkspaceQuestions>['handleInteractionResponse'];
}) {
  const { transcript, transcriptError } = data;
  const streamHealthy = useLiveStreamHealthy();
  const [manualReloading, setManualReloading] = useState(false);
  const reloadTranscript = useCallback(() => {
    setManualReloading(true);
    void transcript.refetch().finally(() => setManualReloading(false));
  }, [transcript]);
  const catchUpSyncing = transcript.isPlaceholderData || !streamHealthy || manualReloading;

  const { actionCard, cancelPendingSteer, retry } = mutations;
  const peer = sessionExternalAgentMeta(session.metadata);
  const coder = isClioCoder(peer);
  const recoveryTarget = coder ? peer?.pendingRewindMessageId : undefined;
  const checkpointBusy = isSessionActive(state) || mutations.send.isPending;
  const { pendingMessageIds, cancellablePendingMessageIds } =
    workspaceRouteState.pendingSteerMessageIds(mutations.pendingSteers.data ?? []);
  const rewindToMessage = useStableCallback((messageId: string) =>
    history.rewind.mutateAsync({ messageId }),
  );
  const resetSharedLayout = useResetProjection();
  // Runs in the commit that changes session, before the next session's composer registers,
  // so it never resumes from the previous session's composer and no stale stack is retained.
  useLayoutEffect(() => () => resetSharedLayout(), [resetSharedLayout, sessionId]);
  const { revealWorkbench } = navigation;
  const openWork = useCallback(
    () => revealWorkbench({ kind: 'resources', section: 'work' }),
    [revealWorkbench],
  );
  const openToolCall = useCallback(
    (tool: ToolInvocation, label: string) =>
      revealWorkbench({ kind: 'tool-call', callId: tool.id, sessionId: tool.session_id, label }),
    [revealWorkbench],
  );
  const openReplyArtifacts = useCallback(
    (replyArtifacts: readonly Artifact[]) =>
      revealWorkbench({
        kind: 'resources',
        section: 'artifacts',
        artifactIds: replyArtifacts.map((artifact) => artifact.id),
      }),
    [revealWorkbench],
  );
  return (
    <section
      ref={surfaceRef}
      data-slot="session-transcript"
      className="relative flex h-full min-w-0 flex-col bg-background"
    >
      <WorkspaceTranscriptAlerts
        sessionFailed={
          session.state === 'failed' && transcript.data?.messages.at(-1)?.stop_reason !== 'error'
        }
        streamError={data.streamError}
        transcriptError={messageCount > 0 || damaged ? transcriptError : undefined}
        onRetry={reloadTranscript}
        removal={damaged ? { actions: navigationActions, session } : undefined}
      />
      {recoveryTarget ? (
        <CheckpointRecovery
          disabled={checkpointBusy || history.restore.isPending}
          onRecover={() => history.restore.mutate({ messageId: recoveryTarget, mode: 'recover' })}
        />
      ) : null}
      <SessionAttentionTools attention={attention} sessionId={sessionId} />
      <LayoutGroup>
        {/* popLayout already takes the leaving surface out of flow; letting presence
            "affect layout" would hand every transcript motion element a fresh context
            on each render of this section, re-rendering all rows' motion wrappers. */}
        <AnimatePresence initial={false} mode="popLayout" presenceAffectsLayout={false}>
          {showWelcome ? (
            <TranscriptPresenceSurface
              className="clio-scrollbar min-h-0 flex-1 overflow-y-auto py-8 max-lg:pl-3"
              key="welcome"
            >
              <div className="flex min-h-full items-center">
                <ClioConversationWelcome>{composer('welcome')}</ClioConversationWelcome>
              </div>
            </TranscriptPresenceSurface>
          ) : (
            <TranscriptPresenceSurface className="min-h-0 flex-1" key="conversation">
              <WorkspaceLiveConversation
                agentName={data.agentLabel}
                processes={data.processes}
                artifacts={data.artifacts}
                attentionData={attention.heat}
                attentionView={attention.view}
                bottomInset={dockedComposerHeight}
                error={transcriptError}
                onReload={reloadTranscript}
                hasEarlierMessages={Boolean(transcript.data?.next_cursor)}
                earlierCursor={transcript.data?.next_cursor ?? null}
                authoritativeActiveSurfaces={transcript.data?.scope === 'active'}
                awaitingFirstPage={transcript.isPending}
                catchUpSyncing={catchUpSyncing}
                loadingQueryKey={data.transcriptKey}
                onActionCardAction={actionCard.mutateAsync}
                {...navigation.conversationNavigation}
                onOpenReplyArtifacts={openReplyArtifacts}
                onOpenWork={openWork}
                onOpenReference={onOpenReference}
                onOpenTasks={onOpenTasks}
                onOpenToolCall={openToolCall}
                onInteractionResponse={onInteractionResponse}
                forkingMessageId={
                  history.fork.isPending && history.fork.variables
                    ? history.fork.variables
                    : undefined
                }
                onForkFromMessage={canForkSession(session) ? history.fork.mutateAsync : undefined}
                onOpenSubagent={navigation.openSubagent}
                onOpenFlow={navigation.openFlow}
                onOpenRun={navigation.openRun}
                onRewindToMessage={coder || peer?.checkpoints ? undefined : rewindToMessage}
                // Editing rewinds, so it is offered where the conversation can rewind to
                // any message rather than to a peer's checkpoints.
                onEditMessage={coder || peer?.checkpoints ? undefined : onEditMessage}
                editUnavailable={
                  checkpointBusy ? t`Wait for the reply, or stop it, to edit a message` : undefined
                }
                onRestoreCheckpoint={
                  coder && !checkpointBusy && !recoveryTarget
                    ? history.restore.mutateAsync
                    : undefined
                }
                onRetryMessage={retry.mutateAsync}
                cancellablePendingMessageIds={cancellablePendingMessageIds}
                cancellingPendingMessageId={
                  cancelPendingSteer.isPending ? cancelPendingSteer.variables : undefined
                }
                onCancelPendingSteer={cancelPendingSteer.mutateAsync}
                pendingMessageIds={pendingMessageIds}
                rewindingMessageId={
                  history.restore.isPending
                    ? history.restore.variables.messageId
                    : history.rewind.isPending
                      ? history.rewind.variables.messageId
                      : undefined
                }
                retryingMessageId={retry.isPending ? retry.variables : undefined}
                resources={resources}
                mcpAppRepository={repository}
                interactions={data.interactions}
                sessionId={sessionId}
                subagents={data.subagents}
                sessionState={state}
                sending={mutations.send.isPending}
                workspaceId={workspaceId}
              />
            </TranscriptPresenceSurface>
          )}
        </AnimatePresence>
        <WorkspaceActionAlerts
          actionError={actionCard.error?.message}
          retryError={retry.error?.message}
        />
        <AnimatePresence initial={false}>{showWelcome ? null : composer('docked')}</AnimatePresence>
      </LayoutGroup>
    </section>
  );
}
