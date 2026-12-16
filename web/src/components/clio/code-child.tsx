import type { CodeChild, SubagentRun } from '@clio/core/v3';
import { Code2Icon, GitBranchIcon } from 'lucide-react';
import { useContext } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { repositoryName } from './code-child-facts';
import { PresentationNavigation } from './presentation-navigation';
import { codeSessionPath } from './session-path';
import { t, ph } from '@lingui/core/macro';

/**
 * A coding child's identity in one line, where it runs and on which branch,
 * with the link that opens its thread in the Code surface and, where this
 * conversation has a workbench, its Changes and terminal beside it.
 */
export function CodeChildLine({ code, sessionId }: { code: CodeChild; sessionId?: string }) {
  const navigate = useNavigate();
  const openThread = useContext(PresentationNavigation)?.onOpenCodeThread;
  const repository = code.repo_root || code.worktree_path;
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
      data-slot="code-child"
    >
      <span className="inline-flex min-w-0 items-center gap-1" data-hint={repository || undefined}>
        <Code2Icon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="truncate">
          {repository
            ? t`Code thread in ${ph({ repo: repositoryName(repository) })}`
            : t`Code thread`}
        </span>
      </span>
      {code.branch ? (
        <span className="inline-flex min-w-0 items-center gap-1 font-mono">
          <GitBranchIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="truncate">{code.branch}</span>
        </span>
      ) : null}
      {sessionId ? (
        <Button
          variant="link"
          size="sm"
          className="h-8 px-0"
          onClick={() => navigate(codeSessionPath(sessionId))}
        >
          {t`Open in Code`}
        </Button>
      ) : null}
      {sessionId && openThread ? (
        <>
          <Button
            variant="link"
            size="sm"
            className="h-8 px-0"
            onClick={() => openThread(sessionId, 'changes')}
          >
            {t`Changes`}
          </Button>
          <Button
            variant="link"
            size="sm"
            className="h-8 px-0"
            onClick={() => openThread(sessionId, 'terminal', code.worktree_path)}
          >
            {t`Terminal`}
          </Button>
        </>
      ) : null}
    </div>
  );
}

/** A finished answer names the Code threads its turn worked in, each with its link. */
export function TurnCodeThreads({ runs }: { runs: readonly (SubagentRun | undefined)[] }) {
  const threads = new Map<string, CodeChild>();
  for (const run of runs) {
    const id = run?.child_session_id;
    if (id && run.code && !threads.has(id)) threads.set(id, run.code);
  }
  if (!threads.size) return null;
  return (
    <div className="flex flex-col" data-slot="turn-code-threads">
      {Array.from(threads, ([id, code]) => (
        <CodeChildLine code={code} key={id} sessionId={id} />
      ))}
    </div>
  );
}
