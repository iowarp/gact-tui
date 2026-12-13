import type { McpServerLogRun, McpServerLogScope } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRepository } from '@/hooks/use-repository';
import { appendLog, emptyLogWindow, prependLog, type LogLineWindow } from '@/lib/log-line-window';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

/** One ranged read of a server log. Unit: bytes. */
export const LOG_CHUNK_BYTES = 256 * 1024;
/** How often an open log of a running server checks for new output. Unit: ms. */
const LOG_GROWTH_POLL_MS = 3000;

/** What the last change to the window did, so the view can keep the reader's place. */
export type LogWindowChange = 'start' | 'end' | 'earlier' | 'later';

interface WindowState {
  runId: string;
  window: LogLineWindow;
  change: LogWindowChange;
  version: number;
}

/**
 * A stdio server's whole log, read by byte range around where the person reads:
 * the end first, earlier or later output as they scroll, and either end on request.
 * Nothing is capped; a run that is still being written grows into the window.
 */
export function useMcpServerLog({
  name,
  scope: givenScope,
  runId,
  enabled,
}: {
  name: string;
  scope: McpServerLogScope;
  /** A kept run; the newest when omitted. */
  runId?: string;
  enabled: boolean;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const { workspaceId, sessionId } = givenScope;
  const scope = useMemo(() => ({ workspaceId, sessionId }), [workspaceId, sessionId]);
  const runs = useQuery({
    queryKey: queryKeys.key('mcp-server-log-runs', settings.endpoint, name, workspaceId, sessionId),
    queryFn: ({ signal }) => repository.mcpServerLogRuns(name, scope, signal),
    enabled,
    refetchInterval: (query) =>
      query.state.data?.runs.some((run) => run.current) ? LOG_GROWTH_POLL_MS : false,
  });
  const run: McpServerLogRun | undefined = runId
    ? runs.data?.runs.find((row) => row.run_id === runId)
    : runs.data?.runs[0];
  const size = run?.bytes ?? 0;
  const selectedRunId = run?.run_id ?? '';

  const [state, setState] = useState<WindowState>();
  const [loading, setLoading] = useState<LogWindowChange>();
  const [error, setError] = useState<Error>();
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  const epoch = useRef(0);
  const busy = useRef(-1);

  const read = useCallback(
    async (target: string, start: number, end: number) => {
      const bytes = await repository.readMcpServerLog(name, {
        ...scope,
        runId: target,
        range: { start, end: end - 1 },
      });
      // A service that ignored Range sent the whole log: keep only the asked-for bytes.
      return bytes.length > end - start ? bytes.slice(start, end) : bytes;
    },
    [repository, name, scope],
  );

  const run_ = useCallback(
    async (
      change: LogWindowChange,
      next: (current: WindowState | undefined, mine: number) => Promise<LogLineWindow | undefined>,
      reset: boolean,
    ) => {
      if (reset) epoch.current += 1;
      else if (busy.current === epoch.current) return;
      const mine = epoch.current;
      busy.current = mine;
      setLoading(change);
      try {
        const window = await next(stateRef.current, mine);
        if (mine !== epoch.current || !window) return;
        setError(undefined);
        setState((current) => ({
          runId: selectedRunId,
          window,
          change,
          version: (current?.version ?? 0) + 1,
        }));
      } catch (reason) {
        if (mine === epoch.current) setError(reason as Error);
      } finally {
        if (busy.current === mine) {
          busy.current = -1;
          setLoading(undefined);
        }
      }
    },
    [selectedRunId],
  );

  const goToEnd = useCallback(() => {
    if (!selectedRunId) return;
    void run_(
      'end',
      async (current) => {
        if (current?.runId === selectedRunId && current.window.end >= size) return current.window;
        const from = Math.max(0, size - LOG_CHUNK_BYTES);
        const bytes = size ? await read(selectedRunId, from, size) : new Uint8Array(0);
        return appendLog(emptyLogWindow(from), bytes);
      },
      true,
    );
  }, [run_, read, selectedRunId, size]);

  const goToStart = useCallback(() => {
    if (!selectedRunId) return;
    void run_(
      'start',
      async (current) => {
        if (current?.runId === selectedRunId && current.window.start === 0) return current.window;
        const to = Math.min(size, LOG_CHUNK_BYTES);
        const bytes = to ? await read(selectedRunId, 0, to) : new Uint8Array(0);
        return appendLog(emptyLogWindow(0), bytes);
      },
      true,
    );
  }, [run_, read, selectedRunId, size]);

  const loadEarlier = useCallback(() => {
    const current = stateRef.current;
    if (!current || current.runId !== selectedRunId || current.window.start <= 0) return;
    void run_(
      'earlier',
      async (latest) => {
        if (!latest) return undefined;
        const { start } = latest.window;
        const from = Math.max(0, start - LOG_CHUNK_BYTES);
        return prependLog(latest.window, await read(selectedRunId, from, start));
      },
      false,
    );
  }, [run_, read, selectedRunId]);

  const loadLater = useCallback(() => {
    const current = stateRef.current;
    if (!current || current.runId !== selectedRunId || current.window.end >= size) return;
    void run_(
      'later',
      async (latest) => {
        if (!latest) return undefined;
        const { end } = latest.window;
        const to = Math.min(size, end + LOG_CHUNK_BYTES);
        const bytes = await read(selectedRunId, end, to);
        return bytes.length ? appendLog(latest.window, bytes) : undefined;
      },
      false,
    );
  }, [run_, read, selectedRunId, size]);

  // A newly chosen run opens at its end, like a terminal.
  const opened = state?.runId === selectedRunId;
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- starts the read of the chosen run.
    if (enabled && selectedRunId && !opened) goToEnd();
  }, [enabled, selectedRunId, opened, goToEnd]);

  return {
    runs,
    run,
    size,
    window: opened ? state?.window : undefined,
    change: opened ? state?.change : undefined,
    version: opened ? (state?.version ?? 0) : 0,
    loading,
    error,
    goToStart,
    goToEnd,
    loadEarlier,
    loadLater,
  };
}
