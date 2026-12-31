import type { McpServerLogRun, McpServerLogScope } from '@clio/core/v3';
import { TransportError } from '@clio/core/v3';
import { ArrowDownToLineIcon, ArrowUpToLineIcon, DownloadIcon, HistoryIcon } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@clio/view-kit/react/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { useMcpServerLog } from '@/hooks/use-mcp-server-log';
import { useRepository } from '@/hooks/use-repository';
import { formatBytes } from '@clio/view-kit/react/format';
import { formatDateTime } from '@clio/view-kit/react/locale-format';
import { visibleLogLines } from '@/lib/log-line-window';
import { cn } from '@clio/view-kit/react/cn';
import { useInterfaceScale } from '@clio/view-kit/react/theme-values';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { RingSpinner } from '@clio/view-kit/react/ring-spinner';
import { StateView } from '@clio/view-kit/react/state-view';
import { downloadBytes } from '@clio/view-kit/a2ui/surface-export';
import { CopyAction } from './tool-compact-row';
import { t } from '@lingui/core/macro';

/** One no-wrap log line at the default interface size. Unit: CSS px. */
const LOG_LINE_HEIGHT_PX = 20;
/** Rows from a window edge at which the next chunk is read. */
const EDGE_ROWS = 60;
/** Rows drawn beyond each side of the view. */
const OVERSCAN_ROWS = 30;

function runLabel(run: McpServerLogRun): string {
  return formatDateTime(run.started_at || run.modified_at);
}

/** A log file named for its server and run, safe on every file system. */
function logFileName(server: string, runId: string): string {
  return `${server.replace(/[^\w.-]+/gu, '-')}-${runId}.log`;
}

/**
 * A local MCP server's whole output log, for a person: verbatim, opening at its
 * newest line, read by byte range as they scroll so a log of any size stays
 * smooth and every byte is reachable. Earlier runs the agent kept are one pick away.
 */
