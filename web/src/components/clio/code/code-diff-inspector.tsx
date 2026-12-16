import {
  FileIcon,
  GitCommitHorizontalIcon,
  GitPullRequestIcon,
  Undo2Icon,
  LandIcon,
  PushIcon,
} from './icons';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import type { CodeChangedFile } from '@clio/core/v3';
import { DiffLines } from '@/components/clio/diff-lines';
import { IconButton } from '@/components/clio/primitives/icon-button';
import { MiddleTruncate } from '@/components/clio/primitives/truncate';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCodeGitDiff, useCodeGitStatus } from '@/hooks/use-code-git';
import { useCodeSessions } from '@/hooks/use-code-sessions';
import { useCodeTransport } from '@/hooks/use-code-transport';
import {
  commitCodeGitWorktree,
  createCodeGitPr,
  landCodeGitWorktree,
  pushCodeGitBranch,
  revertCodeGitFiles,
} from '@/lib/code-api';
import { RefreshIcon } from '@/lib/icon-vocabulary';
import { queryKeys } from '@/lib/query-keys';
import { cn } from '@/lib/utils';
import { ph, plural, t } from '@lingui/core/macro';
import { gitProblem, type CodeGitOutcome, type CodeGitProblem } from './code-engine';
import { CodeGitAlert } from './code-git-error';
import { terminalLease, useTerminalConflict } from './code-interactive';

const isOpen = (f: CodeChangedFile) => f.staged || f.unstaged || f.untracked;
const EMPTY_PR = { title: '', body: '', draft: false };
const FILE_ACTION = {
  className:
    'pointer-coarse:size-9 pointer-fine:opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
  size: 'sm',
} as const;

