import { useCallback, useEffect } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  viewHostRequestedSchema,
  type PendingInteraction,
  type PendingInteractionResponse,
  type ViewOpening,
} from '@clio/core/v3';
import { useIsMobile } from '@clio/view-kit/react/use-mobile';
import { useRepository } from '@/hooks/use-repository';
import { isPendingInteractionEvent } from '@/hooks/use-session-live-stream';
import { explicitRetryAfterMs, startupRetryAfterMs } from '@/lib/connection-attempt';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { abortableDelay } from '@/lib/streaming/reconnect';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ClioPendingInteractions } from '../pending-interactions';
import { HostAsk } from './view-asks';

/** After a dropped stream, wait this long before listening again. Unit: ms. */
const RECONNECT_MS = 2_000;

/** Hear of the questions of a session no conversation is open for: a left-bar page's own. */
function useQuestionEvents(sessionId: string | undefined): void {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  useEffect(() => {
    if (!sessionId) return;
    const controller = new AbortController();
    const reread = () =>
      void queryClient.invalidateQueries({
        queryKey: queryKeys.pendingInteractions(scope, sessionId),
      });
    const listen = async () => {
      let cursor: string | undefined;
      while (!controller.signal.aborted) {
        let failure: unknown;
        try {
          for await (const frame of repository.stream(
            { connection_id: 'active', session_id: sessionId },
            cursor,
            controller.signal,
          )) {
            if (frame.cursor) cursor = frame.cursor;
            const { eventName = '' } = frame;
            if (eventName === 'stream.gap' || isPendingInteractionEvent(eventName)) reread();
          }
        } catch (error) {
          failure = error; // The stream dropped: it is opened again below.
        }
        if (controller.signal.aborted) return;
        await abortableDelay(
          controller,
          startupRetryAfterMs(failure) ??
            Math.max(RECONNECT_MS, explicitRetryAfterMs(failure) ?? 0),
        );
        reread();
      }
    };
    void listen();
    return () => controller.abort();
  }, [queryClient, repository, scope, sessionId]);
}

/** The questions of a session, and answering one. A conversation reads its own as it is open. */
function useQuestions(sessionId: string, enabled: boolean) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const { data } = useQuery({
    queryKey: queryKeys.pendingInteractions(scope, sessionId),
    queryFn: ({ signal }) => repository.pendingInteractionProjection(sessionId, true, signal),
    enabled,
    retry: false,
  });
  const respond = useCallback(
    async (interaction: PendingInteraction, response: PendingInteractionResponse) => {
      try {
        await repository.respondInteraction(sessionId, interaction.id, response);
      } finally {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.pendingInteractions(scope, sessionId),
        });
      }
    },
    [queryClient, repository, scope, sessionId],
  );
  const pending = (data?.interactions ?? []).filter(({ status }) => status === 'pending');
  return { pending, respond };
}

const asksForHost = ({ payload }: PendingInteraction): boolean =>
  payload?.tool_call?.tool_name === 'plugin_view_host';

/**
 * A host, method or sign-in that a view in a conversation needs the person's word for. The
 * conversation has the question too, and the person may be looking at the view alone: it is above
 * the view as well, and the first answer counts for both.
 */
export function ConversationHostAsks({ opening }: { opening: ViewOpening }) {
  const { pending, respond } = useQuestions(opening.session_id ?? '', false);
  return pending.flatMap((interaction) => {
    if (!asksForHost(interaction) || interaction.payload?.asked_by?.view !== opening.view)
      return [];
    const question = viewHostRequestedSchema.safeParse({
      ...(interaction.payload.tool_call?.input as object),
      opening: opening.id,
      plugin_title: opening.plugin_title,
      title: opening.title,
    });
    if (!question.success) {
      console.warn("A question of a plugin's view could not be read:", question.error);
      return [];
    }
    return [
      <HostAsk
        key={interaction.id}
        onAnswer={(_, allow) => respond(interaction, { action: allow ? 'allow' : 'deny' })}
        question={question.data}
      />,
    ];
  });
}

/**
 * What the person is asked because of a page, above the page, where no conversation shows it: a
 * left-bar page has a session of its own, and on a phone a tab covers its conversation. The
 * page cannot draw here.
 */
export function PageQuestions({
  leftBar = false,
  sessionId,
  view,
}: {
  leftBar?: boolean;
  sessionId: string;
  view: string;
}) {
  const covers = useIsMobile();
  useQuestionEvents(leftBar ? sessionId : undefined);
  const { pending: all, respond } = useQuestions(sessionId, leftBar);
  // The view has a question about a host itself, also beside its conversation.
  const pending = all.filter((interaction) => {
    const here = interaction.payload?.asked_by?.view === view;
    return !(here && asksForHost(interaction)) && (leftBar || (covers && here));
  });
  if (!pending.length) return null;
  return (
    <div className="max-h-1/2 shrink-0 overflow-auto border-b border-border p-3">
      <ClioPendingInteractions
        interactions={pending}
        onResponse={respond}
        viewedSessionId={sessionId}
      />
    </div>
  );
}
