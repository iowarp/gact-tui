import { useLingui } from '@lingui/react/macro';
import { AlertCircleIcon } from 'lucide-react';

import { ExternalAgentRequestError } from '@/lib/external-agents';
import { cn } from '@clio/view-kit/react/cn';

function useCodeErrorMessage() {
  const { t } = useLingui();

  return (error: unknown): string => {
    if (error instanceof ExternalAgentRequestError) {
      const cause =
        typeof error.details?.cause === 'string' ? error.details.cause.trim() : undefined;
      switch (error.code) {
        case 'code_worktree_missing':
          return t`The isolated worktree for this code thread is no longer present on disk.`;
        case 'session_busy':
          return t`Wait for the active run to finish before running Git operations.`;
        case 'rewind_recovery_required':
          return t`This thread needs rewind recovery before continuing.`;
        case 'not_a_git_repo':
          return t`This folder is not a Git repository.`;
        case 'missing_base_branch':
          return t`No base branch is configured for this code thread.`;
        case 'uncommitted_changes':
          return t`Commit or revert uncommitted changes in the worktree first.`;
        case 'base_checkout_dirty':
          return t`The repository's base checkout has uncommitted changes. Clean or stash it before landing.`;
        case 'nothing_to_commit':
          return t`There are no modified files to commit.`;
        case 'git_identity_missing':
          return t`Configure git user.name and user.email before committing.`;
        case 'detached_head':
          return t`This worktree is on a detached HEAD. Switch to a branch before pushing or landing.`;
        case 'gh_unavailable':
          if (cause === 'not_installed') {
            return t`GitHub CLI (gh) is not installed on this machine.`;
          }
          if (cause === 'remote_not_hosted') {
            return t`The configured Git remote is not hosted on GitHub.`;
          }
          if (cause === 'not_authenticated') {
            return t`GitHub CLI (gh) is not signed in. Authenticate with gh auth login and retry.`;
          }
          return t`Pull request creation requires an authenticated GitHub CLI (gh) and a GitHub remote.`;
        case 'gh_timeout':
          return t`GitHub CLI timed out while creating the pull request.`;
        case 'unknown_remote':
          return t`The selected Git remote was not found in this repository.`;
        case 'empty_commit_message':
          return t`Enter a commit message before committing.`;
        case 'empty_pr_title':
          return t`Enter a pull request title before creating a pull request.`;
        case 'confirmation_required':
          return t`Confirm the revert action before discarding changes.`;
        case 'git_not_found':
          return t`Git is not installed or not available in the backend environment.`;
        case 'workspace_ops_unsupported':
          return t`This coding backend does not support repository or Git operations.`;
        case 'external_agent_unavailable':
          return t`The coding engine is currently unavailable.`;
        default:
          return error.message || t`Git operation failed.`;
      }
    }
    if (error instanceof Error && error.message.trim()) {
      return error.message;
    }
    return t`Something went wrong. Please try again.`;
  };
}

export function CodeInlineError({
  error,
  className,
}: {
  error: unknown;
  className?: string;
}) {
  const formatError = useCodeErrorMessage();
  if (!error) return null;

  return (
    <div
      role="alert"
      className={cn(
        'flex items-start gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive',
        className,
      )}
    >
      <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0" />
      <span className="min-w-0 break-words leading-relaxed">{formatError(error)}</span>
    </div>
  );
}
