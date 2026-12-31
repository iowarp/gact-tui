import { useCallback, useState } from 'react';
import type { FileViewerAction, FileViewerContentsReader } from '@clio/view-kit/a2ui/file-viewer-action-context';
import type { RendererModes } from './file-viewer-modes';

/** Keeps one entry per registering renderer, unchanged when the contents are the same. */
export function useEntryRegistry<T>(same: (left: T, right: T) => boolean) {
  const [entries, setEntries] = useState<ReadonlyMap<string, T>>(new Map());
  const register = useCallback(
    (id: string, value?: T) =>
      setEntries((current) => {
        const previous = current.get(id);
        if (previous === value) return current;
        if (previous !== undefined && value !== undefined && same(previous, value)) return current;
        const next = new Map(current);
        if (value === undefined) next.delete(id);
        else next.set(id, value);
        return next;
      }),
    [same],
  );
  return [entries, register] as const;
}

export const sameFacts = (left: readonly string[], right: readonly string[]) =>
  left.join('\u0000') === right.join('\u0000');
export const sameReader = (left: FileViewerContentsReader, right: FileViewerContentsReader) =>
  left === right;
export const sameActions = (
  left: readonly FileViewerAction[],
  right: readonly FileViewerAction[],
) => left === right;
export const sameModes = (left: RendererModes, right: RendererModes) => left === right;
