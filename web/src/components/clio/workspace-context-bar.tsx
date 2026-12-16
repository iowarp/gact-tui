import type { Session } from '@clio/core/v3';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { handoffAgentToCode } from '@/lib/code-api';
import { useCodeTransport } from '@/hooks/use-code-transport';
import type { useSessionHistoryActions } from '@/hooks/use-session-history-actions';
import type { useWorkspaceNavigationActions } from '@/hooks/use-workspace-navigation-actions';
import type { useWorkspaceTerminalActions } from '@/hooks/use-workspace-terminal-actions';
import { codeSessionPath, sessionPath } from './session-path';
import { ClioSessionContextBar } from './session-context-bar';

/**
 * The conversation's breadcrumb: its workspace, its parent, and the history actions
 * (fork, compact, undo, share) with their shared pending state.
 */
export function WorkspaceContextBar({
  session,
  parentSession,
  workspaceLabel,
  endpoint,
  history,
  navigationActions,
  terminalActions,
  onOpenWorkspace,
}: {
  session: Session;
  parentSession: Session | undefined;
  workspaceLabel: string | undefined;
  endpoint: string;
  history: ReturnType<typeof useSessionHistoryActions>;
  navigationActions: ReturnType<typeof useWorkspaceNavigationActions>['navigationActions'];
  terminalActions: ReturnType<typeof useWorkspaceTerminalActions>;
  onOpenWorkspace?: () => void;
}) {
  const navigate = useNavigate();
  const { transport } = useCodeTransport();
  return (
    <ClioSessionContextBar
      workspaceLabel={workspaceLabel}
      management={{ session, actions: navigationActions, endpoint }}
      actionsPending={history.isPending}
      onCompact={async () => {
        await history.compact.mutateAsync();
      }}
      onFork={async () => {
        await history.fork.mutateAsync(undefined);
      }}
      onOpenWorkspace={onOpenWorkspace}
      onOpenSystemTerminal={terminalActions.onOpenSystemTerminal}
      onContinueInCode={async () => {
        try {
          const code = await handoffAgentToCode(transport, { source_session_id: session.id });
          navigate(codeSessionPath(code.session_id));
        } catch (reason) {
          toast.error(reason instanceof Error ? reason.message : String(reason));
          throw reason;
        }
      }}
      onReturnToParent={(parent) => navigate(sessionPath(parent))}
      onShare={async (ttlSeconds) => (await history.share.mutateAsync(ttlSeconds)).url}
      onUndo={async () => {
        await history.undo.mutateAsync();
      }}
      parentSession={parentSession}
      session={session}
    />
  );
}
