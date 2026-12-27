import { GitBranchIcon, GitMergeIcon } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import {
  useLandExternalAgentBranch,
  useSessionExternalAgentDiff,
  type ExternalAgentLandResult,
  type ExternalAgentLandStrategy,
} from '@/lib/external-agents';
import { RefreshIcon } from '@/lib/icon-vocabulary';
import { cn } from '@/lib/utils';
import { ph, t } from '@lingui/core/macro';

interface DiffPanelTargetState {
  targetKey: string;
  strategy: ExternalAgentLandStrategy;
  commitMessage: string;
  lastLand: ExternalAgentLandResult | null;
}

const DEFAULT_TARGET_STATE = {
  strategy: 'squash' as ExternalAgentLandStrategy,
  commitMessage: '',
  lastLand: null as ExternalAgentLandResult | null,
};

type LandOutcomeTone = 'landed' | 'unchanged' | 'refused';

interface DescribedLandResult {
  tone: LandOutcomeTone;
  summary: string;
  landedCommitSha: string | null;
  conflicts: string[];
}

function describeLandResult(result: ExternalAgentLandResult): DescribedLandResult {
  const outcome = typeof result.outcome === 'string' ? result.outcome.trim().toLowerCase() : '';
  const rawMessage = typeof result.message === 'string' ? result.message.trim() : '';
  const conflicts = Array.isArray(result.conflicts)
    ? result.conflicts.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
    : [];
  const rawSha = typeof result.commit_sha === 'string' ? result.commit_sha.trim() : '';

  if (outcome === 'up_to_date') {
    return {
      tone: 'unchanged',
      summary: rawMessage || t`Already up to date`,
      landedCommitSha: null,
      conflicts,
    };
  }

  if (outcome === 'conflicts' || (conflicts.length > 0 && !result.landed)) {
    return {
      tone: 'refused',
      summary: rawMessage || t`Could not land branch due to merge conflicts`,
      landedCommitSha: null,
      conflicts,
    };
  }

  if (outcome === 'not_fast_forward') {
    return {
      tone: 'refused',
      summary: rawMessage || t`Cannot fast-forward because branches have diverged`,
      landedCommitSha: null,
      conflicts,
    };
  }

  const landed =
    result.landed &&
    (outcome === '' ||
      outcome === 'squashed' ||
      outcome === 'fast_forward' ||
      outcome === 'merged');

  if (landed) {
    let fallbackSummary = t`Changes landed`;
    if (outcome === 'squashed') {
      fallbackSummary = t`Changes squashed onto base branch`;
    } else if (outcome === 'fast_forward') {
      fallbackSummary = t`Fast-forwarded base branch`;
    } else if (outcome === 'merged') {
      fallbackSummary = t`Changes merged into base branch`;
    }
    return {
      tone: 'landed',
      summary: rawMessage || fallbackSummary,
      landedCommitSha: rawSha || null,
      conflicts,
    };
  }

  return {
    tone: 'refused',
    summary: rawMessage || t`Could not land branch`,
    landedCommitSha: null,
    conflicts,
  };
}

export interface ExternalAgentDiffPanelProps {
  sessionId: string;
  className?: string;
}

/**
 * Git worktree diff & landing panel for external coding agent sessions.
 * Backed by the generic `/v1/sessions/{sid}/external-agent/{diff,land}` routes.
 */
