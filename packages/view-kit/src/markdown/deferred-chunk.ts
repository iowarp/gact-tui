const idlePrefetch = new Set<() => Promise<unknown>>();

/**
 * Load a module that the first screen does not need, once. A failed load is
 * forgotten so the next attempt retries.
 */
export function deferredModule<Module>(load: () => Promise<Module>): {
  load: () => Promise<Module>;
  loaded: () => Module | undefined;
} {
  let pending: Promise<Module> | undefined;
  let value: Module | undefined;
  const run = () => {
    pending ??= load().then(
      (module) => {
        value = module;
        return module;
      },
      (error: unknown) => {
        pending = undefined;
        throw error;
      },
    );
    return pending;
  };
  idlePrefetch.add(run);
  return { load: run, loaded: () => value };
}

/** Warm every deferred module; called from the app's idle route prefetch. */
export function prefetchDeferredChunks(): void {
  for (const load of idlePrefetch) void load().catch(() => undefined);
}
