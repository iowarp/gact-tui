import { useParams } from 'react-router-dom';
import { CodeWorkspaceShell } from '@/components/clio/code/code-workspace-shell';

/**
 * Persistent three-pocket CLIO Code route (`/code` and `/code/:sessionId`).
 * Delegates all Code UI, worktree isolation, and Git controls to the
 * self-contained `components/clio/code/` module.
 */
export function CodePage() {
  const { sessionId } = useParams();
  return <CodeWorkspaceShell sessionId={sessionId} />;
}
