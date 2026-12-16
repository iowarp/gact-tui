import { codeChildSchema, type CodeChild, type Session } from '@clio/core/v3';
import type { KeyValueItem } from './primitives/key-value-grid';
import { fileName } from './workbench-shared';
import { t } from '@lingui/core/macro';

/** A Code session's checkout and engine, read from the session it runs in. */
export function sessionCodeChild(session: Session | undefined): CodeChild | undefined {
  if (session?.session_kind !== 'code') return undefined;
  const parsed = codeChildSchema.safeParse(session.metadata?.code ?? {});
  return parsed.success ? parsed.data : undefined;
}

export const repositoryName = fileName;

/** Engine, repository and branch as fact rows; the full paths stay on hover. */
export function codeChildFacts(code: CodeChild): KeyValueItem[] {
  const repository = code.repo_root || code.worktree_path;
  return [
    ...(code.engine_id ? [{ label: t`Engine`, value: code.engine_id, mono: true }] : []),
    ...(repository
      ? [{ label: t`Repository`, value: repositoryName(repository), title: repository }]
      : []),
    ...(code.branch ? [{ label: t`Branch`, value: code.branch, mono: true }] : []),
    ...(code.worktree_path && code.worktree_path !== code.repo_root
      ? [{ label: t`Worktree`, value: code.worktree_path, mono: true, wrap: true }]
      : []),
  ];
}
