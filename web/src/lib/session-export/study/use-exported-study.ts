import { useQuery } from '@tanstack/react-query';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

/** The study of a conversation as it was exported, or `in_study: false`. */
export function useExportedStudy(sessionId: string) {
  const repository = useRepository();
  const scope = connectionScope(useConnectionSettings().settings);
  return useQuery({
    queryKey: queryKeys.key('science-log', scope, sessionId),
    enabled: Boolean(sessionId),
    queryFn: ({ signal }) => repository.scienceLog(sessionId, signal),
    staleTime: Infinity,
    retry: false,
  });
}

/** The record of one tool call the study cites: its script, its files with their hashes, and its
 *  environment. Read when `enabled`. */
export function useTransformRecord(callId: string, enabled = true) {
  const repository = useRepository();
  const scope = connectionScope(useConnectionSettings().settings);
  return useQuery({
    queryKey: queryKeys.key('transform-record', scope, callId),
    enabled: Boolean(callId) && enabled,
    queryFn: ({ signal }) => repository.transformRecord(callId, signal),
    staleTime: Infinity,
    retry: false,
  });
}
