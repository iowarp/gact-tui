import { useMemo, useState } from 'react';
import { useLingui } from '@lingui/react/macro';
import {
  AlertTriangleIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  FileCodeIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  GitMergeIcon,
  GitPullRequestIcon,
  HistoryIcon,
  Loader2Icon,
  UploadIcon,
} from 'lucide-react';
import { RefreshIcon, RetryIcon } from '@clio/view-kit/react/icon-vocabulary';

import { Button } from '@clio/view-kit/react/button';
import { Checkbox } from '@clio/view-kit/react/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@clio/view-kit/react/dialog';
import { Input } from '@clio/view-kit/react/input';
import { Label } from '@clio/view-kit/react/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@clio/view-kit/react/select';
import { Textarea } from '@/components/ui/textarea';
import { DiffLines } from '@/components/clio/diff-lines';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { ExternalAgentRequestError, sessionExternalAgentMeta } from '@/lib/external-agents';
import { useLiveStore } from '@/store/live-store';
import { cn } from '@clio/view-kit/react/cn';
import {
  isCodeRewindRecoveryError,
  isCodeWorktreeMissingError,
  useCodeGitCommit,
  useCodeGitCreatePr,
  useCodeGitDiff,
  useCodeGitLand,
  useCodeGitPush,
  useCodeGitRevert,
  useCodeGitStatus,
  type CodeGitChangedFile,
  type CodeGitLandStrategy,
} from './code-api';
import { CodeInlineError } from './code-git-error';

export interface CodeDiffInspectorProps {
  sessionId: string;
  onOpenFile?: (path: string) => void;
  className?: string;
}

interface ActionNotice {
  tone: 'success' | 'warning';
  message: string;
  url?: string;
  conflicts?: string[];
}

function splitFilePath(path: string): { dir: string; name: string } {
  const normalized = path.replace(/\\/gu, '/');
  const slash = normalized.lastIndexOf('/');
  if (slash === -1) return { dir: '', name: normalized };
  return {
    dir: normalized.slice(0, slash),
    name: normalized.slice(slash + 1),
  };
}

function statusBadgeStyle(status: string): string {
  const code = status.trim().toUpperCase();
  if (code.startsWith('A') || code === '?' || code === '??') {
    return 'border-success/30 bg-success/10 text-success-foreground';
  }
  if (code.startsWith('D')) {
    return 'border-destructive/30 bg-destructive/10 text-destructive-foreground';
  }
  if (code.startsWith('R')) {
    return 'border-info/30 bg-info/10 text-info-foreground';
  }
  return 'border-warning/30 bg-warning/10 text-warning-foreground';
}

function shortStatusCode(status: string, untracked?: boolean): string {
  if (untracked) return 'U';
  const code = status.trim().toUpperCase();
  if (!code || code === '??') return 'U';
  return code[0] ?? 'M';
}

export function CodeDiffInspector(props: CodeDiffInspectorProps) {
  return <CodeDiffInspectorBody key={props.sessionId} {...props} />;
}

