import {
  viewAccessRequestedSchema,
  viewAccessSettledSchema,
  viewChangedSchema,
  viewHostRequestedSchema,
  viewHostSettledSchema,
  viewReloadSchema,
  type TransportFrame,
  type ViewAccessRequested,
  type ViewChanged,
  type ViewHostRequested,
  type ViewHostSettled,
  type ViewReload,
} from '@clio/core/v3';

/**
 * The `view.*` events of the app's one global stream, handed to the view they are about. An
 * opening belongs to one window, so an event for one that is not mounted here is another's.
 */
export interface ViewEvents {
  /** The page tried to reach a host its plugin may not; the person is asked. */
  hostRequested: (question: ViewHostRequested) => void;
  hostSettled: (question: ViewHostSettled) => void;
  /** Its plugin needs the person's word: for its code, a file, or what its page wants to use. */
  accessRequested: (question: ViewAccessRequested) => void;
  accessSettled: () => void;
  /** What the page may load or use has changed: load its frame again. */
  reload: (now: ViewReload) => void;
  changed: (what: ViewChanged) => void;
  /** Events may have been missed, or a plugin changed: read again what the page follows. */
  recheck: () => void;
}

const mounted = new Map<string, ViewEvents>();
const checks = new Set<() => void>();

/** Hear when plugins changed, or may have: a view may have ended, or have a new version. */
export function onPluginsChanged(check: () => void): () => void {
  checks.add(check);
  return () => void checks.delete(check);
}

export function onViewEvents(opening: string, events: ViewEvents): () => void {
  mounted.set(opening, events);
  return () => {
    if (mounted.get(opening) === events) mounted.delete(opening);
  };
}

/** Hand one frame of the global stream to the view it is for. */
export function dispatchViewFrame({ eventName, data }: TransportFrame): void {
  if (
    eventName === 'stream.live' ||
    eventName === 'stream.gap' ||
    eventName === 'plugins.updated'
  ) {
    for (const events of mounted.values()) events.recheck();
    for (const check of checks) check();
    return;
  }
  if (!mounted.size || !eventName.startsWith('view.')) return;
  const payload = (data as { payload?: unknown } | null)?.payload;
  const deliver = <T extends { opening: string }>(
    schema: { safeParse: (value: unknown) => { success: boolean; data?: T; error?: unknown } },
    tell: (events: ViewEvents, row: T) => void,
  ) => {
    const row = schema.safeParse(payload);
    if (!row.success || !row.data) {
      console.warn(`An event of a plugin's view could not be read (${eventName}):`, row.error);
      return;
    }
    const events = mounted.get(row.data.opening);
    if (events) tell(events, row.data);
  };
  if (eventName === 'view.host.requested')
    deliver(viewHostRequestedSchema, (events, row) => events.hostRequested(row));
  else if (eventName === 'view.host.settled')
    deliver(viewHostSettledSchema, (events, row) => events.hostSettled(row));
  else if (eventName === 'view.access.requested')
    deliver(viewAccessRequestedSchema, (events, row) => events.accessRequested(row));
  else if (eventName === 'view.access.settled')
    deliver(viewAccessSettledSchema, (events) => events.accessSettled());
  else if (eventName === 'view.reload')
    deliver(viewReloadSchema, (events, row) => events.reload(row));
  else if (eventName === 'view.changed')
    deliver(viewChangedSchema, (events, row) => events.changed(row));
}
