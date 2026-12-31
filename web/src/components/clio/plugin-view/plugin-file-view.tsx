import { useMemo } from 'react';
import { toast } from 'sonner';
import type { OpenedViewFile, PluginViewer, ViewFileSource } from '@clio/core/v3';
import { PluginView } from './plugin-view';
import { ph, t } from '@lingui/core/macro';

/**
 * A file in a plugin's viewer, for the body of a `FileViewerShell`. A viewer that says it cannot
 * show the file is declined: `useFileViewer` then gives the next one, and the person reads why.
 */
export function PluginFileView({
  file,
  locator,
  onDecline,
  onSavedAs,
  sessionId,
  viewer,
  workspaceId,
}: {
  /** Keep it the same object while it is the same file. */
  file: ViewFileSource;
  locator?: string;
  /** The viewer cannot show the file, or is not there any more: the next one that fits does. */
  onDecline: (viewer: string) => void;
  /** The person saved it from the page, and this is what it is saved as. */
  onSavedAs?: (file: OpenedViewFile) => void;
  sessionId?: string;
  viewer: PluginViewer;
  workspaceId: string;
}) {
  const target = useMemo(
    () => ({
      workspaceId,
      view: viewer.id,
      placement: 'viewer' as const,
      sessionId: sessionId || null,
      file,
    }),
    [file, sessionId, viewer.id, workspaceId],
  );
  return (
    <PluginView
      locator={locator}
      onElsewhere={() => onDecline(viewer.id)}
      onSavedAs={onSavedAs}
      onUnsupported={(message) => {
        toast(t`${ph({ viewer: viewer.title })} cannot show this file`, { description: message });
        onDecline(viewer.id);
      }}
      target={target}
      title={viewer.title}
    />
  );
}
