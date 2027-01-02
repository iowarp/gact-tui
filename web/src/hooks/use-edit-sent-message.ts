import type { Message, Session } from '@clio/core/v3';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { composerFailureReason, unreadableReply } from '@/components/clio/composer-failure';
import { sessionMessageBehavior } from '@/components/clio/session-behavior-options';
import { behaviorRefusal } from '@/lib/behavior-refusal';
import { commentSessionParts } from '@/lib/composer-annotations';
import { editedMessage, emptyPrompt } from '@/lib/composer-prompt';
import { toMessagePart } from '@/lib/composer-reference-domain';
import { savePrompt } from '@/lib/composer-saved-prompts';
import { connectionScope } from '@/lib/connection-scope';
import { knownReasoningEffort } from '@/lib/reasoning-levels';
import { useConnectionSettings } from '@/providers/connection-provider';
import {
  readDraftPrompt,
  withDraftAfter,
  writeDraftPrompt,
  type ComposerDraft,
} from './use-composer-draft';
import { sentWithQuery } from './use-sent-with';
import { useRepository } from './use-repository';
import type { useSessionHistoryActions } from './use-session-history-actions';
import type { useSessionMutations } from './use-session-mutations';
import { useStableCallback } from './use-stable-callback';
import { t } from '@lingui/core/macro';

/**
 * Sends an edited message in place of the one the person sent: the conversation goes back to
 * before it, through the existing rewind, and the text is sent as a new message. A refused
 * rewind rejects and changes nothing. Once it was rewound nothing of the text may be lost,
 * so a send that fails puts it in the message box and says why. It carries what the service
 * holds for the message it replaces, its comments with it.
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
  const connection = connectionScope(settings);
  const origin = `${connection}:${workspaceId}`;
  const queryClient = useQueryClient();
  const repository = useRepository();
  return useStableCallback(async (message: Message, text: string): Promise<void> => {
    // Read before the rewind, which removes the message that holds them.
    const sent = await queryClient.fetchQuery(
      sentWithQuery(repository, message, { connection, workspaceId }),
    );
    const edited = editedMessage(message, text, origin);
    const prompt = sent.change({ ...edited, comments: sent.comments });
    const parts = [
      ...prompt.references.map(({ reference }) => toMessagePart(reference)),
      ...prompt.files.flatMap(({ name, resource }) =>
        resource
          ? [
              {
                name,
                resource_id: resource.id,
                resource_revision: resource.revision,
                type: 'resource_ref' as const,
              },
            ]
          : [],
      ),
      ...(await commentSessionParts(prompt.comments)),
    ];
    const box = draft.picks.draft?.storageKey;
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
      const typed = box === undefined ? undefined : readDraftPrompt(box);
      const holds = typed !== undefined && !emptyPrompt(typed);
      // What they were writing meanwhile makes way as it does for any other prompt.
      const aside = holds && savePrompt(typed, origin);
      if (box !== undefined)
        writeDraftPrompt(
          box,
          holds && !aside
            ? {
                comments: [...typed.comments, ...prompt.comments],
                files: [...typed.files, ...prompt.files],
                references: typed.references,
                text: withDraftAfter(typed.text, text),
              }
            : prompt,
        );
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
