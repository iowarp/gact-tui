import { createContext, useContext } from 'react';

/**
 * Where the conversation rail can dock. The shell owns this: the rail is a
 * permanent column beside the conversation while the right pocket is closed
 * and the conversation (after the left bar) keeps its minimum width; otherwise
 * it is an overlay that any click outside hides.
 */
export interface ConversationRailDock {
  /** The column beside the conversation the docked rail renders into. */
  host: HTMLElement | null;
  /** The right pocket is closed and there is room beside the conversation. */
  dockable: boolean;
}

const NO_DOCK: ConversationRailDock = { host: null, dockable: false };

export const ConversationRailDockContext = createContext<ConversationRailDock>(NO_DOCK);

export function useConversationRailDock(): ConversationRailDock {
  return useContext(ConversationRailDockContext);
}

/** The docked rail's width: the spec's 22% of the window, never under 280 px. */
export function dockedRailWidth(windowWidth: number): number {
  return Math.max(280, Math.round(windowWidth * 0.22));
}
