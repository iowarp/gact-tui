import type { McpServerStderrLog } from '@clio/core/v3';
import { useCallback } from 'react';
import { formatBytes } from '@/lib/format';
import { TechnicalDetails } from './technical-details';
import { CopyAction } from './tool-compact-row';
import { t } from '@lingui/core/macro';

/**
 * A local server's recent output (its standard error this run), verbatim, one
 * disclosure deeper, with where the whole log lives. Nothing for a server
 * without a log: remote servers, and local ones this agent has not started.
 */
export function McpServerOutput({ log }: { log?: McpServerStderrLog }) {
  const tail = log?.tail;
  // Recent output reads from its newest line, like a terminal: on opening and on new output.
  const output = useCallback(
    (node: HTMLPreElement | null) => {
      if (node && tail !== undefined) node.scrollTop = node.scrollHeight;
    },
    [tail],
  );
  if (!log) return null;
  return (
    <TechnicalDetails
      className="min-w-0 text-sm"
      contentClassName="grid min-w-0 gap-2 pt-2"
      hint={formatBytes(log.bytes)}
      hintClassName="text-meta"
      title={t`Recent output`}
    >
      {log.tail ? (
        <pre
          className="clio-scrollbar max-h-72 min-w-0 overflow-auto rounded-md bg-muted/40 p-2.5 font-mono text-caption leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]"
          data-slot="mcp-server-output"
          ref={output}
        >
          {log.tail}
        </pre>
      ) : (
        <p className="text-xs text-muted-foreground">{t`The server hasn’t written any output.`}</p>
      )}
      <div className="flex min-w-0 items-start gap-1">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium">
            {log.truncated ? t`Full log, shown above as its start and end` : t`Full log`}
          </p>
          <p className="mt-0.5 font-mono text-meta [overflow-wrap:anywhere] text-muted-foreground">
            {log.path}
          </p>
        </div>
        <CopyAction label={t`Copy log location`} value={log.path} />
      </div>
    </TechnicalDetails>
  );
}
