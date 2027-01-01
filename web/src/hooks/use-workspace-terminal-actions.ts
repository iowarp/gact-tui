import { useCallback } from 'react';
import { toast } from 'sonner';
import type { ClioWorkbenchOpenRequest } from '@/components/clio/workbench';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { openWorkspaceTerminal } from '@/tauri/workspace-terminal';
import { t } from '@lingui/core/macro';

/**
 * The session's terminal actions: the embedded-tab reveal, the same with a
 * command from the conversation typed at its prompt, and the secondary "open in
 * the OS's own terminal app" escape hatch. All are desktop (Tauri) only and need a known workspace path.
 */
export function useWorkspaceTerminalActions(
  workspacePath: string | undefined,
  revealWorkbench: (request: ClioWorkbenchOpenRequest) => void,
) {
  const available = inTauri() && Boolean(workspacePath);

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
    if (!workspacePath) return;
    revealWorkbench({ kind: 'terminal', cwd: workspacePath });
  }, [revealWorkbench, workspacePath]);

  const onRunInTerminal = useCallback(
    (command: string) => {
      if (workspacePath) revealWorkbench({ kind: 'terminal', cwd: workspacePath, command });
    },
    [revealWorkbench, workspacePath],
  );

  return {
    onOpenSystemTerminal: available ? onOpenSystemTerminal : undefined,
    onOpenTerminal: available ? onOpenTerminal : undefined,
    /** Types a command at the prompt of this conversation's terminal; never enters it. */
    onRunInTerminal: available ? onRunInTerminal : undefined,
  };
}