export function ExternalAgentDiffPanel({ sessionId, className }: ExternalAgentDiffPanelProps) {
  const { scope, captureOrigin, canApplyLiveUi, isMounted } = useConnectionActionOrigin();
  const targetKey = sessionId ? `${scope}\0${sessionId}` : '';
  const currentTargetKeyRef = useRef(targetKey);
  useLayoutEffect(() => {
    currentTargetKeyRef.current = targetKey;
  }, [targetKey]);

  const diffQuery = useSessionExternalAgentDiff(sessionId, Boolean(sessionId));
  const landMutation = useLandExternalAgentBranch(sessionId);
  const [prevTargetKey, setPrevTargetKey] = useState(targetKey);
  const [panelState, setPanelState] = useState<DiffPanelTargetState>(() => ({
    targetKey,
    ...DEFAULT_TARGET_STATE,
  }));
  const [pendingTargets, setPendingTargets] = useState<Record<string, number>>({});

  if (prevTargetKey !== targetKey) {
    setPrevTargetKey(targetKey);
    setPanelState({ targetKey, ...DEFAULT_TARGET_STATE });
  }

  const activeState =
    panelState.targetKey === targetKey ? panelState : { targetKey, ...DEFAULT_TARGET_STATE };
  const { strategy, commitMessage, lastLand } = activeState;
  const isLanding = Boolean(targetKey) && (pendingTargets[targetKey] ?? 0) > 0;

  const updateTargetState = (patch: Partial<typeof DEFAULT_TARGET_STATE>) => {
    setPanelState((prev) => ({
      ...(prev.targetKey === targetKey ? prev : { targetKey, ...DEFAULT_TARGET_STATE }),
      ...patch,
      targetKey,
    }));
  };

  const diff = diffQuery.data;
  const describedLastLand = lastLand ? describeLandResult(lastLand) : null;

  const handleLand = () => {
    if (!targetKey || isLanding) return;
    const origin = captureOrigin();
    const originTargetKey = targetKey;
    const submittedStrategy = strategy;
    const submittedRawMessage = commitMessage;
    const submittedMessage =
      submittedStrategy === 'ff_only' ? undefined : submittedRawMessage.trim() || undefined;
    const submittedTargetBranch = diff?.base_branch || undefined;

    updateTargetState({ lastLand: null });
    setPendingTargets((prev) => ({
      ...prev,
      [originTargetKey]: (prev[originTargetKey] ?? 0) + 1,
    }));

    void landMutation
      .mutateAsync({
        strategy: submittedStrategy,
        message: submittedMessage,
        targetBranch: submittedTargetBranch,
      })
      .then((result) => {
        if (!canApplyLiveUi(origin) || currentTargetKeyRef.current !== originTargetKey) return;
        const described = describeLandResult(result);
        setPanelState((prev) => {
          const base =
            prev.targetKey === originTargetKey
              ? prev
              : { targetKey: originTargetKey, ...DEFAULT_TARGET_STATE };
          return {
            ...base,
            lastLand: result,
            commitMessage:
              described.tone === 'landed' && base.commitMessage === submittedRawMessage
                ? ''
                : base.commitMessage,
          };
        });
        if (described.tone === 'landed') {
          toast.success(described.summary);
        } else if (described.tone === 'unchanged') {
          toast.info(described.summary);
        } else {
          toast.error(described.summary);
        }
      })
      .catch((error: unknown) => {
        if (!canApplyLiveUi(origin) || currentTargetKeyRef.current !== originTargetKey) return;
        const message =
          error instanceof Error && error.message.trim()
            ? error.message.trim()
            : t`Could not land branch`;
        toast.error(message);
      })
      .finally(() => {
        if (!isMounted()) return;
        setPendingTargets((prev) => {
          const nextCount = (prev[originTargetKey] ?? 0) - 1;
          if (nextCount > 0) {
            return { ...prev, [originTargetKey]: nextCount };
          }
          const { [originTargetKey]: _removed, ...rest } = prev;
          return rest;
        });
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
          <RefreshIcon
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
                      <span className="text-success">+{file.insertions}</span>
                    ) : null}
                    {file.deletions > 0 ? (
                      <span className="text-destructive-text">-{file.deletions}</span>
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
                    updateTargetState({
                      strategy: event.currentTarget.value as ExternalAgentLandStrategy,
                    })
                  }
                  value={strategy}
                >
                  <option value="squash">
                    {t`Squash onto ${ph({ branch: diff.base_branch })}`}
                  </option>
                  <option value="auto">
                    {t`Fast-forward or merge into ${ph({ branch: diff.base_branch })}`}
                  </option>
                  <option value="ff_only">
                    {t`Fast-forward ${ph({ branch: diff.base_branch })} only`}
                  </option>
                </select>
                <button
                  className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50"
                  disabled={isLanding}
                  onClick={handleLand}
                  type="button"
                >
                  <GitMergeIcon aria-hidden="true" className="size-3.5" />
                  {isLanding ? t`Landing…` : t`Land changes`}
                </button>
              </div>
              {strategy !== 'ff_only' ? (
                <input
                  aria-label={t`Commit message`}
                  className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground"
                  onChange={(event) =>
                    updateTargetState({ commitMessage: event.currentTarget.value })
                  }
                  placeholder={t`Optional commit message…`}
                  type="text"
                  value={commitMessage}
                />
              ) : null}
              {describedLastLand ? (
                <div
                  className={cn(
                    'rounded-md border p-2 text-xs',
                    describedLastLand.tone === 'landed'
                      ? 'border-success/40 bg-success/10 text-foreground'
                      : describedLastLand.tone === 'unchanged'
                        ? 'border-border bg-muted/40 text-foreground'
                        : 'border-destructive/40 bg-destructive/10 text-foreground',
                  )}
                  data-outcome-tone={describedLastLand.tone}
                  role="status"
                >
                  <p className="font-medium">{describedLastLand.summary}</p>
                  {describedLastLand.landedCommitSha ? (
                    <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                      {describedLastLand.landedCommitSha.slice(0, 12)}
                    </p>
                  ) : null}
                  {describedLastLand.conflicts.length > 0 ? (
                    <ul className="mt-1 list-disc pl-4 font-mono text-[11px]">
                      {describedLastLand.conflicts.map((path) => (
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
