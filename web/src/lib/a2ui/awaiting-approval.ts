import { createContext, useContext } from 'react';

/**
 * Whether the person's approval holds up the surface's actions. A plugin page has
 * no conversation, so the asks its actions raise (a connection to a private host)
 * appear in the page's footer, or inside the server dialog that is open (see
 * `page-asks.ts`); while one is open, a sent action says it waits for
 * that approval instead of reading as still being sent. Provided by the plugin page
 * from its pending interactions.
 */
const A2uiAwaitingApprovalContext = createContext(false);

export const A2uiAwaitingApprovalProvider = A2uiAwaitingApprovalContext.Provider;

export function useA2uiAwaitingApproval(): boolean {
  return useContext(A2uiAwaitingApprovalContext);
}
