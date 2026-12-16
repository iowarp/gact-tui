import { TransportError, type CodeSessionMetadata, type CodeSessionRecord } from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import { useCodeTransport } from '@/hooks/use-code-transport';
import { codeSessionsQuery } from '@/lib/code-api';
import { queryKeys } from '@/lib/query-keys';
import { ACTIVE_TRANSCRIPT_POLL_MS, RAIL_ACTIVITY_POLL_MS } from '@/lib/runtime-limits';
import { record, str } from './code-engine';

export function terminalLease(code?: CodeSessionMetadata) {
  return str(record(record(code).interactive_lease).lease_id);
}

export const terminalExplanation = () =>
  t`A terminal session is using this thread; changes will appear here when it ends.`;

export const isTerminalConflict = (error: unknown) =>
  error instanceof TransportError && error.code === 'code_interactive_open';

/** The terminal can take the thread between rendering an action and sending it. */
export function useTerminalConflict() {
  const { settings } = useCodeTransport();
  const client = useQueryClient();
  const explain = useCallback(
    (error: unknown) => {
      if (!isTerminalConflict(error)) return;
      void client.invalidateQueries({ queryKey: queryKeys.codeSessions(settings.endpoint) });
      return terminalExplanation();
    },
    [client, settings.endpoint],
  );
  const reject = useCallback(
    (error: unknown): never => {
      const message = explain(error);
      if (message) throw new Error(message, { cause: error });
      throw error;
    },
    [explain],
  );
  const notify = (error: unknown) => {
    const message = explain(error);
    if (message) toast.info(message);
    return Boolean(message);
  };
  const report = (error: unknown) => {
    if (!notify(error)) toast.error(error instanceof Error ? error.message : String(error));
  };
  return { notify, reject, report };
}

export function useTerminalLease(session: CodeSessionRecord | null, reload: () => void) {
  const { settings, transport } = useCodeTransport();
  const { endpoint } = settings;
  const client = useQueryClient();
  const id = session?.id;
  const lease = terminalLease(session?.metadata?.code);
  // Only the focused thread has an event stream. Reconcile the other rows too.
  useQuery({
    ...codeSessionsQuery(endpoint, transport),
    refetchOnMount: false,
    refetchInterval: lease ? ACTIVE_TRANSCRIPT_POLL_MS : RAIL_ACTIVITY_POLL_MS,
    notifyOnChangeProps: [],
  });
  const previous = useRef({ id, lease });
  useEffect(() => {
    const last = previous.current;
    previous.current = { id, lease };
    if (!id || last.id !== id || !last.lease || last.lease === lease) return;
    reload();
    void client.invalidateQueries({ queryKey: queryKeys.codeGit(endpoint, id) });
    void client.invalidateQueries({ queryKey: queryKeys.pendingInteractions(endpoint, id) });
  }, [client, endpoint, id, lease, reload]);
  return Boolean(lease);
}
