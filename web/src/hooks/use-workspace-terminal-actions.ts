import { useCallback } from 'react';
import { toast } from 'sonner';
import type { ClioWorkbenchOpenRequest } from '@/components/clio/workbench';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { openWorkspaceTerminal } from '@/tauri/workspace-terminal';
import { t } from '@lingui/core/macro';

/**
 * The session-context-bar terminal actions: the primary embedded-tab reveal
 * and the secondary "open in the OS's own terminal app" escape hatch. The
 * desktop opens both in a known workspace path. The web has only the tab, and
 * only once a session exists, because its shell is the session's server shell.
 */
export function useWorkspaceTerminalActions(
  workspacePath: string | undefined,
  revealWorkbench: (request: ClioWorkbenchOpenRequest) => void,
  sessionId?: string,
) {
  const desktop = inTauri() && Boolean(workspacePath);
  const available = desktop || (!inTauri() && Boolean(sessionId));

  const onOpenSystemTerminal = useCallback(async () => {
    if (!workspacePath) return;
    try {
      await openWorkspaceTerminal(workspacePath);
    } catch (error) {
      toast.error(t`Could not open the workspace terminal`, {
        description:
          error instanceof Error ? error.message : t`No supported terminal could be started.`,
      });
    }
  }, [workspacePath]);

  const onOpenTerminal = useCallback(async () => {
    revealWorkbench({ kind: 'terminal', cwd: workspacePath ?? '' });
  }, [revealWorkbench, workspacePath]);

  return {
    onOpenSystemTerminal: desktop ? onOpenSystemTerminal : undefined,
    onOpenTerminal: available ? onOpenTerminal : undefined,
  };
}
