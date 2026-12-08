import { createContext, useContext, useEffect, type ReactNode } from 'react';

/**
 * A plugin page's open asks (a connection to a private host its Test raised), for a
 * server dialog to draw inside itself. The page draws them in its footer, which a
 * modal dialog covers and makes inert; while a dialog shows, it holds them instead,
 * so the person answers the ask where they pressed Test. Provided by the plugin page.
 */
export interface A2uiPageAsks {
  /** The page's pending asks, already drawn; null when there are none. */
  asks: ReactNode;
  /** Takes the asks into an open dialog; the returned function gives them back. */
  hold: () => () => void;
}

const A2uiPageAsksContext = createContext<A2uiPageAsks | undefined>(undefined);

export const A2uiPageAsksProvider = A2uiPageAsksContext.Provider;

/** The page's asks for a dialog that is showing, or null outside a plugin page. */
export function useA2uiPageAsks(shown: boolean): ReactNode {
  const page = useContext(A2uiPageAsksContext);
  const hold = page?.hold;
  useEffect(() => (shown && hold ? hold() : undefined), [shown, hold]);
  return shown ? (page?.asks ?? null) : null;
}
