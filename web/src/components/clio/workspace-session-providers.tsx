import type {
  AttentionSessionAvailability,
  PendingInteraction,
  PendingInteractionResponse,
} from '@clio/core/v3';
import { useMemo, type ReactNode } from 'react';
import { useConnectionSettings } from '@/providers/connection-provider';
import { A2uiSourceSignInHost } from './a2ui-source-sign-in';
import { AttentionDraftContext, createAttentionDraftStore } from './attention-drafts';
import { revealPendingInteraction } from './interaction-control';
import {
  QuestionAnswerContext,
  useQuestionDrafts,
  type QuestionAnswerState,
} from './question-answer-context';
import { TranscriptDisclosures } from './transcript-disclosures';
import { AttentionAvailabilityContext, hasAttentionCaptures } from '@/lib/attention-availability';
import {
  ConversationMessageSenderContext,
  type ConversationMessageSender,
} from '@/lib/conversation-message-sender';

const NOOP = () => undefined;

/**
 * Keep session state above the shell's desktop/mobile layout remounts. The shell and
 * left bar stay mounted across conversations; this state resets for each one, and the
 * page keys its conversation regions by endpoint and conversation.
 */
export function WorkspaceSessionProviders({
  children,
  sessionId,
  workspaceId,
  attention,
  interactions,
  onInteractionResponse,
  onSendMessage,
}: {
  children: ReactNode;
  sessionId: string;
  workspaceId: string;
  attention?: AttentionSessionAvailability;
  interactions?: readonly PendingInteraction[];
  onInteractionResponse?: (
    interaction: PendingInteraction,
    response: PendingInteractionResponse,
  ) => Promise<void>;
  onSendMessage?: ConversationMessageSender;
}) {
  const { settings } = useConnectionSettings();
  const drafts = useMemo(
    () =>
      interactions
        ? createAttentionDraftStore(JSON.stringify([settings.endpoint, sessionId]))
        : null,
    [interactions, sessionId, settings.endpoint],
  );
  const responseDrafts = useQuestionDrafts(settings.endpoint, sessionId, interactions ?? []);
  const questionAnswer = useMemo<QuestionAnswerState | null>(
    () =>
      interactions && onInteractionResponse
        ? {
            interactions,
            responseDrafts,
            respond: onInteractionResponse,
            openQuestion: (i) => revealPendingInteraction(i.id),
            startAnswer: NOOP,
            stopAnswer: NOOP,
          }
        : null,
    [interactions, onInteractionResponse, responseDrafts],
  );
  const inner =
    drafts && questionAnswer ? (
      <QuestionAnswerContext.Provider value={questionAnswer}>
        <AttentionDraftContext.Provider value={drafts}>{children}</AttentionDraftContext.Provider>
      </QuestionAnswerContext.Provider>
    ) : (
      children
    );
  return (
    <TranscriptDisclosures sessionId={sessionId}>
      <AttentionAvailabilityContext.Provider
        value={{ sessionId, available: hasAttentionCaptures(attention) }}
      >
        <ConversationMessageSenderContext.Provider value={onSendMessage}>
          <A2uiSourceSignInHost scope={`${settings.endpoint}:${sessionId}`} workspaceId={workspaceId}>
            {inner}
          </A2uiSourceSignInHost>
        </ConversationMessageSenderContext.Provider>
      </AttentionAvailabilityContext.Provider>
    </TranscriptDisclosures>
  );
}
