import type {
  ComposerMessagePart,
  MessageBehavior,
  MessageDelivery,
  QueuedMessage,
} from '@clio/core/v3';
import { QueuedMessageReorderConflictError } from '@clio/core/v3';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { queryKeys } from '@/lib/query-keys';
import { invalidateQueriesInBackground } from '@/lib/query-invalidation';
import {
  beginQueryWrite,
  finishQueryWriteError,
  finishQueryWriteSuccess,
  type QueryWriteTicket,
} from '@/lib/query-write-ownership';
import {
  useConnectionActionOrigin,
  type ConnectionActionOrigin,
} from './use-connection-action-origin';
import { useRepository } from './use-repository';

interface QueueActionOrigin extends ConnectionActionOrigin {
  sessionId: string;
  workspaceId: string;
  queueKey: ReturnType<typeof queryKeys.queuedMessages>;
}

interface ReorderMutationContext {
  origin: QueueActionOrigin;
  ticket: QueryWriteTicket;
  latest?: boolean;
}

/**
 * The session's queued messages and the edits made to them from the composer.
 *
 * Owned by the composer rather than the page: the queue's reads and pending
 * states re-render only the message box, and editing, deleting or reordering a
 * queued message leaves the transcript alone. Only promoting one changes the
 * conversation, so only that refreshes it.
 */
export function useComposerQueue({
  sessionId,
  workspaceId,
  reconcileTurnMode,
}: {
  sessionId: string;
  workspaceId: string;
  /** Moves the session to a message's mode before it starts a turn. */
  reconcileTurnMode: (behavior: MessageBehavior) => Promise<void>;
}) {
  const queryClient = useQueryClient();
  const repository = useRepository();
  const { scope, endpoint, captureOrigin, canInvalidateEndpointCache } =
    useConnectionActionOrigin();
  const queueKey = queryKeys.queuedMessages(endpoint, scope, sessionId);
  const queueActionPrefix = [
    ...queryKeys.sessionAction(endpoint, sessionId, 'queue'),
    scope,
  ] as const;

  const captureQueueOrigin = (): QueueActionOrigin => {
    const connectionOrigin = captureOrigin();
    return {
      ...connectionOrigin,
      sessionId,
      workspaceId,
      queueKey: queryKeys.queuedMessages(connectionOrigin.endpoint, connectionOrigin.scope, sessionId),
    };
  };

  const queuedMessages = useQuery({
    enabled: Boolean(sessionId),
    queryFn: ({ signal }) => repository.queuedMessages(sessionId, signal),
    queryKey: queueKey,
    notifyOnChangeProps: ['data'],
  });
  const adding =
    useIsMutating({ mutationKey: queryKeys.queueSend(endpoint, scope, sessionId) }) > 0;
  const busy = useIsMutating({ mutationKey: queueActionPrefix }) > 0;

  const invalidateQueue = (origin: QueueActionOrigin = captureQueueOrigin()) =>
    invalidateQueriesInBackground(queryClient, [
      origin.queueKey,
      ...(canInvalidateEndpointCache(origin)
        ? [queryKeys.allSessionReads(origin.endpoint)]
        : []),
    ]);

  const updateQueuedMessage = useMutation({
    mutationKey: [...queueActionPrefix, 'update'] as const,
    onMutate: captureQueueOrigin,
    mutationFn: ({ message, text }: { message: QueuedMessage; text: string }) =>
      repository.updateQueuedMessage(sessionId, message.id, {
        parts: replaceQueuedText(message.parts, text),
        revision: message.revision,
      }),
    onSuccess: (_data, _variables, origin) => invalidateQueue(origin),
  });

  const deleteQueuedMessage = useMutation({
    mutationKey: [...queueActionPrefix, 'delete'] as const,
    onMutate: captureQueueOrigin,
    mutationFn: (message: QueuedMessage) =>
      repository.deleteQueuedMessage(sessionId, message.id, message.revision),
    // A reply that could not be read may follow a delete that happened: re-read either way.
    onSettled: (_data, _error, _variables, origin) => invalidateQueue(origin),
  });

  const promoteQueuedMessage = useMutation({
    mutationKey: [...queueActionPrefix, 'promote'] as const,
    onMutate: captureQueueOrigin,
    mutationFn: async ({
      delivery,
      message,
    }: {
      delivery: MessageDelivery;
      message: QueuedMessage;
    }) => {
      if (delivery === 'start') await reconcileTurnMode(message.behavior);
      return repository.promoteQueuedMessage(sessionId, message.id, message.revision, delivery);
    },
    // Re-read on failure too: a reply that could not be read may follow a delivered message.
    onSettled: (_data, _error, _variables, origin) => {
      const target = origin ?? captureQueueOrigin();
      invalidateQueriesInBackground(queryClient, [
        target.queueKey,
        queryKeys.pendingSteers(target.endpoint, target.scope, target.sessionId),
        queryKeys.workspaceResources(target.endpoint, target.scope, target.workspaceId),
        ...(canInvalidateEndpointCache(target)
          ? [
              queryKeys.transcript(target.endpoint, target.sessionId),
              queryKeys.allSessionReads(target.endpoint),
            ]
          : []),
      ]);
    },
  });

  const reorderQueuedMessages = useMutation<
    QueuedMessage[],
    unknown,
    QueuedMessage[],
    ReorderMutationContext
  >({
    mutationKey: [...queueActionPrefix, 'reorder'] as const,
    onMutate: () => {
      const origin = captureQueueOrigin();
      const ticket = beginQueryWrite(queryClient, origin.queueKey);
      return { origin, ticket };
    },
    mutationFn: (messages: QueuedMessage[]) =>
      repository.reorderQueuedMessages(sessionId, messages),
    onSuccess: (messages, _variables, context) => {
      if (!context) {
        queryClient.setQueryData(queueKey, messages);
        return;
      }
      context.latest = finishQueryWriteSuccess(queryClient, context.ticket, () => {
        queryClient.setQueryData(context.origin.queueKey, messages);
      });
    },
    onError: (error, _variables, context) => {
      // A refused reorder still tells us what the service holds. Show that
      // rather than leaving the surface on an order the service rejected.
      const isConflict = error instanceof QueuedMessageReorderConflictError;
      if (!context) {
        if (isConflict) queryClient.setQueryData(queueKey, error.queuedMessages);
        return;
      }
      const isLatest = finishQueryWriteError(
        queryClient,
        context.ticket,
        error instanceof Error ? error.message : '',
        { retainError: false },
      );
      context.latest = isLatest;
      if (isLatest && isConflict) {
        queryClient.setQueryData(context.origin.queueKey, error.queuedMessages);
      }
    },
    onSettled: (_data, _error, _variables, context) => {
      if (context?.latest === false) return;
      invalidateQueue(context?.origin);
    },
  });

  return {
    /** A message is on its way into the queue (see `useSessionMutations().sendMessage`). */
    adding,
    busy,
    deleteQueuedMessage,
    messages: queuedMessages.data,
    promoteQueuedMessage,
    reorderQueuedMessages,
    updateQueuedMessage,
  };
}

function replaceQueuedText(parts: ComposerMessagePart[], text: string): ComposerMessagePart[] {
  const remaining = parts.filter((part) => part.type !== 'text');
  return text.trim() ? [{ text: text.trim(), type: 'text' }, ...remaining] : remaining;
}
