import { useContext, useMemo, type ReactNode } from 'react';
import { RetainScopeContext } from './retained-state.js';

/** Keeps the view state of everything inside it for component `id` of the surface `owner`. */
export function RetainViewState({
  owner,
  id,
  children,
}: {
  owner: object | undefined;
  id: string;
  children: ReactNode;
}) {
  const parent = useContext(RetainScopeContext);
  const scopeId = parent ? `${parent.id}/${id}` : id;
  const scope = useMemo(() => (owner ? { owner, id: scopeId } : parent), [owner, parent, scopeId]);
  return <RetainScopeContext.Provider value={scope}>{children}</RetainScopeContext.Provider>;
}
