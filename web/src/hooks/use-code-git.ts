import { useQuery } from '@tanstack/react-query';
import { CODE_GIT_STALE_TIME_MS, codeGitStatusQuery, getCodeGitDiff } from '@/lib/code-api';
import { useCodeTransport } from '@/hooks/use-code-transport';
import { queryKeys } from '@/lib/query-keys';

/** A Code thread's branch against its base; the thread's stream refreshes it as edits land. */
export function useCodeGitStatus(sessionId: string, enabled = true) {
  const { settings, transport } = useCodeTransport();
  return useQuery({
    ...codeGitStatusQuery(settings.endpoint, transport, sessionId),
    enabled: enabled && Boolean(sessionId),
  });
}

/** The thread's diff from its base, of one file or all of them. */
export function useCodeGitDiff(sessionId: string, path?: string) {
  const { settings, transport } = useCodeTransport();
  return useQuery({
    queryKey: [...queryKeys.codeGit(settings.endpoint, sessionId), 'diff', path ?? ''],
    queryFn: ({ signal }) => getCodeGitDiff(transport, sessionId, { path, signal }),
    staleTime: CODE_GIT_STALE_TIME_MS,
  });
}
