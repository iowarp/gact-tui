import type { Workspace } from '@clio/core/v3';
import { useState, type ReactNode } from 'react';
import { Input } from '@clio/view-kit/react/input';
import { Label } from '@clio/view-kit/react/label';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { capitalize, vocab } from '@/lib/brand-vocabulary';
import { DeleteIcon, EditIcon } from '@clio/view-kit/react/icon-vocabulary';
import { deleteFailure, isPartialSessionDeleteFailure } from '@/lib/resource-delete';
import { ClioPathPicker } from './path-picker';
import { DialogFrame } from '@clio/view-kit/react/dialog-frame';
import { t } from '@lingui/core/macro';

const { workspace } = vocab;
/** The brand's workspace noun as a field-label start; the noun itself is not translated. */
const Workspace = capitalize(workspace);

const TEXT_FIELD = 'h-[30px] text-menu md:text-menu';

export type ResourceTarget = {
  kind: 'workspace' | 'session';
  id: string;
  label: string;
};

export interface ResourceActions {
  createWorkspace: (input: { name: string; rootPath: string }) => Promise<void>;
  renameWorkspace: (workspaceId: string, name: string) => Promise<void>;
  updateWorkspace: (
    workspaceId: string,
    input: { name: string; root_path: string },
  ) => Promise<void>;
  grantWorkspaceFolder: (workspaceId: string, path: string) => Promise<void>;
  revokeWorkspaceFolder: (workspaceId: string, path: string) => Promise<void>;
  renameSession: (sessionId: string, title: string) => Promise<void>;
  setWorkspacePinned: (workspaceId: string, pinned: boolean) => Promise<void>;
  setSessionPinned: (sessionId: string, pinned: boolean) => Promise<void>;
  archiveSession: (sessionId: string) => Promise<void>;
  /** Branches a conversation into a new one and opens it. */
  forkSession?: (sessionId: string) => Promise<void>;
  /** Moves a conversation or branch into another workspace (`x_clio_session_move`). */
  moveSession?: (sessionId: string, workspaceId: string) => Promise<void>;
  /** Appends a compaction checkpoint and reports whether the service compacted. */
  compactSession?: (sessionId: string) => Promise<void>;
  /** Permanently removes the conversation's last stored message. */
  undoSession?: (sessionId: string) => Promise<void>;
  /** Mints a read-only share link and resolves to its absolute URL. */
  shareSession?: (sessionId: string, ttlSeconds: number) => Promise<string>;
  /** Desktop only: opens the OS terminal app at a workspace folder. */
  openSystemTerminal?: (workspacePath: string) => Promise<void>;
  /** Desktop only: shows a workspace folder in the system file manager. */
  openSystemFolder?: (workspacePath: string) => Promise<void>;
  restoreSession: (sessionId: string) => Promise<void>;
  deleteWorkspace: (workspaceId: string) => Promise<void>;
  deleteSession: (sessionId: string) => Promise<void>;
  exportSession: (
    sessionId: string,
    mode: import('@clio/core/v3').SessionExportMode,
    options?: import('@clio/core/v3').SessionExportOptions,
  ) => Promise<{
    download_path: string;
    filename: string;
    document_omissions?: import('@clio/core/v3').SessionDocumentOmissionsSummary;
  }>;
  previewSessionDocumentOmissions?: (
    sessionId: string,
    mode: import('@clio/core/v3').SessionExportMode,
    signal?: AbortSignal,
  ) => Promise<import('@clio/core/v3').SessionDocumentOmissionsSummary>;
  importSession: (value: unknown) => Promise<void>;
}

interface ClioResourceDialogsProps {
  actions: ResourceActions;
  createWorkspaceOpen: boolean;
  deleteTarget: ResourceTarget | null;
  onCreateWorkspaceOpenChange: (open: boolean) => void;
  onDeleteTargetChange: (target: ResourceTarget | null) => void;
  onRenameTargetChange: (target: ResourceTarget | null) => void;
  renameTarget: ResourceTarget | null;
  workspaces: readonly Workspace[];
}

