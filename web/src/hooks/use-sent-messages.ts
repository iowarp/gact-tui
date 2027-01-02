import {
  sessionMessageCursorKey,
  type EntityState,
  type Message,
  type TranscriptSnapshot,
} from '@clio/core/v3';
import {
  useInfiniteQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import {
  emptyPrompt,
  isPersonsMessage,
  messageComments,
  messagePrompt,
} from '@/lib/composer-prompt';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { TRANSCRIPT_PAGE_SIZE } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import { useRepository } from './use-repository';

type SentPages = InfiniteData<TranscriptSnapshot, string | undefined>;

/** The messages the person wrote in this conversation, newest first, without removed ones. */
function sentMessages(
  sessionId: string,
  entities: Pick<EntityState, 'deleted_message_cursors' | 'messages'>,
  pages: Pick<SentPages, 'pages'> | undefined,
): Message[] {
  const byId = new Map<string, Message>();
  for (const page of pages?.pages ?? [])
    for (const message of page.messages) byId.set(message.id, message);
  for (const message of Object.values(entities.messages))
    if (message.session_id === sessionId) byId.set(message.id, message);
  return [...byId.values()]
    .filter(
      (message) =>
        isPersonsMessage(message) &&
        !(
          sessionMessageCursorKey(sessionId, message.id) in (entities.deleted_message_cursors ?? {})
        ) &&
        (!emptyPrompt(messagePrompt(message, '')) || messageComments(message).length > 0),
    )
    .sort((left, right) => right.created_at.localeCompare(left.created_at));
}

const sentKey = (scope: string, sessionId: string) =>
  queryKeys.transcript(scope, sessionId, 'sent');

const heldPages = (client: QueryClient, scope: string, sessionId: string) =>
  client.getQueryData<SentPages>(sentKey(scope, sessionId));

/**
 * The messages the person sent in a conversation, reading back through the whole
 * transcript a page at a time. Mounted only while a list shows them: it follows the live
 * transcript, which the composer itself must not.
 */
export function useSentMessages(sessionId: string) {
  const repository = useRepository();
  const scope = connectionScope(useConnectionSettings().settings);
  const pages = useInfiniteQuery({
    enabled: Boolean(sessionId),
    queryKey: sentKey(scope, sessionId),
    queryFn: ({ pageParam, signal }) =>
      repository.transcript(sessionId, signal, {
        before: pageParam,
        limit: TRANSCRIPT_PAGE_SIZE,
        scope: 'active',
      }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: TranscriptSnapshot) => page.next_cursor ?? undefined,
  });
  const live = useLiveStore((state) => state.entities.messages);
  const removed = useLiveStore((state) => state.entities.deleted_message_cursors);
  const messages = useMemo(
    () => sentMessages(sessionId, { deleted_message_cursors: removed, messages: live }, pages.data),
    [live, pages.data, removed, sessionId],
  );
  return { messages, pages };
}

/**
 * The same messages for the arrow keys, read at the moment of a press so the composer does
 * not render on every streamed token. `readEarlier` fetches one more page of them, the
 * newest first. `missesNewest` is true when the reader scrolled so far back that the live
 * transcript let its newest part go, and no page was fetched yet.
 */
export function useSentMessageReader(sessionId: string) {
  const client = useQueryClient();
  const repository = useRepository();
  const scope = connectionScope(useConnectionSettings().settings);
  const read = useCallback(
    () =>
      sentMessages(
        sessionId,
        useLiveStore.getState().entities,
        heldPages(client, scope, sessionId),
      ),
    [client, scope, sessionId],
  );
  /** Whether an earlier page was there to read. */
  const readEarlier = useCallback(async (): Promise<boolean> => {
    const held = heldPages(client, scope, sessionId);
    const last = held?.pages.at(-1);
    if (!sessionId || (last && !last.next_cursor)) return false;
    const before = last?.next_cursor ?? undefined;
    const page = await repository.transcript(sessionId, undefined, {
      before,
      limit: TRANSCRIPT_PAGE_SIZE,
      scope: 'active',
    });
    client.setQueryData<SentPages>(sentKey(scope, sessionId), (now) =>
      now?.pageParams.includes(before)
        ? now
        : {
            pageParams: [...(now?.pageParams ?? []), before],
            pages: [...(now?.pages ?? []), page],
          },
    );
    return true;
  }, [client, repository, scope, sessionId]);
  const missesNewest = useCallback(
    () =>
      sessionId in useLiveStore.getState().detachedTranscriptSessions &&
      !heldPages(client, scope, sessionId),
    [client, scope, sessionId],
  );
  return { missesNewest, read, readEarlier };
}
