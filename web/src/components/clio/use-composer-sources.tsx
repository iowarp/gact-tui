import { TransportError, type WorkspaceReference } from '@clio/core/v3';
import { useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ConnectedSourcePicker } from './connected-source-picker';
import { SourceDownloadAttachment } from './source-download-attachment';
import {
  changeDraftAttachments,
  useDraftAttachments,
  type PendingDownload,
} from '@/lib/composer-attachments';
import {
  readComposerDraftForStorageKey,
  writeComposerDraftForStorageKey,
} from '@/hooks/use-composer-draft';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { isSourceAttachment } from '@/lib/composer-reference-domain';
import { connectionScope } from '@/lib/connection-scope';
import { useSourceDraftLifecycle } from './use-source-draft-lifecycle';
import { toast } from 'sonner';
import { t } from '@lingui/core/macro';

/** Own the shared attachment picker and directory-drop handoff for the composer. */
export function useComposerSources(
  workspaceId: string,
  onSelect: (reference: WorkspaceReference) => void,
  onUploadFiles?: () => void,
  sessionId?: string,
  /** The draft that keeps the folders still being prepared. */
  draftKey?: string,
) {
  const { settings } = useConnectionSettings();
  const repository = useRepository();
  const queryClient = useQueryClient();
  // The source list tells whether this service offers connected data at all
  // (it shares the session inventory's query); a 404 means it doesn't, and the
  // route would open onto a dead end.
  const storageScope = connectionScope(settings);
  const sourceProbe = useQuery({
    queryKey: ['connected-storage', storageScope, workspaceId, 'sources'],
    queryFn: ({ signal }) => repository.connectedSources(workspaceId, signal),
    enabled: Boolean(workspaceId),
    retry: false,
    staleTime: 60_000,
  });
  const offered =
    Boolean(workspaceId) &&
    (sourceProbe.isSuccess ||
      Boolean(
        sourceProbe.error &&
          !(sourceProbe.error instanceof TransportError && sourceProbe.error.status === 404),
      ));
  const lifecycle = useSourceDraftLifecycle(workspaceId);
  const [location, setLocation] = useState<{
    folder: string;
    folderName?: string;
    downloaded: boolean;
  }>();
  const scope = `${connectionScope(settings)}:${workspaceId}:${sessionId ?? 'draft'}`;
  const current = useRef({ scope, onSelect });
  useLayoutEffect(() => {
    current.current = { scope, onSelect };
    return () => {
      current.current = { scope: '', onSelect };
    };
  }, [scope, onSelect]);
  const [open, setOpen] = useState(false);
  const [droppedFolder, setDroppedFolder] = useState<File[]>([]);
  const [unkept, setUnkept] = useState<readonly PendingDownload[]>([]);
  const held = useDraftAttachments(draftKey).downloads;
  const pending = draftKey === undefined ? unkept : held;
  const changeDownloads = (
    change: (rows: readonly PendingDownload[]) => readonly PendingDownload[],
  ) => {
    if (draftKey === undefined) setUnkept(change);
    else changeDraftAttachments(draftKey, ({ downloads }) => ({ downloads: change(downloads) }));
  };
  /**
   * Attaches what was picked or prepared to the draft it was for, which keeps it when this
   * message box was put away meanwhile: another conversation, or another layout of this one.
   */
  const attach = (reference: WorkspaceReference) => {
    if (current.current.scope === scope) {
      current.current.onSelect(reference);
      return;
    }
    if (draftKey === undefined) return;
    const draft = readComposerDraftForStorageKey(draftKey);
    if (draft.references.some((row) => row.reference.id === reference.id)) return;
    writeComposerDraftForStorageKey(draftKey, draft.text, [
      ...draft.references,
      { offset: isSourceAttachment(reference) ? 0 : draft.text.length, reference },
    ]);
  };
  const removeDownload = (operationId: string) =>
    changeDownloads((rows) => rows.filter((row) => row.operationId !== operationId));
  const close = () => {
    setOpen(false);
    setLocation(undefined);
    setDroppedFolder([]);
  };
  return {
    pending: pending.length > 0,
    attachments: pending.length ? (
      <div
        role="group"
        aria-label={t`Preparing source attachments`}
        className="flex w-full flex-wrap gap-2 px-3 pt-3"
      >
        {pending.map((row) => (
          <SourceDownloadAttachment
            key={row.operationId}
            workspaceId={workspaceId}
            source={row.source}
            operationId={row.operationId}
            selection={row.selection}
            onRemove={async () => {
              try {
                await lifecycle.removeDownload(row.source.id, row.selection?.draftId);
                removeDownload(row.operationId);
              } catch (error) {
                toast.error(t`Could not remove download`, {
                  description: error instanceof Error ? error.message : String(error),
                });
              }
            }}
            onSelect={(reference) => {
              attach(reference);
              removeDownload(row.operationId);
            }}
          />
        ))}
      </div>
    ) : null,
    open: offered ? () => setOpen(true) : undefined,
    /** The connected-data probe hasn't answered: whether `+` is a menu is not known yet. */
    probing: Boolean(workspaceId) && sourceProbe.isPending,
    openReference: (reference: WorkspaceReference) => {
      queryClient.setQueryData(
        ['connected-storage-selection', connectionScope(settings), workspaceId],
        reference.navigation.source_id,
      );
      setLocation({
        folder: String(reference.navigation.source_path ?? ''),
        folderName:
          typeof reference.navigation.source_name === 'string'
            ? reference.navigation.source_name
            : undefined,
        downloaded: reference.navigation.source_linked === 'false',
      });
      setOpen(true);
    },
    drop: offered
      ? (files: File[]) => {
          setDroppedFolder(files);
          setOpen(true);
        }
      : undefined,
    picker: workspaceId ? (
      <ConnectedSourcePicker
        workspaceId={workspaceId}
        sessionId={sessionId}
        open={open}
        onOpenChange={(next) => {
          if (next) setOpen(true);
          else close();
        }}
        initialFolderFiles={droppedFolder}
        initialFolder={location?.folder}
        initialFolderName={location?.folderName}
        initialDownloaded={location?.downloaded}
        onDownloadStarted={(source, operationId, selection) => {
          if (draftKey === undefined && current.current.scope !== scope) return;
          changeDownloads((rows) => [
            ...rows.filter((row) => row.operationId !== operationId),
            { source, operationId, selection },
          ]);
          close();
        }}
        onUploadFiles={
          onUploadFiles
            ? () => {
                close();
                onUploadFiles();
              }
            : undefined
        }
        onSelect={(reference) => {
          attach(reference);
          close();
        }}
      />
    ) : null,
  };
}
