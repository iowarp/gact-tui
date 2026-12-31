/**
 * View state a person sets on an A2UI component (a table's sort, its filters,
 * its search, its page) that must outlive the component's own mount.
 *
 * A producer redraws a surface with `updateComponents`: a component can move
 * to a new parent (a split view opening beside it) or leave the tree and come
 * back (a section folded and unfolded), and React mounts it afresh each time.
 * Plain `useState` would lose what the person chose. Here it is kept per
 * surface (its components model, so a new `createSurface` lifecycle starts
 * clean) and per component id, for as long as the surface lives.
 */
import {
  createContext,
  useCallback,
  useContext,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';

export interface RetainScope {
  /** The surface's components model; one store per surface lifecycle. */
  owner: object;
  /** The A2UI component id the state belongs to. */
  id: string;
}

const stores = new WeakMap<object, Map<string, unknown>>();

function storeFor(owner: object): Map<string, unknown> {
  let store = stores.get(owner);
  if (!store) {
    store = new Map();
    stores.set(owner, store);
  }
  return store;
}

export const RetainScopeContext = createContext<RetainScope | undefined>(undefined);

/** Whether view state set here outlives a remount. */
export function useRetainsViewState(): boolean {
  return useContext(RetainScopeContext) !== undefined;
}

/**
 * `useState` whose value, inside a `RetainViewState`, comes back when
 * the component mounts again. `slot` names the value within the component.
 * Outside one it is plain `useState`.
 */
export function useRetainedState<T>(
  slot: string,
  initial: T | (() => T),
): [T, Dispatch<SetStateAction<T>>] {
  const scope = useContext(RetainScopeContext);
  const store = scope ? storeFor(scope.owner) : undefined;
  const key = scope ? `${scope.id}\u0000${slot}` : slot;
  const [value, setValue] = useState<T>(() => {
    if (store?.has(key)) return store.get(key) as T;
    return typeof initial === 'function' ? (initial as () => T)() : initial;
  });
  const set = useCallback<Dispatch<SetStateAction<T>>>(
    (next) => {
      setValue((current) => {
        const resolved = typeof next === 'function' ? (next as (previous: T) => T)(current) : next;
        store?.set(key, resolved);
        return resolved;
      });
    },
    [key, store],
  );
  return [value, set];
}