export function ClioResourceDialogs(props: ClioResourceDialogsProps) {
  return (
    <>
      {props.createWorkspaceOpen ? (
        <CreateWorkspaceDialog
          actions={props.actions}
          onClose={() => props.onCreateWorkspaceOpenChange(false)}
          workspaces={props.workspaces}
        />
      ) : null}
      {props.renameTarget ? (
        <RenameResourceDialog
          actions={props.actions}
          key={`${props.renameTarget.kind}:${props.renameTarget.id}`}
          onClose={() => props.onRenameTargetChange(null)}
          target={props.renameTarget}
        />
      ) : null}
      {props.deleteTarget ? (
        <DeleteResourceDialog
          actions={props.actions}
          key={`${props.deleteTarget.kind}:${props.deleteTarget.id}`}
          onClose={() => props.onDeleteTargetChange(null)}
          target={props.deleteTarget}
        />
      ) : null}
    </>
  );
}

/** + on Workspaces. A new conversation is a draft page (?), not a dialog. */
function CreateWorkspaceDialog({
  actions,
  onClose,
  workspaces,
}: {
  actions: ResourceActions;
  onClose: () => void;
  workspaces: readonly Workspace[];
}) {
  const [workspaceName, setWorkspaceName] = useState('');
  const [rootPath, setRootPath] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const { captureOrigin, canApplyLiveUi, isMounted } = useConnectionActionOrigin();

  const submit = async () => {
    const origin = captureOrigin();
    setPending(true);
    setError(undefined);
    try {
      const trimmedPath = rootPath.trim();
      await actions.createWorkspace({
        name:
          workspaceName.trim() || trimmedPath.split(/[\\/]+/).at(-1) || capitalize(vocab.workspace),
        rootPath: trimmedPath,
      });
      if (canApplyLiveUi(origin)) onClose();
    } catch (reason) {
      if (canApplyLiveUi(origin)) {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      if (isMounted()) setPending(false);
    }
  };

  return (
    <DialogFrame
      confirm={{
        label: pending ? t`Creating?` : t`Create ${workspace}`,
        disabled: pending || !rootPath.trim(),
        onConfirm: () => void submit(),
      }}
      description={t`Name it and choose the folder it works in.`}
      onOpenChange={(open) => !open && onClose()}
      open
      title={t`New ${workspace}`}
    >
      <WorkspaceFields
        name={workspaceName}
        onNameChange={setWorkspaceName}
        onPathChange={setRootPath}
        path={rootPath}
        workspaces={workspaces}
      />
      {error ? (
        <p className="mt-2 text-menu text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </DialogFrame>
  );
}

function WorkspaceFields({
  name,
  onNameChange,
  onPathChange,
  path,
  workspaces,
}: {
  name: string;
  onNameChange: (value: string) => void;
  onPathChange: (value: string) => void;
  path: string;
  workspaces: readonly Workspace[];
}) {
  return (
    <div className="grid gap-3">
      <StackedField htmlFor="new-workspace-name" label={t`${Workspace} name`}>
        <Input
          autoFocus
          className={TEXT_FIELD}
          id="new-workspace-name"
          onChange={(event) => onNameChange(event.target.value)}
          placeholder={t`EarthScope analysis`}
          value={name}
        />
      </StackedField>
      <StackedField
        description={t`Becomes the ${workspace} boundary. Files aren’t moved.`}
        htmlFor="new-workspace-folder"
        label={t`${Workspace} folder`}
      >
        <ClioPathPicker
          className="h-[30px]"
          inputId="new-workspace-folder"
          knownFolders={workspaces.flatMap((workspace) =>
            (workspace.source_folders?.length
              ? workspace.source_folders
              : [
                  {
                    name: workspace.display_name,
                    path: workspace.path,
                    primary: true,
                  },
                ]
            ).map((folder) => ({
              name: folder.name,
              path: folder.path,
              detail: `${workspace.display_name}: ${folder.path}`,
            })),
          )}
          onChange={onPathChange}
          placeholder={t`Choose a folder`}
          value={path}
        />
      </StackedField>
    </div>
  );
}

/** Spec `.xf`: a 12px label above a full-width 30px field, with an optional note below. */
function StackedField({
  children,
  description,
  htmlFor,
  label,
}: {
  children: ReactNode;
  description?: string;
  htmlFor: string;
  label: string;
}) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <Label
        className="text-xs font-normal whitespace-nowrap text-muted-foreground"
        htmlFor={htmlFor}
      >
        {label}
      </Label>
      {children}
      {description ? (
        <p className="truncate text-label leading-snug text-muted-foreground">
          {description}
        </p>
      ) : null}
    </div>
  );
}

export function RenameResourceDialog({
  actions,
  onClose,
  target,
}: {
  actions: ResourceActions;
  onClose: () => void;
  target: ResourceTarget;
}) {
  const [value, setValue] = useState(target.label);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const { captureOrigin, canApplyLiveUi, isMounted } = useConnectionActionOrigin();
  const save = async () => {
    const origin = captureOrigin();
    setPending(true);
    setError(undefined);
    try {
      if (target.kind === 'workspace') await actions.renameWorkspace(target.id, value.trim());
      else await actions.renameSession(target.id, value.trim());
      if (canApplyLiveUi(origin)) onClose();
    } catch (reason) {
      if (canApplyLiveUi(origin)) {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      if (isMounted()) setPending(false);
    }
  };
  const name = value.trim();
  const confirm = () => {
    if (name && !pending) void save();
  };
  return (
    <DialogFrame
      confirm={{
        label: pending ? t`Saving…` : t`Save name`,
        disabled: pending || !name,
        onConfirm: confirm,
      }}
      description={t`Its files and history stay as they are.`}
      icon={<EditIcon />}
      onOpenChange={(open) => !open && onClose()}
      open
      title={target.kind === 'session' ? t`Rename conversation` : t`Rename ${workspace}`}
    >
      {/* Label over a full-width field (spec .xf), so the current name reads in full. */}
      <div className="grid gap-1.5">
        <Label htmlFor="rename-resource" className="text-xs font-normal text-muted-foreground">
          {t`Name`}
        </Label>
        <Input
          className="h-[30px] text-menu md:text-menu"
          data-initial-focus=""
          id="rename-resource"
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter' || event.ctrlKey || event.metaKey) return;
            event.preventDefault();
            confirm();
          }}
          value={value}
        />
      </div>
      {error ? (
        <p className="mt-2 text-menu text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </DialogFrame>
  );
}

export function DeleteResourceDialog({
  actions,
  onClose,
  target,
}: {
  actions: ResourceActions;
  onClose: () => void;
  target: ResourceTarget;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [partialErase, setPartialErase] = useState(false);
  const { captureOrigin, canApplyLiveUi, isMounted } = useConnectionActionOrigin();
  const remove = async () => {
    const origin = captureOrigin();
    setPending(true);
    setError(undefined);
    try {
      if (target.kind === 'workspace') await actions.deleteWorkspace(target.id);
      else await actions.deleteSession(target.id);
      if (canApplyLiveUi(origin)) onClose();
    } catch (reason) {
      if (canApplyLiveUi(origin)) {
        if (isPartialSessionDeleteFailure(reason)) setPartialErase(true);
        setError(deleteFailure(reason));
      }
    } finally {
      if (isMounted()) setPending(false);
    }
  };
  const session = target.kind === 'session';
  return (
    <DialogFrame
      alert
      cancelLabel={partialErase ? t`Close` : session ? t`Keep conversation` : t`Keep ${workspace}`}
      confirm={{
        label: session
          ? pending
            ? t`Deleting…`
            : partialErase
              ? t`Retry delete`
              : t`Delete permanently`
          : pending
            ? t`Removing…`
            : partialErase
              ? t`Retry`
              : t`Remove ${workspace}`,
        tone: 'destructive',
        disabled: pending,
        onConfirm: () => void remove(),
      }}
      description={
        partialErase
          ? t`Deletion did not finish. Some messages or related data may already have been removed.`
          : session
            ? t`Removes it and its record from the service. This can’t be undone.`
            : t`Unregisters the ${workspace} and removes its conversations from the service. Files on disk are not deleted.`
      }
      icon={<DeleteIcon />}
      onOpenChange={(open) => !open && onClose()}
      open
      title={`${session ? 'Delete' : 'Remove'} ${target.label}?`}
    >
      {error ? (
        <p className="text-menu text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </DialogFrame>
  );
}
