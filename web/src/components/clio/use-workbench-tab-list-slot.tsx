import { useCallback, useMemo, useState } from 'react';
import { lazyExport } from '@/lib/lazy-export';
import type { TabListClaimOptions, TabListSlot } from './workbench-tab-list-context';
import type { WorkbenchListKind } from './workbench-list-width';

const WorkbenchListSection = lazyExport(() => import('./workbench-list-column'), 'WorkbenchListSection');
const WorkbenchListHeader = lazyExport(() => import('./workbench-list-column'), 'WorkbenchListHeader');

/**
 * The column beside the tabs when the open tab brings its own list (a study
 * tree, vault files, an outline). Over a narrow panel it is a sheet shown on
 * request.
 */
export function useWorkbenchTabListSlot({
  narrow,
  activeTabId,
}: {
  narrow: boolean | undefined;
  activeTabId: string;
}) {
  const [claimed, setClaimed] = useState<{
    title: string;
    defaultOpen: boolean;
    kind: WorkbenchListKind;
  }>();
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [actionsHost, setActionsHost] = useState<HTMLSpanElement | null>(null);
  // Unset: the default for the tab and width (beside when wide and defaultOpen, else hidden).
  const [open, setOpen] = useState<boolean>();
  const [openFor, setOpenFor] = useState({ tab: activeTabId, narrow });
  if (openFor.tab !== activeTabId || openFor.narrow !== narrow) {
    setOpenFor({ tab: activeTabId, narrow });
    setOpen(undefined);
  }
  const claim = useCallback((next: string, options?: TabListClaimOptions) => {
    const entry = {
      title: next,
      defaultOpen: options?.defaultOpen ?? true,
      kind: options?.kind ?? 'list',
    };
    setClaimed(entry);
    return () => setClaimed((current) => (current === entry ? undefined : current));
  }, []);
  const title = claimed?.title;
  const shown = Boolean(title) && (open ?? (claimed?.defaultOpen !== false && narrow === false));
  const setShown = useCallback((next: boolean) => setOpen(next), []);
  const picked = useCallback(() => {
    if (narrow) setOpen(false);
  }, [narrow]);
  const slot = useMemo<TabListSlot>(
    () => ({
      host: shown ? host : null,
      actionsHost: shown ? actionsHost : null,
      title,
      shown,
      claim,
      setShown,
      picked,
    }),
    [actionsHost, claim, host, picked, setShown, shown, title],
  );
  const column =
    shown && title ? (
      <WorkbenchListSection kind={claimed?.kind} overlay={narrow === true} title={title}>
        <WorkbenchListHeader
          actions={<span ref={setActionsHost} className="contents" />}
          band
          onHide={() => setOpen(false)}
          title={title}
        />
        <div
          ref={setHost}
          data-slot="workbench-tab-list"
          className="min-h-0 flex-1 overflow-y-auto"
        />
      </WorkbenchListSection>
    ) : null;
  return { slot, column, setShown };
}
