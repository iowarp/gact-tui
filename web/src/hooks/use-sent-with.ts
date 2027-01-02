import type { ClioRepository, Message } from '@clio/core/v3';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { useParams } from 'react-router-dom';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { readSentWith } from '@/lib/returned-prompt';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';

/** What the person read about a message's attachments still holds when they send it. */
const SENT_WITH_STALE_MS = 60_000;

export const sentWithQuery = (
  repository: ClioRepository,
  message: Message,
  at: { connection: string; workspaceId: string },
) =>
  queryOptions({
    queryFn: () => readSentWith(repository, message, at),
    queryKey: queryKeys.transcript(at.connection, message.session_id, `sent-with:${message.id}`),
    retry: false,
    staleTime: SENT_WITH_STALE_MS,
  });

/** What a sent message carried, and what of it is gone, while the person edits it. */
export function useSentWith(message: Message) {
  const repository = useRepository();
  const connection = connectionScope(useConnectionSettings().settings);
  const { workspaceId = '' } = useParams();
  return useQuery(sentWithQuery(repository, message, { connection, workspaceId }));
}
