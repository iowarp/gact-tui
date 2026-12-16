import { createElement, lazy, Suspense, type ComponentProps, type ComponentType, type ReactNode } from 'react';

/** Load a named component export lazily behind a Suspense boundary. */
// oxlint-disable-next-line typescript/no-explicit-any
export function lazyExport<M extends Record<K, ComponentType<any>>, K extends keyof M>(
  load: () => Promise<M>,
  name: K,
  fallback: ReactNode = null,
): ComponentType<ComponentProps<M[K]>> {
  const Lazy = lazy(() => load().then((module) => ({ default: module[name] })));
  return function LazyExport(props: ComponentProps<M[K]>) {
    return createElement(Suspense, { fallback }, createElement(Lazy, props));
  };
}
