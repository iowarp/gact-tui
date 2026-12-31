import type { McpServerLogScope, McpServerStderrLog } from '@clio/core/v3';
import { ScrollTextIcon } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { formatBytes } from '@clio/view-kit/react/format';
import { McpServerLogDialog } from './mcp-server-log-viewer';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';
import { CopyAction } from './tool-compact-row';
import { t } from '@lingui/core/macro';

/**
 * A local server's recent output (its standard error this run), verbatim, one
 * disclosure deeper, with where the whole log lives. Nothing for a server
 * without a log: remote servers, and local ones this agent has not started.
 */
export function McpServerOutput({
  log,
  name,
  title,
  scope = {},
}: {
  log?: McpServerStderrLog;
  /** The server's name for the log routes; without it the whole log has no viewer here. */
  name?: string;
  title?: string;
  scope?: McpServerLogScope;
}) {
  const [viewing, setViewing] = useState(false);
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
        {name ? (
          <Button
            className="h-[22px] shrink-0 cursor-pointer gap-1 px-1.5 text-xs"
            onClick={() => setViewing(true)}
            size="sm"
            variant="ghost"
          >
            <ScrollTextIcon aria-hidden="true" className="size-3.5" />
            {t`Open full log`}
          </Button>
        ) : null}
      </div>
      {name ? (
        <McpServerLogDialog
          name={name}
          onOpenChange={setViewing}
          open={viewing}
          path={log.path}
          pathRunId={log.run_id}
          scope={scope}
          title={title ?? name}
        />
      ) : null}
    </TechnicalDetails>
  );
}
