import { GitBranchIcon, GitMergeIcon, RefreshCwIcon } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import {
  useLandExternalAgentBranch,
  useSessionExternalAgentDiff,
  type ExternalAgentLandResult,
} from '@/lib/external-agents';
import { cn } from '@/lib/utils';
import { ph, t } from '@lingui/core/macro';

export interface ExternalAgentDiffPanelProps {
  sessionId: string;
  className?: string;
}

/**
 * Git worktree diff & landing panel for external coding agent sessions.
 * Backed by the generic `/v1/sessions/{sid}/external-agent/{diff,land}` routes.
 */
export function ExternalAgentDiffPanel({ sessionId, className }: ExternalAgentDiffPanelProps) {
  const diffQuery = useSessionExternalAgentDiff(sessionId, Boolean(sessionId));
  const landMutation = useLandExternalAgentBranch(sessionId);
  const [strategy, setStrategy] = useState<'squash' | 'merge' | 'ff-only'>('squash');
  const [commitMessage, setCommitMessage] = useState('');
  const [lastLand, setLastLand] = useState<ExternalAgentLandResult | null>(null);

  const diff = diffQuery.data;

  const handleLand = () => {
    setLastLand(null);
    void landMutation
      .mutateAsync({
        strategy,
        message: commitMessage.trim() || undefined,
        targetBranch: diff?.base_branch || undefined,
      })
      .then((result) => {
        setLastLand(result);
        if (result.landed) {
          toast.success(result.message || t`Changes landed`);
          setCommitMessage('');
        } else {
          toast.error(result.message || t`Could not land branch`);
        }
      })
      .catch((error: unknown) => {
        toast.error(error instanceof Error ? error.message : t`Could not land branch`);
      });
  };

  return (
    <div
      className={cn('flex h-full min-h-0 flex-col gap-3 p-4 text-sm', className)}
      data-slot="external-agent-diff-panel"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-2.5">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 font-medium text-foreground">
            <GitBranchIcon aria-hidden="true" className="size-4 text-muted-foreground" />
            <span className="truncate">{diff?.branch || t`Worktree changes`}</span>
          </div>
          {diff?.base_branch ? (
            <p className="mt-0.5 text-xs text-muted-foreground">
              {t`Base:`} {diff.base_branch}
            </p>
          ) : null}
        </div>
        <button
          className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-xs text-muted-foreground hover:text-foreground"
          disabled={diffQuery.isFetching}
          onClick={() => void diffQuery.refetch()}
          type="button"
        >
          <RefreshCwIcon
            aria-hidden="true"
            className={cn('size-3.5', diffQuery.isFetching && 'animate-spin')}
          />
          {t`Refresh`}
        </button>
      </div>

      {diffQuery.isPending ? (
        <p className="text-xs text-muted-foreground">{t`Reading worktree diff…`}</p>
      ) : diffQuery.error ? (
        <p className="text-xs text-muted-foreground">{diffQuery.error.message}</p>
      ) : !diff ? null : (
        <>
          {diff.files.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              {t`No changes in this worktree yet.`}
            </p>
          ) : (
            <ul className="max-h-40 space-y-1 overflow-y-auto rounded-md border border-border p-2 text-xs">
              {diff.files.map((file) => (
                <li
                  className="flex items-center justify-between gap-2 font-mono"
                  key={`${file.status}:${file.path}`}
                >
                  <span className="min-w-0 truncate text-foreground">
                    <span className="mr-1.5 text-muted-foreground">{file.status}</span>
                    {file.path}
                  </span>
                  <span className="shrink-0 space-x-1.5">
                    {file.insertions > 0 ? (
                      <span className="text-emerald-600 dark:text-emerald-400">
                        +{file.insertions}
                      </span>
                    ) : null}
                    {file.deletions > 0 ? (
                      <span className="text-rose-600 dark:text-rose-400">-{file.deletions}</span>
                    ) : null}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {diff.patch ? (
            <div className="min-h-0 flex-1 overflow-auto rounded-md border border-border bg-muted/30 p-3">
              <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-foreground">
                {diff.patch}
              </pre>
              {diff.truncated ? (
                <p className="mt-2 text-[11px] text-muted-foreground">
                  {t`Diff truncated to keep the preview responsive.`}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="min-h-0 flex-1" />
          )}

          {diff.branch && diff.base_branch && diff.branch !== diff.base_branch ? (
            <div className="space-y-2 border-t border-border pt-3">
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={t`Landing strategy`}
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs text-foreground"
                  onChange={(event) =>
                    setStrategy(event.currentTarget.value as 'squash' | 'merge' | 'ff-only')
                  }
                  value={strategy}
                >
                  <option value="squash">
                    {t`Squash onto ${ph({ branch: diff.base_branch })}`}
                  </option>
                  <option value="merge">
                    {t`Merge into ${ph({ branch: diff.base_branch })}`}
                  </option>
                  <option value="ff-only">
                    {t`Fast-forward ${ph({ branch: diff.base_branch })}`}
                  </option>
                </select>
                <button
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                  disabled={landMutation.isPending}
                  onClick={handleLand}
                  type="button"
                >
                  <GitMergeIcon aria-hidden="true" className="size-3.5" />
                  {landMutation.isPending ? t`Landing…` : t`Land changes`}
                </button>
              </div>
              {strategy !== 'ff-only' ? (
                <input
                  aria-label={t`Commit message`}
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground"
                  onChange={(event) => setCommitMessage(event.currentTarget.value)}
                  placeholder={t`Optional commit message…`}
                  type="text"
                  value={commitMessage}
                />
              ) : null}
              {lastLand ? (
                <div
                  className={cn(
                    'rounded-md border p-2 text-xs',
                    lastLand.landed
                      ? 'border-emerald-500/40 bg-emerald-500/10 text-foreground'
                      : 'border-rose-500/40 bg-rose-500/10 text-foreground',
                  )}
                  role="status"
                >
                  <p className="font-medium">{lastLand.message}</p>
                  {lastLand.commit_sha ? (
                    <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                      {lastLand.commit_sha.slice(0, 12)}
                    </p>
                  ) : null}
                  {lastLand.conflicts.length > 0 ? (
                    <ul className="mt-1 list-disc pl-4 font-mono text-[11px]">
                      {lastLand.conflicts.map((path) => (
                        <li key={path}>{path}</li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
