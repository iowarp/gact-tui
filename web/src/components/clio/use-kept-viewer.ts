import { useCallback, useContext, useState } from 'react';
import type { PluginViewer } from '@clio/core/v3';
import { useUnsavedTabs, WorkbenchTabId } from './plugin-view/unsaved';

/**
 * The plugin's viewer that shows a file, which is the selected one, but for two cases where
 * another must not take its place by itself. One whose plugin was turned off, removed or declined
 * stays, and the view says so there. One with edits that are not saved stays when another becomes
 * the default. `release` is the person's word that another may take its place.
 */
export function useKeptViewer({
  of,
  selected,
  viewers,
}: {
  /** What is shown where: a file in a conversation. */
  of: string;
  selected: PluginViewer | undefined;
  /** The viewers there are; absent until they were read. */
  viewers: readonly PluginViewer[] | undefined;
}): { viewer: PluginViewer | undefined; gone: boolean; release: () => void } {
  const edited = useUnsavedTabs().has(useContext(WorkbenchTabId) ?? '');
  const [shown, setShown] = useState<{ of: string; viewer?: PluginViewer; released?: boolean }>({
    of,
  });
  const last = shown.of === of && !shown.released ? shown.viewer : undefined;
  const listed = viewers?.find(({ id }) => id === last?.id);
  const gone = last !== undefined && viewers !== undefined && !listed;
  const viewer = gone ? last : (edited && listed) || selected;
  if (shown.of !== of || (shown.viewer !== viewer && viewers)) setShown({ of, viewer });
  const release = useCallback(() => setShown((row) => ({ ...row, released: true })), []);
  return { viewer, gone, release };
}
