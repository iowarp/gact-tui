import { expect, it } from 'vitest';
import { restoredWorkbenchState, saveWorkbenchState } from './workbench-tab-storage';

it('restores numbered tabs for the same shell as one focused, pinned terminal', () => {
  const workspaceId = 'ws_restore';
  const terminal = {
    kind: 'terminal' as const,
    sessionId: 'session-one',
    workspaceId,
    cwd: '/repo',
    id: 'terminal:session-one',
    label: 'Terminal',
  };
  const numbered = { ...terminal, id: `${terminal.id}:2`, label: 'Terminal 2' };
  const other = { ...terminal, sessionId: 'session-two', id: 'terminal:session-two' };
  saveWorkbenchState(workspaceId, {
    tabs: [other, terminal, numbered],
    activeTabId: numbered.id,
    pinnedIds: [numbered.id, terminal.id],
  });
  expect(restoredWorkbenchState(workspaceId)).toEqual({
    tabs: [other, terminal],
    activeTabId: terminal.id,
    pinnedIds: [terminal.id],
  });
});
