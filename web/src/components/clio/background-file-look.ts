import type { FileViewLookEvent, McpAppSnapshot } from '@clio/core/v3';
import { createContext } from 'react';

/**
 * The agent looks at a file that no tab here shows and only this app can draw (a 3D model): the
 * window draws it once, off screen, answers with its picture and state, and lets it go
 * (`background-file-looks.tsx`). Nothing the person has open changes. A plugin's page is shown by
 * the agent's own browser instead, with no window at all.
 */
export interface BackgroundFileLook extends FileViewLookEvent {
  workspaceId: string;
  path: string;
}

/** Given around a file drawn for a look: its view answers here, once, in place of offering itself. */
export const BackgroundLookContext = createContext<
  { maxSide: number; answer: (body: McpAppSnapshot & { state?: string[] }) => void } | undefined
>(undefined);

let looks: readonly BackgroundFileLook[] = [];
const listeners = new Set<() => void>();

function publish(next: readonly BackgroundFileLook[]): void {
  looks = next;
  for (const listener of listeners) listener();
}

export function askBackgroundLook(look: BackgroundFileLook): void {
  if (!looks.some((row) => row.call_id === look.call_id)) publish([...looks, look]);
}

export function endBackgroundLook(callId: string): void {
  publish(looks.filter((row) => row.call_id !== callId));
}

export function subscribeBackgroundLooks(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const backgroundLooks = (): readonly BackgroundFileLook[] => looks;