function CodeDiffInspectorBody({
  sessionId,
  onOpenFile,
  className,
}: CodeDiffInspectorProps) {
  const { t } = useLingui();
  const [againstBase, setAgainstBase] = useState(true);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [commitsOpen, setCommitsOpen] = useState(false);
  const [notice, setNotice] = useState<ActionNotice | null>(null);
  const [actionError, setActionError] = useState<unknown>(null);

  // Dialog states
  const [commitOpen, setCommitOpen] = useState(false);
  const [commitMessage, setCommitMessage] = useState('');
  const [commitStageAll, setCommitStageAll] = useState(true);

  const [landOpen, setLandOpen] = useState(false);
  const [landStrategy, setLandStrategy] = useState<CodeGitLandStrategy>('squash');
  const [landMessage, setLandMessage] = useState('');
  const [landTargetBranch, setLandTargetBranch] = useState('');

  const [prOpen, setPrOpen] = useState(false);
  const [prTitle, setPrTitle] = useState('');
  const [prBody, setPrBody] = useState('');
  const [prBase, setPrBase] = useState('');
  const [prDraft, setPrDraft] = useState(false);
  const [prRemote, setPrRemote] = useState('origin');

  const [revertTarget, setRevertTarget] = useState<{
    mode: 'all' | 'file';
    path?: string;
    untracked?: boolean;
  } | null>(null);
  const [revertIncludeUntracked, setRevertIncludeUntracked] = useState(false);

  const statusQuery = useCodeGitStatus(sessionId, { enabled: Boolean(sessionId), limit: 50 });
  const status = statusQuery.data;

  const summaryDiffQuery = useCodeGitDiff(sessionId, {
    enabled: Boolean(sessionId && status?.is_git_repo && (againstBase || selectedFile === null)),
    againstBase,
    includeUntracked: true,
  });

  const displayedFiles = useMemo<CodeGitChangedFile[]>(() => {
    const workingFiles = status?.files ?? [];
    if (!againstBase) return workingFiles;
    const byPath = new Map<string, CodeGitChangedFile>();
    for (const file of workingFiles) {
      byPath.set(file.path, file);
    }
    for (const diffFile of summaryDiffQuery.data?.files ?? []) {
      const existing = byPath.get(diffFile.path);
      if (existing) {
        byPath.set(diffFile.path, {
          ...existing,
          insertions: Math.max(existing.insertions, diffFile.insertions),
          deletions: Math.max(existing.deletions, diffFile.deletions),
        });
      } else {
        byPath.set(diffFile.path, {
          path: diffFile.path,
          status: diffFile.status || 'M',
          staged: false,
          unstaged: false,
          untracked: false,
          insertions: diffFile.insertions,
          deletions: diffFile.deletions,
        });
      }
    }
    return Array.from(byPath.values()).sort((a, b) => a.path.localeCompare(b.path));
  }, [status?.files, summaryDiffQuery.data?.files, againstBase]);

  const activeSelectedFile =
    selectedFile && displayedFiles.some((file) => file.path === selectedFile)
      ? selectedFile
      : null;

  const fileDiffQuery = useCodeGitDiff(sessionId, {
    enabled: Boolean(sessionId && status?.is_git_repo && activeSelectedFile),
    path: activeSelectedFile ?? undefined,
    againstBase,
    includeUntracked: true,
  });

  const commitMutation = useCodeGitCommit(sessionId);
  const revertMutation = useCodeGitRevert(sessionId);
  const pushMutation = useCodeGitPush(sessionId);
  const prMutation = useCodeGitCreatePr(sessionId);
  const landMutation = useCodeGitLand(sessionId);

  const defaultRemote = useMemo(() => {
    const remotes = status?.remotes ?? [];
    return remotes.find((r) => r.name === 'origin')?.name ?? remotes[0]?.name ?? '';
  }, [status?.remotes]);

  const hasWorkingChanges = (status?.files.length ?? 0) > 0 || Boolean(status?.dirty);
  const hasRemote = Boolean(defaultRemote);
  const isDetached = Boolean(status?.detached);
  const hasBaseBranch = Boolean(status?.base_branch);
  const isGitRepo = Boolean(status?.is_git_repo);
  const isWorktreeMissing = isCodeWorktreeMissingError(statusQuery.error);
  const liveSession = useLiveStore((state) => state.entities.sessions[sessionId]);
  const isSessionRunning = liveSession?.state === 'running';
  const hasPendingRewindMeta = Boolean(
    sessionExternalAgentMeta(liveSession?.metadata)?.pendingRewind,
  );
  const isRewindRecovery =
    isCodeRewindRecoveryError(statusQuery.error) || hasPendingRewindMeta;

  const anyMutating =
    commitMutation.isPending ||
    revertMutation.isPending ||
    pushMutation.isPending ||
    prMutation.isPending ||
    landMutation.isPending;

  const runningGuardReason = isSessionRunning
    ? t`Wait for the active run to finish before running Git operations.`
    : undefined;

  const commitDisabledReason = !isGitRepo
    ? t`Not a Git repository`
    : runningGuardReason
      ? runningGuardReason
      : !hasWorkingChanges
        ? t`No uncommitted changes to commit`
        : anyMutating
          ? t`Another Git operation is running`
          : undefined;

  const landDisabledReason = !isGitRepo
    ? t`Not a Git repository`
    : runningGuardReason
      ? runningGuardReason
      : isDetached
        ? t`Cannot land from a detached HEAD`
        : !hasBaseBranch
          ? t`No base branch is set for this thread`
          : anyMutating
            ? t`Another Git operation is running`
            : undefined;

  const pushDisabledReason = !isGitRepo
    ? t`Not a Git repository`
    : runningGuardReason
      ? runningGuardReason
      : isDetached
        ? t`Cannot push from a detached HEAD`
        : !hasRemote
          ? t`No Git remote is configured`
          : anyMutating
            ? t`Another Git operation is running`
            : undefined;

  const prDisabledReason = !isGitRepo
    ? t`Not a Git repository`
    : runningGuardReason
      ? runningGuardReason
      : isDetached
        ? t`Cannot create a pull request from a detached HEAD`
        : !hasRemote
          ? t`No Git remote is configured`
          : anyMutating
            ? t`Another Git operation is running`
            : undefined;

  const revertAllDisabledReason = !isGitRepo
    ? t`Not a Git repository`
    : runningGuardReason
      ? runningGuardReason
      : !hasWorkingChanges
        ? t`No uncommitted changes to revert`
        : anyMutating
          ? t`Another Git operation is running`
          : undefined;

  const describeFileStatus = (file: CodeGitChangedFile): string => {
    if (file.untracked) return t`Untracked`;
    const code = file.status.trim().toUpperCase();
    if (code.startsWith('A')) return t`Added`;
    if (code.startsWith('D')) return t`Deleted`;
    if (code.startsWith('R')) return t`Renamed`;
    return t`Modified`;
  };

  const handleRefresh = () => {
    setActionError(null);
    void statusQuery.refetch();
    if (againstBase || activeSelectedFile === null) void summaryDiffQuery.refetch();
    if (activeSelectedFile) void fileDiffQuery.refetch();
  };

  const handleOpenCommit = () => {
    setActionError(null);
    setCommitMessage('');
    setCommitStageAll(true);
    setCommitOpen(true);
  };

  const handleCommitSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!commitMessage.trim()) return;
    setActionError(null);
    setNotice(null);
    try {
      const result = await commitMutation.mutateAsync({
        message: commitMessage.trim(),
        stage_all: commitStageAll,
      });
      setCommitOpen(false);
      const shortSha = result.commit_sha ? result.commit_sha.slice(0, 8) : '';
      setNotice({
        tone: 'success',
        message:
          result.summary ||
          (shortSha
            ? t`Committed ${shortSha} on ${result.branch}`
            : t`Committed changes on ${result.branch}`),
      });
    } catch (error) {
      setActionError(error);
    }
  };

  const handleOpenLand = () => {
    setActionError(null);
    setLandStrategy('squash');
    setLandMessage('');
    setLandTargetBranch(status?.base_branch || '');
    setLandOpen(true);
  };

  const handleLandSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setActionError(null);
    setNotice(null);
    try {
      const result = await landMutation.mutateAsync({
        strategy: landStrategy,
        message: landMessage.trim() || null,
        base_branch: landTargetBranch.trim() || null,
      });
      setLandOpen(false);
      if (result.landed) {
        const target = result.target_branch || landTargetBranch || status?.base_branch || '';
        setNotice({
          tone: 'success',
          message:
            result.message ||
            (target
              ? t`Landed branch into ${target}`
              : t`Landed changes into the repository`),
        });
      } else {
        setNotice({
          tone: 'warning',
          message:
            result.message ||
            (result.outcome === 'conflicts'
              ? t`Landing stopped because of merge conflicts.`
              : t`Branch was not landed (${result.outcome ?? 'unchanged'}).`),
          conflicts: result.conflicts,
        });
      }
    } catch (error) {
      setActionError(error);
    }
  };

  const handlePush = async () => {
    if (pushDisabledReason) return;
    setActionError(null);
    setNotice(null);
    try {
      const result = await pushMutation.mutateAsync({
        remote: defaultRemote || 'origin',
        branch: status?.branch || null,
        set_upstream: true,
      });
      setNotice({
        tone: 'success',
        message: t`Pushed ${result.branch} to ${result.remote}`,
      });
    } catch (error) {
      setActionError(error);
    }
  };

  const handleOpenPr = () => {
    setActionError(null);
    setPrTitle(status?.commits[0]?.subject || status?.branch || '');
    setPrBody('');
    setPrBase(status?.base_branch || '');
    setPrDraft(false);
    setPrRemote(defaultRemote || 'origin');
    setPrOpen(true);
  };

  const handlePrSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!prTitle.trim()) return;
    setActionError(null);
    setNotice(null);
    try {
      const result = await prMutation.mutateAsync({
        title: prTitle.trim(),
        body: prBody,
        base: prBase.trim() || null,
        draft: prDraft,
        remote: prRemote || 'origin',
      });
      setPrOpen(false);
      setNotice({
        tone: 'success',
        message: result.number
          ? t`Created pull request #${result.number}`
          : t`Created pull request`,
        url: result.url,
      });
    } catch (error) {
      setActionError(error);
    }
  };

  const handleConfirmRevert = async () => {
    if (!revertTarget) return;
    setActionError(null);
    setNotice(null);
    try {
      const result = await revertMutation.mutateAsync(
        revertTarget.mode === 'file' && revertTarget.path
          ? {
              paths: [revertTarget.path],
              confirmed: true,
              include_untracked: Boolean(revertTarget.untracked),
            }
          : {
              paths: null,
              confirmed: true,
              include_untracked: revertIncludeUntracked,
            },
      );
      setRevertTarget(null);
      const count = result.reverted_files.length;
      setNotice({
        tone: 'success',
        message:
          count === 1
            ? t`Reverted ${result.reverted_files[0]}`
            : t`Reverted ${count} files`,
      });
    } catch (error) {
      setActionError(error);
    }
  };

  const activeDiffQuery = activeSelectedFile ? fileDiffQuery : summaryDiffQuery;
  const unifiedDiff =
    activeDiffQuery.data?.unified_diff ??
    activeDiffQuery.data?.diff_text ??
    activeDiffQuery.data?.patch ??
    '';

  if (statusQuery.isLoading && !status) {
    return (
      <div className={cn('flex h-full items-center justify-center p-6 text-xs text-muted-foreground', className)}>
        <Loader2Icon className="mr-2 size-4 animate-spin" />
        {t`Loading worktree changes...`}
      </div>
    );
  }

  if (isWorktreeMissing) {
    return (
      <div className={cn('flex h-full flex-col gap-3 p-4', className)}>
        <CodeInlineError error={statusQuery.error} />
        <p className="text-xs text-muted-foreground">
          {t`Start a new code thread to create a fresh isolated worktree.`}
        </p>
      </div>
    );
  }

  if (isRewindRecovery) {
    const recoveryError = isCodeRewindRecoveryError(statusQuery.error)
      ? statusQuery.error
      : new ExternalAgentRequestError(
          t`This thread needs rewind recovery before continuing.`,
          { status: 409, code: 'rewind_recovery_required', recoverable: true },
        );
    return (
      <div className={cn('flex h-full flex-col gap-3 p-4', className)}>
        <CodeInlineError error={recoveryError} />
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRefresh}
            className="cursor-pointer"
          >
            <RefreshIcon className="mr-1.5 size-3.5" />
            {t`Retry`}
          </Button>
        </div>
      </div>
    );
  }

  if (statusQuery.isError && !status) {
    return (
      <div className={cn('flex h-full flex-col gap-3 p-4', className)}>
        <CodeInlineError error={statusQuery.error} />
        <div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRefresh}
            className="cursor-pointer"
          >
            <RefreshIcon className="mr-1.5 size-3.5" />
            {t`Retry`}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn('flex h-full min-h-0 flex-col bg-background text-foreground', className)}
      data-slot="code-diff-inspector"
    >
      {/* Branch & status header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 px-3 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs">
          {isGitRepo ? (
            <NamedTooltip
              label={status?.worktree_path || status?.repo_root || t`Isolated worktree`}
            >
              <span className="inline-flex max-w-full items-center gap-1 rounded-md border border-border/80 bg-muted/50 px-2 py-0.5 font-mono text-[11px] font-medium text-foreground">
                <GitBranchIcon className="size-3 shrink-0 text-muted-foreground" />
                <span className="truncate">{status?.branch || t`Detached HEAD`}</span>
                {status?.base_branch ? (
                  <span className="truncate text-muted-foreground">→ {status.base_branch}</span>
                ) : null}
              </span>
            </NamedTooltip>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground">
              {t`Not a Git repository`}
            </span>
          )}

          {isGitRepo && ((status?.ahead ?? 0) > 0 || (status?.behind ?? 0) > 0) ? (
            <span className="inline-flex items-center gap-1 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
              {(status?.ahead ?? 0) > 0 ? t`${status?.ahead ?? 0} ahead` : null}
              {(status?.ahead ?? 0) > 0 && (status?.behind ?? 0) > 0 ? ', ' : null}
              {(status?.behind ?? 0) > 0 ? t`${status?.behind ?? 0} behind` : null}
            </span>
          ) : null}
        </div>

        <div className="flex items-center gap-1.5">
          {isGitRepo && hasBaseBranch ? (
            <div
              role="group"
              aria-label={t`Diff comparison range`}
              className="inline-flex items-center rounded-md border border-border/80 bg-muted/40 p-0.5 text-[11px]"
            >
              <button
                type="button"
                onClick={() => setAgainstBase(false)}
                aria-pressed={!againstBase}
                className={cn(
                  'cursor-pointer rounded px-2 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  !againstBase
                    ? 'bg-background font-medium text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t`Working`}
              </button>
              <button
                type="button"
                onClick={() => setAgainstBase(true)}
                aria-pressed={againstBase}
                className={cn(
                  'cursor-pointer rounded px-2 py-0.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                  againstBase
                    ? 'bg-background font-medium text-foreground shadow-xs'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t`Vs base`}
              </button>
            </div>
          ) : null}

          <NamedTooltip label={t`Refresh changes`}>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={handleRefresh}
              disabled={statusQuery.isFetching}
              aria-label={t`Refresh changes`}
              className="cursor-pointer"
            >
              <RefreshIcon
                className={cn('size-3.5', statusQuery.isFetching && 'animate-spin')}
              />
            </Button>
          </NamedTooltip>
        </div>
      </div>

      {/* Changes action toolbar */}
      <div
        role="toolbar"
        aria-label={t`Git changes actions`}
        className="flex flex-wrap items-center gap-1.5 border-b border-border/80 bg-muted/20 px-3 py-2"
        data-slot="code-changes-toolbar"
      >
        <NamedTooltip
          label={commitDisabledReason ?? t`Stage and commit worktree changes`}
        >
          <span className="inline-flex">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleOpenCommit}
              disabled={Boolean(commitDisabledReason)}
              className="h-7 cursor-pointer gap-1.5 px-2.5 text-xs"
            >
              <GitCommitHorizontalIcon className="size-3.5" />
              {t`Commit`}
            </Button>
          </span>
        </NamedTooltip>

        <NamedTooltip
          label={landDisabledReason ?? t`Land worktree branch into base repository`}
        >
          <span className="inline-flex">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleOpenLand}
              disabled={Boolean(landDisabledReason)}
              className="h-7 cursor-pointer gap-1.5 px-2.5 text-xs"
            >
              <GitMergeIcon className="size-3.5" />
              {t`Land to repo`}
            </Button>
          </span>
        </NamedTooltip>

        <NamedTooltip
          label={
            pushDisabledReason ??
            t`Push branch ${status?.branch ?? ''} to ${defaultRemote || 'origin'}`
          }
        >
          <span className="inline-flex">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handlePush}
              disabled={Boolean(pushDisabledReason)}
              className="h-7 cursor-pointer gap-1.5 px-2.5 text-xs"
            >
              {pushMutation.isPending ? (
                <Loader2Icon className="size-3.5 animate-spin" />
              ) : (
                <UploadIcon className="size-3.5" />
              )}
              {t`Push`}
            </Button>
          </span>
        </NamedTooltip>

        <NamedTooltip
          label={prDisabledReason ?? t`Open a pull request from this branch`}
        >
          <span className="inline-flex">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleOpenPr}
              disabled={Boolean(prDisabledReason)}
              className="h-7 cursor-pointer gap-1.5 px-2.5 text-xs"
            >
              <GitPullRequestIcon className="size-3.5" />
              {t`Create PR`}
            </Button>
          </span>
        </NamedTooltip>

        <NamedTooltip
          label={revertAllDisabledReason ?? t`Discard uncommitted worktree changes`}
        >
          <span className="inline-flex">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setActionError(null);
                setRevertIncludeUntracked(false);
                setRevertTarget({ mode: 'all' });
              }}
              disabled={Boolean(revertAllDisabledReason)}
              className="h-7 cursor-pointer gap-1.5 px-2.5 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <RetryIcon className="size-3.5" />
              {t`Revert all`}
            </Button>
          </span>
        </NamedTooltip>
      </div>

      {isSessionRunning ? (
        <div
          role="status"
          className="flex items-center gap-2 border-b border-border/80 bg-muted/20 px-3 py-1.5 text-[11px] text-muted-foreground"
        >
          <Loader2Icon className="size-3 shrink-0 animate-spin" />
          <span>{t`Wait for the active run to finish before running Git operations.`}</span>
        </div>
      ) : null}

      {/* Action feedback / errors */}
      {actionError ? (
        <div className="border-b border-border/80 px-3 py-2">
          <CodeInlineError error={actionError} />
        </div>
      ) : null}

      {notice ? (
        <div
          role="status"
          className={cn(
            'flex items-start gap-2 border-b border-border/80 px-3 py-2 text-xs',
            notice.tone === 'success'
              ? 'bg-success/10 text-success-foreground'
              : 'bg-warning/10 text-warning-foreground',
          )}
        >
          {notice.tone === 'success' ? (
            <CheckCircle2Icon className="mt-0.5 size-3.5 shrink-0 text-success" />
          ) : (
            <AlertTriangleIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <p className="break-words">{notice.message}</p>
            {notice.url ? (
              <a
                href={notice.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 underline underline-offset-2 hover:opacity-80"
              >
                {notice.url}
                <ExternalLinkIcon className="size-3" />
              </a>
            ) : null}
            {notice.conflicts && notice.conflicts.length > 0 ? (
              <ul className="list-disc pl-4 font-mono text-[11px]">
                {notice.conflicts.map((conflictPath) => (
                  <li key={conflictPath}>{conflictPath}</li>
                ))}
              </ul>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="cursor-pointer text-[11px] opacity-70 hover:opacity-100"
            aria-label={t`Dismiss notice`}
          >
            {t`Dismiss`}
          </button>
        </div>
      ) : null}

      {/* Split changed-file list + full-height virtualized diff pane + recent commits */}
      <div className="flex min-h-0 flex-1 flex-col">
        {!isGitRepo ? (
          <div className="flex-1 p-6 text-center text-xs text-muted-foreground">
            {t`This folder is not a Git repository, so branch diffs and Git actions are unavailable.`}
          </div>
        ) : displayedFiles.length === 0 ? (
          <div className="flex-1 space-y-1 p-6 text-center">
            <p className="text-sm font-medium text-foreground">{t`No changed files`}</p>
            <p className="text-xs text-muted-foreground">
              {againstBase && hasBaseBranch
                ? t`This worktree matches ${status?.base_branch ?? ''} with no uncommitted edits.`
                : t`Working tree is clean.`}
            </p>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col">
            {/* Compact scrollable file list */}
            <div className="max-h-[34%] shrink-0 divide-y divide-border/70 overflow-y-auto border-b border-border/80">
              {displayedFiles.length > 1 ? (
                <button
                  type="button"
                  onClick={() => setSelectedFile(null)}
                  aria-pressed={activeSelectedFile === null}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-1.5 text-left text-xs transition-colors hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    activeSelectedFile === null
                      ? 'bg-muted/50 font-medium text-foreground'
                      : 'text-muted-foreground',
                  )}
                >
                  <span>{t`Changed files`}</span>
                  <span className="font-mono text-[11px] tabular-nums">
                    {displayedFiles.length}
                  </span>
                </button>
              ) : null}

              {displayedFiles.map((file) => {
                const isSelected = activeSelectedFile === file.path;
                const { dir, name } = splitFilePath(file.path);
                const workingMatch = status?.files.find((f) => f.path === file.path);
                const isDeleted = file.status.trim().toUpperCase().startsWith('D');
                const canRevertFile = Boolean(workingMatch) && !anyMutating && !isSessionRunning;

                return (
                  <div
                    key={file.path}
                    className={cn(
                      'group flex items-center gap-2 bg-background px-3 py-1.5 text-xs transition-colors hover:bg-muted/40',
                      isSelected && 'bg-muted/50',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedFile((current) => (current === file.path ? null : file.path))
                      }
                      aria-pressed={isSelected}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-xs text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <NamedTooltip label={describeFileStatus(file)}>
                        <span
                          className={cn(
                            'inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded border px-1 font-mono text-[10px] font-semibold',
                            statusBadgeStyle(file.untracked ? '?' : file.status),
                          )}
                        >
                          {shortStatusCode(file.status, file.untracked)}
                        </span>
                      </NamedTooltip>

                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-medium text-foreground">{name}</span>
                        {dir ? (
                          <span className="ml-1.5 text-[11px] text-muted-foreground">{dir}</span>
                        ) : null}
                      </span>

                      {file.insertions > 0 || file.deletions > 0 ? (
                        <span className="shrink-0 font-mono text-[11px] tabular-nums">
                          {file.insertions > 0 ? (
                            <span className="text-success">+{file.insertions}</span>
                          ) : null}
                          {file.insertions > 0 && file.deletions > 0 ? ' ' : null}
                          {file.deletions > 0 ? (
                            <span className="text-destructive">−{file.deletions}</span>
                          ) : null}
                        </span>
                      ) : null}
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      {onOpenFile && !isDeleted ? (
                        <NamedTooltip label={t`Open file in worktree`}>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            onClick={() => onOpenFile(file.path)}
                            aria-label={t`Open ${file.path}`}
                            className="size-6 cursor-pointer text-muted-foreground hover:text-foreground"
                          >
                            <FileCodeIcon className="size-3.5" />
                          </Button>
                        </NamedTooltip>
                      ) : null}

                      <NamedTooltip
                        label={
                          isSessionRunning
                            ? t`Wait for the active run to finish before running Git operations.`
                            : canRevertFile
                              ? t`Revert changes to ${name}`
                              : t`Only uncommitted changes can be reverted`
                        }
                      >
                        <span className="inline-flex">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            disabled={!canRevertFile}
                            onClick={() => {
                              setActionError(null);
                              setRevertTarget({
                                mode: 'file',
                                path: file.path,
                                untracked: workingMatch?.untracked,
                              });
                            }}
                            aria-label={t`Revert ${file.path}`}
                            className="size-6 cursor-pointer text-muted-foreground hover:text-destructive"
                          >
                            <RetryIcon className="size-3.5" />
                          </Button>
                        </span>
                      </NamedTooltip>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Full-height virtualized diff pane filling 50% and 100% right panel heights */}
            <div className="flex min-h-0 flex-1 flex-col bg-background">
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-muted/15 px-3 py-1.5 text-[11px] text-muted-foreground">
                <span className="min-w-0 truncate font-mono">
                  {activeSelectedFile ?? t`Changed files`}
                </span>
                {activeSelectedFile &&
                onOpenFile &&
                !displayedFiles
                  .find((f) => f.path === activeSelectedFile)
                  ?.status.trim()
                  .toUpperCase()
                  .startsWith('D') ? (
                  <button
                    type="button"
                    onClick={() => onOpenFile(activeSelectedFile)}
                    className="shrink-0 cursor-pointer font-sans text-[11px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                  >
                    {t`Open file in worktree`}
                  </button>
                ) : null}
              </div>

              {activeDiffQuery.isLoading ? (
                <div className="flex flex-1 items-center justify-center gap-2 px-4 py-6 text-xs text-muted-foreground">
                  <Loader2Icon className="size-3.5 animate-spin" />
                  {t`Loading diff...`}
                </div>
              ) : activeDiffQuery.isError ? (
                <div className="p-3">
                  <CodeInlineError error={activeDiffQuery.error} />
                </div>
              ) : unifiedDiff.trim() ? (
                <div className="flex min-h-0 flex-1 flex-col">
                  <DiffLines unified={unifiedDiff} className="min-h-0 flex-1" />
                  {activeDiffQuery.data?.truncated ? (
                    <p className="shrink-0 border-t border-border/60 px-3 py-1.5 text-[11px] text-muted-foreground">
                      {t`Diff output was truncated for display.`}
                    </p>
                  ) : null}
                </div>
              ) : (
                <p className="px-4 py-6 text-center text-xs text-muted-foreground">
                  {t`No textual diff available for this file.`}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Recent commits section */}
        {isGitRepo && status && status.commits.length > 0 ? (
          <div className="shrink-0 border-t border-border/80">
            <button
              type="button"
              onClick={() => setCommitsOpen((open) => !open)}
              aria-expanded={commitsOpen}
              className="flex w-full cursor-pointer items-center justify-between px-3 py-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="inline-flex items-center gap-1.5">
                {commitsOpen ? (
                  <ChevronDownIcon className="size-3.5" />
                ) : (
                  <ChevronRightIcon className="size-3.5" />
                )}
                <HistoryIcon className="size-3.5" />
                {t`Recent commits (${status.commits.length})`}
              </span>
            </button>
            {commitsOpen ? (
              <ul className="max-h-48 divide-y divide-border/50 overflow-y-auto border-t border-border/60 px-3 py-1">
                {status.commits.map((commit) => (
                  <li key={commit.sha} className="flex items-baseline gap-2 py-1.5 text-xs">
                    <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                      {commit.short_sha}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-foreground">
                      {commit.subject}
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {commit.author}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Commit Dialog */}
      <Dialog open={commitOpen} onOpenChange={setCommitOpen}>
        <DialogContent className="sm:max-w-[460px]">
          <form onSubmit={handleCommitSubmit}>
            <DialogHeader>
              <DialogTitle>{t`Commit changes`}</DialogTitle>
              <DialogDescription>
                {t`Create a Git commit on branch ${status?.branch ?? ''}.`}
              </DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="code-commit-message">{t`Commit message`}</Label>
                <Textarea
                  id="code-commit-message"
                  value={commitMessage}
                  onChange={(event) => setCommitMessage(event.target.value)}
                  placeholder={t`Summarize the changes...`}
                  rows={3}
                  autoFocus
                />
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <Checkbox
                  checked={commitStageAll}
                  onCheckedChange={(checked) => setCommitStageAll(checked === true)}
                />
                {t`Stage all modified and untracked files`}
              </label>
              {commitMutation.error ? <CodeInlineError error={commitMutation.error} /> : null}
            </div>
            <DialogFooter className="mt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCommitOpen(false)}
                disabled={commitMutation.isPending}
                className="cursor-pointer"
              >
                {t`Cancel`}
              </Button>
              <Button
                type="submit"
                disabled={!commitMessage.trim() || commitMutation.isPending}
                className="cursor-pointer"
              >
                {commitMutation.isPending ? (
                  <>
                    <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />
                    {t`Committing...`}
                  </>
                ) : (
                  t`Commit`
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Land to repo Dialog */}
      <Dialog open={landOpen} onOpenChange={setLandOpen}>
        <DialogContent className="sm:max-w-[460px]">
          <form onSubmit={handleLandSubmit}>
            <DialogHeader>
              <DialogTitle>{t`Land branch to repository`}</DialogTitle>
              <DialogDescription>
                {t`Integrate ${status?.branch ?? ''} into the main repository checkout.`}
              </DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="code-land-strategy">{t`Strategy`}</Label>
                <Select
                  value={landStrategy}
                  onValueChange={(value) => setLandStrategy(value as CodeGitLandStrategy)}
                >
                  <SelectTrigger id="code-land-strategy" className="w-full cursor-pointer">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="squash" className="cursor-pointer">
                      {t`Squash commit`}
                    </SelectItem>
                    <SelectItem value="auto" className="cursor-pointer">
                      {t`Auto (fast-forward or merge)`}
                    </SelectItem>
                    <SelectItem value="ff_only" className="cursor-pointer">
                      {t`Fast-forward only`}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="code-land-target">{t`Target branch`}</Label>
                <Input
                  id="code-land-target"
                  value={landTargetBranch}
                  onChange={(event) => setLandTargetBranch(event.target.value)}
                  placeholder={status?.base_branch || t`Default branch`}
                  className="font-mono text-xs"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="code-land-message">{t`Commit message (optional)`}</Label>
                <Textarea
                  id="code-land-message"
                  value={landMessage}
                  onChange={(event) => setLandMessage(event.target.value)}
                  placeholder={t`Leave blank to use default landing message`}
                  rows={2}
                />
              </div>
              {landMutation.error ? <CodeInlineError error={landMutation.error} /> : null}
            </div>
            <DialogFooter className="mt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setLandOpen(false)}
                disabled={landMutation.isPending}
                className="cursor-pointer"
              >
                {t`Cancel`}
              </Button>
              <Button
                type="submit"
                disabled={landMutation.isPending}
                className="cursor-pointer"
              >
                {landMutation.isPending ? (
                  <>
                    <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />
                    {t`Landing...`}
                  </>
                ) : (
                  t`Land to repo`
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create PR Dialog */}
      <Dialog open={prOpen} onOpenChange={setPrOpen}>
        <DialogContent className="sm:max-w-[480px]">
          <form onSubmit={handlePrSubmit}>
            <DialogHeader>
              <DialogTitle>{t`Create pull request`}</DialogTitle>
              <DialogDescription>
                {t`Open a GitHub pull request from branch ${status?.branch ?? ''}.`}
              </DialogDescription>
            </DialogHeader>
            <div className="mt-4 space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="code-pr-title">{t`Title`}</Label>
                <Input
                  id="code-pr-title"
                  value={prTitle}
                  onChange={(event) => setPrTitle(event.target.value)}
                  placeholder={t`Pull request title`}
                  autoFocus
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="code-pr-body">{t`Description`}</Label>
                <Textarea
                  id="code-pr-body"
                  value={prBody}
                  onChange={(event) => setPrBody(event.target.value)}
                  placeholder={t`Describe what changed and why...`}
                  rows={4}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="code-pr-base">{t`Base branch`}</Label>
                  <Input
                    id="code-pr-base"
                    value={prBase}
                    onChange={(event) => setPrBase(event.target.value)}
                    placeholder={status?.base_branch || t`Default branch`}
                    className="font-mono text-xs"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="code-pr-remote">{t`Remote`}</Label>
                  <Select value={prRemote} onValueChange={setPrRemote}>
                    <SelectTrigger id="code-pr-remote" className="w-full cursor-pointer font-mono text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(status?.remotes.length ? status.remotes : [{ name: 'origin', url: '' }]).map(
                        (remote) => (
                          <SelectItem
                            key={remote.name}
                            value={remote.name}
                            className="cursor-pointer font-mono text-xs"
                          >
                            {remote.name}
                          </SelectItem>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <Checkbox
                  checked={prDraft}
                  onCheckedChange={(checked) => setPrDraft(checked === true)}
                />
                {t`Create as draft pull request`}
              </label>
              {prMutation.error ? <CodeInlineError error={prMutation.error} /> : null}
            </div>
            <DialogFooter className="mt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setPrOpen(false)}
                disabled={prMutation.isPending}
                className="cursor-pointer"
              >
                {t`Cancel`}
              </Button>
              <Button
                type="submit"
                disabled={!prTitle.trim() || prMutation.isPending}
                className="cursor-pointer"
              >
                {prMutation.isPending ? (
                  <>
                    <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />
                    {t`Creating PR...`}
                  </>
                ) : (
                  t`Create PR`
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Revert confirmation Dialog */}
      <Dialog
        open={Boolean(revertTarget)}
        onOpenChange={(open) => {
          if (!open) setRevertTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <DialogTitle>
              {revertTarget?.mode === 'file'
                ? t`Revert file changes?`
                : t`Revert all uncommitted changes?`}
            </DialogTitle>
            <DialogDescription>
              {revertTarget?.mode === 'file' && revertTarget.path
                ? t`This discards uncommitted changes in ${revertTarget.path} inside this isolated worktree. This cannot be undone.`
                : t`This discards all uncommitted changes in this isolated worktree. This cannot be undone.`}
            </DialogDescription>
          </DialogHeader>

          {revertTarget?.mode === 'all' ? (
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <Checkbox
                checked={revertIncludeUntracked}
                onCheckedChange={(checked) => setRevertIncludeUntracked(checked === true)}
              />
              {t`Also remove untracked files`}
            </label>
          ) : null}

          {revertMutation.error ? <CodeInlineError error={revertMutation.error} /> : null}

          <DialogFooter className="mt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setRevertTarget(null)}
              disabled={revertMutation.isPending}
              className="cursor-pointer"
            >
              {t`Cancel`}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleConfirmRevert}
              disabled={revertMutation.isPending}
              className="cursor-pointer"
            >
              {revertMutation.isPending ? (
                <>
                  <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />
                  {t`Reverting...`}
                </>
              ) : revertTarget?.mode === 'file' ? (
                t`Revert file`
              ) : (
                t`Revert all`
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
