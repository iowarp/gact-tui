import type { ReactNode } from 'react';
import {
  MemoryRouter,
  UNSAFE_LocationContext,
  UNSAFE_RouteContext,
} from 'react-router-dom';

/**
 * Resets outer router context so practice stages run inside a self-contained
 * `MemoryRouter` and can never mutate `window.location` or browser history.
 */
export function PracticeRouter({
  initialEntries = ['/'],
  children,
}: {
  initialEntries?: string[];
  children: ReactNode;
}) {
  return (
    <UNSAFE_LocationContext.Provider value={null as never}>
      <UNSAFE_RouteContext.Provider
        value={{ outlet: null, matches: [], isDataRoute: false }}
      >
        <MemoryRouter initialEntries={initialEntries}>{children}</MemoryRouter>
      </UNSAFE_RouteContext.Provider>
    </UNSAFE_LocationContext.Provider>
  );
}
