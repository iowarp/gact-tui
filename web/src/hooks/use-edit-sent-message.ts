import type { Message, Session } from '@clio/core/v3';
import { toast } from 'sonner';
import { composerFailureReason, unreadableReply } from '@/components/clio/composer-failure';
import { sessionMessageBehavior } from '@/components/clio/session-behavior-options';
import { behaviorRefusal } from '@/lib/behavior-refusal';
import { editedMessage } from '@/lib/composer-prompt';
import { savePrompt } from '@/lib/composer-saved-prompts';
import { connectionScope } from '@/lib/connection-scope';
import { knownReasoningEffort } from '@/lib/reasoning-levels';
import { useConnectionSettings } from '@/providers/connection-provider';
import { withDraftAfter, type ComposerDraft } from './use-composer-draft';
import type { useSessionHistoryActions } from './use-session-history-actions';
import type { useSessionMutations } from './use-session-mutations';
import { useStableCallback } from './use-stable-callback';
import { t } from '@lingui/core/macro';

/**
 * Sends an edited message in place of the one the person sent: the conversation goes back to
 * before it, through the existing rewind, and the text is sent as a new message. A refused
 * rewind rejects and changes nothing. Once it was rewound nothing of the text may be lost,
 * so a send that fails puts it in the message box and says why.
 */
export function useEditSentMessage({
  draft,
  effort,
  history,
  mutations,
  session,
  setStarted,
  workspaceId,
}: {
  draft: ComposerDraft;
  effort?: string;
  history: Pick<ReturnType<typeof useSessionHistoryActions>, 'rewind'>;
  mutations: Pick<ReturnType<typeof useSessionMutations>, 'sendMessage'>;
  session: Session | undefined;
  /** Rewinding before the first message leaves none; the page stays a conversation. */
  setStarted: (started: boolean) => void;
  workspaceId: string;
}) {
  const { settings } = useConnectionSettings();
  const origin = `${connectionScope(settings)}:${workspaceId}`;
  return useStableCallback(async (message: Message, text: string): Promise<void> => {
    const { parts, prompt } = editedMessage(message, text);
    const box = draft.picks.draft;
    setStarted(true);
    try {
      await history.rewind.mutateAsync({ includeTarget: true, messageId: message.id });
    } catch (error) {
      setStarted(false);
      throw error;
    }
    try {
      await mutations.sendMessage({
        behavior: {
          ...sessionMessageBehavior(session),
          reasoning_effort: knownReasoningEffort(effort),
        },
        delivery: 'start',
        references: parts,
        text,
      });
    } catch (error) {
      setStarted(false);
      const typed = box?.read();
      const holds = Boolean(typed && (typed.text.trim() || typed.references.length));
      // What they were writing meanwhile makes way as it does for any other prompt.
      const aside = holds && typed ? savePrompt(typed, origin) : false;
      if (holds && typed && !aside) box?.write(withDraftAfter(typed.text, text), typed.references);
      else box?.write(prompt.text, prompt.references);
      const reason =
        behaviorRefusal(error)?.reason ?? composerFailureReason(error, t`The service rejected it.`);
      toast.error(
        unreadableReply(error) ? t`Message may have been sent` : t`Message was not sent`,
        {
          description: aside
            ? t`${reason} The edited message is in the message box. What you were writing is in Your prompts.`
            : t`${reason} The edited message is in the message box.`,
        },
      );
    }
  });
}