export function McpServerLogDialog({
  open,
  onOpenChange,
  name,
  title,
  scope,
  path,
  pathRunId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The server's canonical name or row id, as the log routes take it. */
  name: string;
  /** What the person calls the server. */
  title: string;
  scope: McpServerLogScope;
  /** Where the current run's log lives, and that run. */
  path?: string;
  pathRunId?: string;
}) {
  const repository = useRepository();
  const [runId, setRunId] = useState<string>();
  const log = useMcpServerLog({ name, scope, runId, enabled: open });
  const run = log.run;
  const [downloading, setDownloading] = useState(false);
  // Kept runs share a folder and differ only in their run id.
  const runPath =
    path && run && pathRunId && path.includes(pathRunId)
      ? path.replace(pathRunId, run.run_id)
      : path && run?.current
        ? path
        : undefined;

  const download = async () => {
    if (!run) return;
    setDownloading(true);
    try {
      const bytes = await repository.readMcpServerLog(name, { ...scope, runId: run.run_id });
      downloadBytes(bytes, 'text/plain', logFileName(title, run.run_id));
    } catch (error) {
      toast.error(t`Couldn’t download the log`, {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setDownloading(false);
    }
  };

  const missing =
    (log.error instanceof TransportError && log.error.code === 'mcp_stderr_log_not_found') ||
    (log.runs.data && !log.runs.data.runs.length);
  const failure = log.runs.error ?? (missing ? undefined : log.error);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setRunId(undefined);
        onOpenChange(next);
      }}
    >
      <DialogContent
        className="flex h-[calc(100dvh-var(--app-banner-offset,0px)-2rem)] flex-col sm:h-[min(44rem,calc(100dvh-var(--app-banner-offset,0px)-2rem))] gap-3 overflow-hidden sm:max-w-5xl"
        data-log-viewer="mcp-server"
      >
        <DialogHeader>
          <DialogTitle>{t`Output of ${title}`}</DialogTitle>
          <DialogDescription>
            {run
              ? run.current
                ? t`Running now, started ${runLabel(run)}, ${formatBytes(run.bytes)}`
                : t`Started ${runLabel(run)}, ${formatBytes(run.bytes)}`
              : t`Everything the server wrote to its error output, as it wrote it.`}
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <Button
                className="cursor-pointer"
                disabled={!log.runs.data?.runs.length}
                size="sm"
                variant="outline"
              >
                <HistoryIcon aria-hidden="true" />
                {t`Earlier runs`}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-64">
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                {t`The last 10 runs are kept.`}
              </DropdownMenuLabel>
              <DropdownMenuRadioGroup onValueChange={setRunId} value={run?.run_id ?? ''}>
                {log.runs.data?.runs.map((row) => (
                  <DropdownMenuRadioItem
                    key={row.run_id}
                    className="cursor-pointer"
                    data-hint={row.run_id}
                    value={row.run_id}
                  >
                    <span className="min-w-0 flex-1 truncate">{runLabel(row)}</span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {row.current
                        ? t`Running now, ${formatBytes(row.bytes)}`
                        : formatBytes(row.bytes)}
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <div className="ml-auto flex items-center gap-0.5">
            <IconButton
              disabled={!run || log.window?.start === 0}
              icon={<ArrowUpToLineIcon aria-hidden="true" />}
              label={t`Go to the start`}
              onClick={log.goToStart}
            />
            <IconButton
              disabled={!run}
              icon={<ArrowDownToLineIcon aria-hidden="true" />}
              label={t`Go to the newest output`}
              onClick={log.goToEnd}
            />
            {runPath ? <CopyAction label={t`Copy log location`} value={runPath} /> : null}
            <Button
              className="cursor-pointer"
              disabled={!run || downloading}
              onClick={() => void download()}
              size="sm"
              variant="ghost"
            >
              {downloading ? (
                <RingSpinner className="size-3.5" />
              ) : (
                <DownloadIcon aria-hidden="true" />
              )}
              {t`Download`}
            </Button>
          </div>
        </div>
        {failure ? (
          <StateView
            action={{
              label: t`Retry`,
              onClick: () => {
                if (log.runs.error) void log.runs.refetch();
                else log.goToEnd();
              },
            }}
            detail={failure.message}
            kind="error"
            size="panel"
            title={t`Couldn’t read this server’s log.`}
          />
        ) : missing ? (
          <StateView kind="empty" size="panel" title={t`This server hasn’t written a log yet.`} />
        ) : log.window ? (
          <LogLines key={run?.run_id} log={log} />
        ) : (
          <StateView kind="loading" size="panel" title={t`Reading the log…`} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function LogLines({ log }: { log: ReturnType<typeof useMcpServerLog> }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const scale = useInterfaceScale();
  const lineHeight = LOG_LINE_HEIGHT_PX * scale;
  const { window, size, version, change, loading, loadEarlier, loadLater } = log;
  const lines = useMemo(() => (window ? visibleLogLines(window, size) : []), [window, size]);
  const atStart = window?.start === 0;
  const atEnd = !!window && window.end >= size;
  // Row 0 marks the top: the log's start, or more above. A last row marks more below.
  const count = lines.length + 1 + (atEnd ? 0 : 1);
  // Every row is one line high, so the rows in view follow from the scroll offset alone.
  const [view, setView] = useState({ top: 0, height: 0 });
  const measure = useCallback(() => {
    const node = scrollRef.current;
    if (node) setView({ top: node.scrollTop, height: node.clientHeight });
  }, []);
  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [measure]);

  // Reading at the newest line keeps following new output.
  const following = useRef(change !== 'start');
  const shown = useRef({ version: 0, lines: 0 });
  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node || version === shown.current.version) return;
    const added = lines.length - shown.current.lines;
    shown.current = { version, lines: lines.length };
    if (change === 'earlier') node.scrollTop += added * lineHeight;
    else if (change === 'start') {
      following.current = false;
      node.scrollTop = 0;
    } else if (change === 'end' || following.current) {
      following.current = true;
      node.scrollTop = node.scrollHeight;
    }
    // oxlint-disable-next-line react/set-state-in-effect -- the rows in view follow the offset just written.
    measure();
  }, [version, change, lines.length, lineHeight, measure]);

  // New output on a running server joins the window while the person follows it.
  useEffect(() => {
    if (following.current && window && window.end < size) loadLater();
  }, [size, window, loadLater]);

  // Near an edge of what is loaded, read the next chunk. Read from the element, which
  // already holds any offset written for this change.
  useEffect(() => {
    const node = scrollRef.current;
    if (!node || !window || !node.clientHeight) return;
    if (!atStart && node.scrollTop < EDGE_ROWS * lineHeight) loadEarlier();
    if (!atEnd && node.scrollTop + node.clientHeight > (count - EDGE_ROWS) * lineHeight)
      loadLater();
  }, [view, version, window, atStart, atEnd, count, lineHeight, loadEarlier, loadLater]);

  const from = Math.max(0, Math.floor(view.top / lineHeight) - OVERSCAN_ROWS);
  const to = Math.min(count, Math.ceil((view.top + view.height) / lineHeight) + OVERSCAN_ROWS);
  const items = Array.from({ length: Math.max(0, to - from) }, (_, offset) => from + offset);

  return (
    <div
      ref={scrollRef}
      aria-label={t`Server output`}
      className="clio-scrollbar min-h-0 min-w-0 flex-1 overflow-auto rounded-md [overflow-anchor:none] bg-muted/40 font-mono text-caption text-foreground"
      data-slot="mcp-server-log-lines"
      onScroll={(event) => {
        const node = event.currentTarget;
        following.current = node.scrollTop + node.clientHeight >= node.scrollHeight - lineHeight;
        measure();
      }}
      role="log"
      tabIndex={0}
    >
      {/* Reduced motion gives every property a 1 ms transition; a transitioning height
          would hold the old scroll range while the offset for earlier output is written. */}
      <div
        className="relative w-max min-w-full px-3 transition-none"
        style={{ height: count * lineHeight }}
      >
        {/* i18n-ignore: CSS transform, not copy */}
        <div style={{ transform: `translateY(${from * lineHeight}px)` }}>
          {items.map((index) => {
            const marker =
              index === 0
                ? atStart
                  ? 'start'
                  : 'earlier'
                : index > lines.length
                  ? 'later'
                  : undefined;
            return (
              <div
                key={index}
                className={cn(
                  'flex items-center whitespace-pre',
                  marker && 'font-sans text-xs text-muted-foreground',
                )}
                data-index={index}
                style={{ height: lineHeight }}
              >
                {marker === 'start'
                  ? t`Start of log`
                  : marker === 'earlier'
                    ? loading === 'earlier'
                      ? t`Reading earlier output…`
                      : t`Earlier output is above. Scroll up to read it.`
                    : marker === 'later'
                      ? loading === 'later'
                        ? t`Reading later output…`
                        : t`Later output is below. Scroll down to read it.`
                      : lines[index - 1] || ' '}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
