import { useState } from 'react';
import { TransportError, type CodeDeleteOptions, type CodeUnlandedWork } from '@clio/core/v3';
import { Button } from '@/components/ui/button';
import { plural, t } from '@lingui/core/macro';
import { gitProblem, type CodeGitProblem } from './code-engine';
import { CodeGitAlert } from './code-git-error';
import { useTerminalConflict } from './code-interactive';

/** Confirms deleting a thread, warning when work exists nowhere else. */
export function CodeThreadDelete(props: {
  onDelete: (opts: CodeDeleteOptions) => Promise<void>;
  onCancel: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const { notify } = useTerminalConflict();
  const [unlanded, setUnlanded] = useState<Pick<CodeUnlandedWork, 'uncommitted' | 'commits'>>();
  const [problem, setProblem] = useState<CodeGitProblem>();
  const run = async (opts: CodeDeleteOptions) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await props.onDelete({ remove_worktree: true, delete_branch: true, discard: false, ...opts });
    } catch (err) {
      if (notify(err)) props.onCancel();
      else if (err instanceof TransportError && err.code === 'unlanded_work') {
        const d = err.details as Partial<CodeUnlandedWork> | undefined;
        setUnlanded({ uncommitted: d?.uncommitted ?? [], commits: d?.commits ?? [] });
      } else setProblem(gitProblem(t`Could not delete the thread`, err));
    } finally {
      setBusy(false);
    }
  };
  const keepable = Boolean(unlanded?.commits.length && !unlanded.uncommitted.length);
  const button = { disabled: busy, size: 'sm', type: 'button' } as const;
  return (
    <div
      aria-label={t`Delete code thread`}
      className="mx-1 flex flex-col gap-2 rounded-sm border border-border bg-muted/40 p-2 text-xs"
      data-code-thread-delete={unlanded ? 'unlanded' : 'confirm'}
      role="group"
    >
      {problem && <CodeGitAlert onDismiss={() => setProblem(undefined)} problem={problem} />}
      {unlanded ? (
        <div className="flex flex-col gap-1" role="alert">
          <p className="font-medium text-foreground">{t`This thread has work that exists nowhere else.`}</p>
          {unlanded.uncommitted.length ? (
            <p className="text-muted-foreground">
              {plural(unlanded.uncommitted.length, {
                one: '# uncommitted file',
                other: '# uncommitted files',
              })}
              <span className="block font-mono text-[11px] [overflow-wrap:anywhere]">
                {unlanded.uncommitted.join(', ')}
              </span>
            </p>
          ) : null}
          {unlanded.commits.length ? (
            <ul className="text-muted-foreground">
              {unlanded.commits.map((c) => (
                <li className="truncate font-mono text-[11px]" key={c.sha}>
                  {c.sha.slice(0, 8)} {c.subject}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-muted-foreground">
            {keepable
              ? t`Keep the branch to land it later, or discard the work with the thread.`
              : t`Commit the files to keep them on the branch, or discard the work with the thread.`}
          </p>
        </div>
      ) : (
        <p className="text-foreground">{t`Delete this thread, its worktree and its branch?`}</p>
      )}
      <div className="flex flex-wrap justify-end gap-1.5">
        <Button {...button} onClick={props.onCancel} variant="ghost">{t`Cancel`}</Button>
        {keepable && (
          <Button
            {...button}
            onClick={() => run({ delete_branch: false })}
            variant="outline"
          >{t`Keep branch`}</Button>
        )}
        <Button
          {...button}
          onClick={() => run({ discard: Boolean(unlanded) })}
          variant="destructive"
        >
          {unlanded ? t`Discard and delete` : t`Delete`}
        </Button>
      </div>
    </div>
  );
}
