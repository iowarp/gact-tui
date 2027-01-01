import type {
  Message,
  PendingInteraction,
  PendingInteractionResponse,
  ToolInvocation,
} from '@clio/core/v3';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { AttentionDraftContext, createAttentionDraftStore } from './attention-drafts';
import type { SessionSendInput } from '@/hooks/use-session-mutations';
import { useStableHandlers } from '@/hooks/use-stable-callback';
import { useShallowStable } from '@/hooks/use-shallow-stable';
import {
  ClioPendingInteractionsDock,
  type ClioPendingInteractionsProps,
} from './pending-interactions';
import { OnCoveringCanvas } from './covering-canvas';
import { AgentQuestionDialog } from './agent-question-dialog';
import { isInformationalInteraction, revealPendingInteraction } from './interaction-control';
import { PluginUpdateNotices } from './plugin-update-notice';
import { ComposerPlanDecision } from './plan-decision-dock';
import { pendingPlanReview } from './plan-decision-view';
import { useQuestionAnswering } from './use-question-answering';
import { useQuestionDrafts } from './question-answer-context';
import * as workspaceRouteState from './workspace-route-state';
import {
  questionSurfaceMetadata,
  usesSurfaceQuestionNotice,
  type SurfaceQuestionTarget,
} from '@clio/view-kit/a2ui/question-navigation';
import { followTranscriptLink, questionLink } from '@/lib/inline-question';
import { useLiveStore } from '@/store/live-store';

type Respond = (
  interaction: PendingInteraction,
  response: PendingInteractionResponse,
) => Promise<void>;

interface UseWorkspaceQuestionsInput {
  interactions: readonly PendingInteraction[];
  tools: readonly ToolInvocation[];
  messages: readonly Message[];
  sessionId: string;
  endpoint: string;
  focusComposer: () => void;
  /** Answer one interaction through its own response route. */
  respondInteraction: (input: {
    interaction: PendingInteraction;
    response: PendingInteractionResponse;
  }) => Promise<unknown>;
  send: (value: SessionSendInput) => Promise<unknown>;
  /** Reveal the owning child canvas without changing the central conversation. */
  revealSurfaceOwner?: (ownerSessionId: string) => boolean | void;
  /** The response tray's remaining props (surfaces, owner labels, errors, ...). */
  tray: Omit<ClioPendingInteractionsProps, 'interactions' | 'onResponse'>;
}

/**
 * The workspace's human-response wiring in one place: the answer handler every
 * surface shares, the agent's questions (inline cards, the composer answer
 * route, the notice), and the panel stacked on the composer -- the notice over
 * the response tray, which keeps the interactions the log does not own.
 */