/** A Code thread's Changes tab: its branch's diff from base, with commit, land and revert. */
export function CodeDiffInspector(props: {
  sessionId: string;
  onOpenFile?: (path: string) => void;
}) {
  const { sessionId, onOpenFile } = props;
  const { settings, transport: tr } = useCodeTransport();
  const qc = useQueryClient();
  const [selectedFile, setSelectedFile] = useState<string>();
  const statusQ = useCodeGitStatus(sessionId);
  const diffQ = useCodeGitDiff(sessionId, selectedFile);
  const loading = statusQ.isFetching || diffQ.isFetching;
  const error = statusQ.error ?? diffQ.error;
  const refresh = () =>
    qc.invalidateQueries({ queryKey: queryKeys.codeGit(settings.endpoint, sessionId) });
  const session = useCodeSessions().sessions.find((s) => s.id === sessionId);
  const leased = Boolean(terminalLease(session?.metadata?.code));
  const isRunning = session?.status === 'running';
  const { notify } = useTerminalConflict();
  const [panel, setPanel] = useState<'none' | 'revert' | 'commit' | 'pr'>('none');
  const [msg, setMsg] = useState('');
  const [pr, setPr] = useState(EMPTY_PR);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState<{ problem: CodeGitProblem } | { outcome: CodeGitOutcome }>();

  const readOnly = isRunning || leased;
  const busy = working || readOnly;
  const files = statusQ.data?.files ?? [];
  const openCount = files.filter(isOpen).length;
  const unlanded = Boolean(statusQ.data && statusQ.data.head_commit !== statusQ.data.base_commit);
  const toggle = (p: 'revert' | 'commit' | 'pr') => setPanel((c) => (c === p ? 'none' : p));
  const closePanel = () => setPanel('none');

  const run = async (title: string, work: () => Promise<CodeGitOutcome | CodeGitProblem>) => {
    setWorking(true);
    setNotice(undefined);
    try {
      const result = await work();
      setNotice('message' in result ? { problem: result } : { outcome: result });
      await refresh();
    } catch (err) {
      if (!notify(err)) setNotice({ problem: gitProblem(title, err) });
    } finally {
      setWorking(false);
    }
  };

  const land = () =>
    void run(t`Land failed`, async () => {
      const res = await landCodeGitWorktree(tr, sessionId, {});
      if (res.landed) {
        const title = plural(res.commits.length, {
          one: 'Landed # commit on the base branch.',
          other:
            res.outcome === 'squashed'
              ? 'Squashed # commits into one commit on the base branch.'
              : 'Landed # commits on the base branch.',
        });
        const detail = res.messages.join('\n');
        return detail ? { title, detail, warning: true } : { title };
      }
      if (res.outcome === 'up_to_date') return { title: t`Nothing new to land.` };
      return {
        title: t`Nothing landed`,
        code: res.outcome,
        message:
          res.outcome === 'conflicts'
            ? t`These files conflict with ${ph({ base: res.base_branch })}. Resolve them in the worktree, commit, then land again.`
            : t`${ph({ base: res.base_branch })} has moved and cannot fast-forward to this thread.`,
        files: res.conflicts,
        details: { base_branch: res.base_branch },
      };
    });
  const push = () =>
    void run(t`Push failed`, async () => {
      const { branch } = await pushCodeGitBranch(tr, sessionId, { set_upstream: true });
      return { title: t`Pushed branch ${ph({ branch })}.` };
    });

  const revert = (file?: CodeChangedFile) =>
    void run(t`Revert failed`, async () => {
      const res = await revertCodeGitFiles(tr, sessionId, file ? [file.path] : undefined);
      if (!file || selectedFile === file.path) setSelectedFile(undefined);
      if (file) return { title: t`Reverted ${ph({ path: file.path })}.` };
      closePanel();
      return {
        title: plural(res.reverted_files.length, {
          one: 'Reverted # file.',
          other: 'Reverted # files.',
        }),
      };
    });
  const submitPanel = () => {
    if (panel === 'revert') revert();
    else if (panel === 'commit')
      void run(t`Commit failed`, async () => {
        const res = await commitCodeGitWorktree(tr, sessionId, {
          message: msg.trim(),
          stage_all: true,
        });
        setMsg('');
        closePanel();
        return { title: t`Committed ${ph({ sha: res.commit_sha.slice(0, 8) })}.` };
      });
    else if (panel === 'pr')
      void run(t`Pull request failed`, async () => {
        const res = await createCodeGitPr(tr, sessionId, {
          title: pr.title.trim(),
          body: pr.body.trim(),
          draft: pr.draft,
        });
        setPr(EMPTY_PR);
        closePanel();
        return { title: t`Pull request created.`, href: res.url || undefined };
      });
  };
  const submitDisabled =
    busy || (panel === 'commit' && !msg.trim()) || (panel === 'pr' && !pr.title.trim());
  const actions = [
    [t`Commit`, GitCommitHorizontalIcon, openCount, 'commit'],
    [t`Land to repo`, LandIcon, unlanded, land],
    [t`Push`, PushIcon, unlanded, push],
    [t`Create PR`, GitPullRequestIcon, unlanded, 'pr'],
    [t`Revert all`, Undo2Icon, openCount, 'revert'],
  ] as const;
  const fileFilter = (file?: CodeChangedFile) => ({
    onClick: () => setSelectedFile(file?.path),
    'aria-pressed': selectedFile === file?.path,
    className: cn(
      'flex min-h-7 items-center justify-between rounded-md px-2 py-1 text-left outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent aria-pressed:text-action pointer-coarse:min-h-10',
      file
        ? 'min-w-0 flex-1 gap-2 font-mono text-meta text-foreground'
        : 'mb-0.5 w-full text-ui font-medium text-muted-foreground',
    ),
  });

  return (
    <section
      aria-label={t`Changes`}
      className="flex h-full min-h-0 w-full flex-col overflow-y-auto bg-card text-card-foreground"
      data-code-surface=""
    >
      <div className="flex items-center justify-between gap-2 px-3 pt-2">
        <div className="flex flex-wrap items-baseline gap-x-3 text-ui font-semibold">
          {files.length
            ? plural(files.length, { one: '# file changed', other: '# files changed' })
            : error
              ? t`Changes unavailable`
              : loading
                ? t`Loading changes…`
                : t`No changes from base`}
          {files.length ? (
            <span className="text-meta font-normal text-muted-foreground">
              {openCount
                ? plural(openCount, { one: '# uncommitted', other: '# uncommitted' })
                : t`All committed`}
            </span>
          ) : null}
        </div>
        <IconButton
          disabled={loading}
          icon={<RefreshIcon />}
          label={t`Refresh git diff`}
          onClick={() => void refresh()}
          size="sm"
        />
      </div>

      {!leased && (files.length || unlanded) ? (
        <div
          className={cn(
            'flex flex-wrap items-center gap-1 border-b px-2 py-2',
            isRunning && 'max-sm:hidden',
          )}
        >
          {actions.map(([label, Icon, available, action]) => (
            <Button
              key={label}
              aria-expanded={typeof action === 'string' ? panel === action : undefined}
              className={cn(
                'gap-1.5 px-2 aria-expanded:bg-accent aria-expanded:text-action pointer-coarse:h-9',
                !available && 'max-sm:hidden',
              )}
              disabled={busy || !available}
              onClick={typeof action === 'string' ? () => toggle(action) : action}
              size="sm"
              type="button"
              variant={action === 'commit' ? 'outline' : 'ghost'}
            >
              <Icon aria-hidden="true" className="size-3.5" />
              {label}
            </Button>
          ))}
        </div>
      ) : null}
      {readOnly && (
        <p className="border-b px-3 py-2 text-meta text-muted-foreground" role="status">
          {leased ? t`Read only` : t`Git actions are available when the turn ends.`}
        </p>
      )}

      {notice && <CodeGitAlert {...notice} onDismiss={() => setNotice(undefined)} />}

      {!readOnly && panel !== 'none' ? (
        <div className="flex flex-col gap-2 border-b border-border bg-muted/30 p-3 text-xs">
          {panel === 'revert' ? (
            <p className="text-foreground">
              {plural(openCount, {
                one: 'Discard the uncommitted change to # file? Commits stay.',
                other: 'Discard the uncommitted changes to # files? Commits stay.',
              })}
            </p>
          ) : panel === 'commit' ? (
            <Input
              aria-label={t`Commit message`}
              className="h-8 text-xs"
              onChange={(e) => setMsg(e.target.value)}
              placeholder={t`feat: describe your change`}
              value={msg}
            />
          ) : (
            <>
              <Input
                aria-label={t`Pull request title`}
                className="h-8 text-xs"
                onChange={(e) => setPr((c) => ({ ...c, title: e.target.value }))}
                placeholder={t`Pull request title`}
                value={pr.title}
              />
              <textarea
                aria-label={t`Pull request description`}
                className="min-h-16 rounded-sm border border-border bg-background px-2 py-2 text-xs text-foreground"
                onChange={(e) => setPr((c) => ({ ...c, body: e.target.value }))}
                placeholder={t`Summary of changes`}
                value={pr.body}
              />
              <label className="flex items-center gap-1.5 text-muted-foreground">
                <input
                  checked={pr.draft}
                  onChange={(e) => setPr((c) => ({ ...c, draft: e.target.checked }))}
                  type="checkbox"
                />
                <span>{t`Open as draft PR`}</span>
              </label>
            </>
          )}
          <div className="flex justify-end gap-1.5">
            <Button onClick={closePanel} size="sm" type="button" variant="ghost">
              {t`Cancel`}
            </Button>
            <Button
              disabled={submitDisabled}
              onClick={submitPanel}
              size="sm"
              type="button"
              variant={panel === 'revert' ? 'destructive' : 'default'}
            >
              {panel === 'revert'
                ? t`Discard changes`
                : panel === 'commit'
                  ? t`Confirm commit`
                  : t`Submit PR`}
            </Button>
          </div>
        </div>
      ) : null}

      {files.length ? (
        <div className="max-h-[30%] shrink-0 overflow-y-auto border-b p-1.5">
          <button type="button" {...fileFilter()}>
            <span>{t`All changed files`}</span>
            <span>{files.length}</span>
          </button>
          {files.map((file) => {
            const open = isOpen(file);
            return (
              <div key={file.path} className="group flex items-center gap-1">
                <button type="button" {...fileFilter(file)}>
                  <MiddleTruncate className="overflow-hidden [&>span:not(:last-child)]:text-muted-foreground [&>span:last-child]:max-w-full [&>span:last-child]:truncate">
                    {file.path}
                  </MiddleTruncate>
                  <span className="flex shrink-0 gap-2 tabular-nums">
                    {open ? null : (
                      <span className="font-sans text-muted-foreground">{t`committed`}</span>
                    )}
                    <span className="text-success">+{file.insertions}</span>
                    <span className="text-destructive">-{file.deletions}</span>
                  </span>
                </button>
                {onOpenFile && !file.status.includes('D') ? (
                  <IconButton
                    {...FILE_ACTION}
                    icon={<FileIcon />}
                    label={t`Open ${ph({ path: file.path })}`}
                    onClick={() => onOpenFile(file.path)}
                  />
                ) : null}
                {open && !readOnly ? (
                  <IconButton
                    {...FILE_ACTION}
                    disabled={busy}
                    icon={<Undo2Icon />}
                    label={t`Revert ${ph({ path: file.path })}`}
                    onClick={() => revert(file)}
                  />
                ) : (
                  <span aria-hidden="true" className="size-6 shrink-0" />
                )}
              </div>
            );
          })}
        </div>
      ) : null}

      {error ? (
        <CodeGitAlert problem={gitProblem(t`Could not read the worktree`, error)} />
      ) : diffQ.data?.diff_text ? (
        <div className="flex min-h-32 flex-1 flex-col">
          {diffQ.data.truncated ? (
            <div className="border-b border-border bg-muted/60 px-3 py-1 text-[11px] text-muted-foreground">
              {t`Diff truncated for display (${ph({ bytes: diffQ.data.total_bytes })} bytes total).`}
            </div>
          ) : null}
          <DiffLines key={selectedFile} className="flex-1" unified={diffQ.data.diff_text} />
        </div>
      ) : files.length ? (
        <p className="p-3 text-ui text-muted-foreground">
          {loading ? t`Loading diff…` : t`No text diff to display.`}
        </p>
      ) : null}
    </section>
  );
}