export function useWorkspaceQuestions({
  interactions,
  tools,
  messages,
  sessionId,
  endpoint,
  focusComposer,
  respondInteraction,
  send,
  revealSurfaceOwner,
  tray,
}: UseWorkspaceQuestionsInput): {
  handleInteractionResponse: Respond;
  questionAnswering: ReturnType<typeof useQuestionAnswering>;
  pendingInteractionsPanel: ReactNode;
  /** Unsent decision state (plan mode, note), shared by every place an ask is answered. */
  drafts: ReturnType<typeof createAttentionDraftStore>;
} {
  const drafts = useMemo(
    () => createAttentionDraftStore(JSON.stringify([endpoint, sessionId])),
    [endpoint, sessionId],
  );
  const [opened, setOpened] = useState<{ sessionId: string; id: string }>();
  const openedId = opened?.sessionId === sessionId ? opened.id : undefined;
  const responseDrafts = useQuestionDrafts(endpoint, sessionId, interactions);
  const [surfaceTarget, setSurfaceTarget] = useState<SurfaceQuestionTarget>();
  const openSurfaceQuestion = useCallback(
    (interaction: PendingInteraction) => {
      const surfaceId = interaction.source.surface_id;
      if (!surfaceId) return;
      if (
        interaction.owner_session_id !== sessionId &&
        revealSurfaceOwner?.(interaction.owner_session_id) === false
      )
        return;
      setSurfaceTarget((previous) => ({
        sessionId: interaction.owner_session_id,
        surfaceId,
        answerAction: String(
          questionSurfaceMetadata(interaction)['a2ui_answer_action'] || 'question.submit',
        ),
        request: (previous?.request ?? 0) + 1,
      }));
    },
    [revealSurfaceOwner, sessionId],
  );
  const surfaceFor = useCallback(
    (interaction: PendingInteraction) => {
      const surfaceId = interaction.source.surface_id;
      return surfaceId
        ? (tray.surfaces?.[`${interaction.owner_session_id}:${surfaceId}`] ??
          tray.surfaces?.[surfaceId])
        : undefined;
    },
    [tray.surfaces],
  );
  const handleInteractionResponse = useCallback<Respond>(
    async (interaction, response) => {
      await respondInteraction({ interaction, response });
    },
    [respondInteraction],
  );
  const trayToolIds = tools.map((tool) => tool.id).join('\n');
  const trayInteractions = useMemo(
    () =>
      workspaceRouteState.responseTrayInteractions(interactions, new Set(trayToolIds.split('\n'))),
    [interactions, trayToolIds],
  );
  const goToQuestion = useCallback(
    (interaction: PendingInteraction) => {
      if (usesSurfaceQuestionNotice(interaction, surfaceFor(interaction))) {
        openSurfaceQuestion(interaction);
        return;
      }
      // Read live store messages first so SSE-delivered ask_user blocks are
      // always resolvable before React Query's transcript query refetches.
      const liveMessages = Object.values(useLiveStore.getState().entities.messages).filter(
        (candidate): candidate is Message => candidate.session_id === sessionId,
      );
      const link =
        questionLink(liveMessages, interaction) ?? questionLink(messages, interaction);
      if (link) {
        followTranscriptLink(link);
        if (trayInteractions.some((row) => row.id === interaction.id))
          revealPendingInteraction(interaction.id, { focus: false });
        return;
      }
      const surfaceId = interaction.source.surface_id;
      const invocationId = interaction.source.invocation_id;
      if (interaction.owner_session_id !== sessionId) {
        if (revealSurfaceOwner?.(interaction.owner_session_id) === false) return;
        if (invocationId || surfaceId) {
          setSurfaceTarget((previous) => ({
            sessionId: interaction.owner_session_id,
            invocationId: invocationId ?? undefined,
            surfaceId: surfaceId ?? undefined,
            answerAction: String(
              questionSurfaceMetadata(interaction)['a2ui_answer_action'] || 'question.submit',
            ),
            request: (previous?.request ?? 0) + 1,
          }));
        }
        if (trayInteractions.some((row) => row.id === interaction.id))
          revealPendingInteraction(interaction.id, { focus: false });
        return;
      }
      // When the reader scrolled far enough back in a paged session that the
      // newest page holding the question was evicted, route through
      // surfaceTarget so the conversation reloads the latest page and lands on
      // the Ask row once it arrives.
      if (invocationId) {
        setSurfaceTarget((previous) => ({
          sessionId,
          invocationId,
          surfaceId: surfaceId ?? undefined,
          answerAction: String(
            questionSurfaceMetadata(interaction)['a2ui_answer_action'] || 'question.submit',
          ),
          request: (previous?.request ?? 0) + 1,
        }));
        if (trayInteractions.some((row) => row.id === interaction.id))
          revealPendingInteraction(interaction.id, { focus: false });
        return;
      }
      if (trayInteractions.some((row) => row.id === interaction.id))
        revealPendingInteraction(interaction.id);
      else if (surfaceId) openSurfaceQuestion(interaction);
    },
    [
      messages,
      openSurfaceQuestion,
      revealSurfaceOwner,
      sessionId,
      surfaceFor,
      trayInteractions,
    ],
  );
  const questionAnswering = useQuestionAnswering({
    interactions,
    tools,
    messages,
    sessionId,
    focusComposer,
    respond: handleInteractionResponse,
    send,
    onGoToQuestion: goToQuestion,
  });
  // The log answers a plan in its card; while that card's decision is out of view (a long reply
  // follows it), the same decision waits over the composer.
  const anchoredPlan = pendingPlanReview(interactions, sessionId);
  const loggedPlan =
    anchoredPlan && !trayInteractions.some((row) => row.id === anchoredPlan.id)
      ? anchoredPlan
      : undefined;
  // Never dock an informational "enabled" card alongside a pending plan decision.
  const visibleTrayInteractions = useMemo(
    () =>
      anchoredPlan
        ? trayInteractions.filter((row) => !isInformationalInteraction(row))
        : trayInteractions,
    [anchoredPlan, trayInteractions],
  );
  // The dock renders again when a card's data changes, not on every streamed token.
  const surfaces = useShallowStable(tray.surfaces);
  const ownerLabels = useShallowStable(tray.ownerLabels);
  const artifacts = useShallowStable(tray.artifacts);
  const actionLifecycles = useShallowStable(tray.actionLifecycles);
  const dockProps = useStableHandlers({
    ...tray,
    surfaces,
    ownerLabels,
    artifacts,
    actionLifecycles,
    interactions: visibleTrayInteractions,
    onResponse: handleInteractionResponse,
    onOpenSurfaceQuestion: openSurfaceQuestion,
  });
  const pendingInteractionsPanel = (
    <AttentionDraftContext.Provider value={drafts}>
      {questionAnswering.context.answeringId ? questionAnswering.notice : null}
      {loggedPlan ? (
        <ComposerPlanDecision interaction={loggedPlan} onResponse={handleInteractionResponse} />
      ) : null}
      <AgentQuestionDialog
        interaction={interactions.find((row) => row.id === openedId && row.status === 'pending')}
        onClose={() => setOpened(undefined)}
        onResponse={handleInteractionResponse}
      />
      <PluginUpdateNotices sessionId={sessionId} />
      <OnCoveringCanvas>
        <ClioPendingInteractionsDock {...dockProps} />
      </OnCoveringCanvas>
    </AttentionDraftContext.Provider>
  );
  return {
    handleInteractionResponse,
    questionAnswering: {
      ...questionAnswering,
      context: {
        ...questionAnswering.context,
        responseDrafts,
        interactions,
        respond: handleInteractionResponse,
        openQuestion: (interaction: PendingInteraction) => {
          if (usesSurfaceQuestionNotice(interaction, surfaceFor(interaction)))
            openSurfaceQuestion(interaction);
          else if (trayInteractions.some((row) => row.id === interaction.id))
            revealPendingInteraction(interaction.id);
          else setOpened({ sessionId, id: interaction.id });
        },
        openSurfaceQuestion,
        goToQuestion,
        surfaceTarget,
        surfaces: tray.surfaces,
        refetchSurfaces: tray.onRefetchSurfaces,
      },
    },
    pendingInteractionsPanel,
    drafts,
  };
}
