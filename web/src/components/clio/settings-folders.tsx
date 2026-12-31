import { DEFAULT_WORKSPACE_ID, workspaceName } from '@/lib/workspace-labels';
import type { Workspace, WorkspaceSourceFolder } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CopyIcon, FolderIcon, LockIcon } from 'lucide-react';
import { useContext, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { Input } from '@clio/view-kit/react/input';
import { useRepository } from '@/hooks/use-repository';
import { announce } from '@/lib/announce';
import { InfoIcon, RemoveIcon } from '@clio/view-kit/react/icon-vocabulary';
import { queryKeys } from '@/lib/query-keys';
import { QUERY_STALE_TIME_MS } from '@/lib/runtime-limits';
import { ROW_STATE_WRAP, SETTINGS_COLUMN } from '@/lib/settings-fold';
import { SettingsScopeContext } from '@/lib/settings-scope-context';
import { workspaceScopeLine } from '@/lib/settings-workspace-name';
import { useConnectionSettings } from '@/providers/connection-provider';
import { SettingsSelectField } from '@clio/view-kit/react/select-field';
import { PathText } from './path-text';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { ItemList, ItemRow } from './primitives/item-row';
import { SaveBar } from './primitives/save-bar';
import { StateView } from '@clio/view-kit/react/state-view';
import { useFolderGrants } from './sandbox-boundary-grants';
import { rowArrowKeyDown } from '@/lib/row-arrow-keys';
import { ColourSwatches, IconSelect } from './settings-folders-appearance';
import { AllowFolderDialog, ChangePrimaryDialog } from './settings-folders-dialogs';
import { useWorkspaceAppearance, workspaceFolders } from './settings-folders-model';
import { SettingsGroupLabel, SettingsRow } from './settings-row';
import { SettingsSectionHeading } from './settings-section-heading';
import { t, ph } from '@lingui/core/macro';

const ACTIONS_WIDTH = 60;
const SLOT_WIDTH = 84;

const errorText = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason));

/**
 * Folders (Workspace group): the current workspace's name, colour and icon, its
 * primary folder, and the other folders its commands may write.
 */
export function FoldersSettings({ initialWorkspaceId }: { initialWorkspaceId?: string }) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const [pickedId, setPickedId] = useState<string>();
  // The list the workspace's folder bar reads, so a grant made anywhere refreshes both.
  const workspaces = useQuery({
    queryKey: queryKeys.key('workspaces', settings.endpoint),
    queryFn: ({ signal }) => repository.workspaces(signal),
    staleTime: QUERY_STALE_TIME_MS,
  });
  const list = workspaces.data ?? [];
  const workspaceId = pickedId ?? (initialWorkspaceId || list[0]?.id);
  const workspace = list.find((item) => item.id === workspaceId);
  const picker = !initialWorkspaceId && list.length > 1;
  const pageScope = useContext(SettingsScopeContext);
  // Opened on its own, the page picks its workspace, and the scope line names that one.
  const scope =
    pageScope && workspace
      ? {
          ...pageScope,
          line: workspaceScopeLine(workspaceName(workspace)),
          place: workspaceName(workspace),
        }
      : pageScope;

  let body: ReactNode;
  if (workspaces.isPending) {
    body = <StateView kind="loading" size="row" title={t`Loading folders…`} />;
  } else if (workspaces.isError) {
    body = (
      <StateView
        action={{ label: t`Retry`, onClick: () => void workspaces.refetch() }}
        className={ROW_STATE_WRAP}
        kind="error"
        size="row"
        title={
          workspaces.isFetching
            ? t`Trying again…`
            : t`This workspace’s folders could not be loaded.`
        }
      />
    );
  } else if (!workspace) {
    body = (
      <StateView
        kind="unavailable"
        size="row"
        title={list.length ? t`This workspace is no longer available.` : t`No workspaces yet.`}
      />
    );
  } else {
    body = <WorkspaceFolders key={workspace.id} workspace={workspace} />;
  }

  return (
    <SettingsScopeContext.Provider value={scope}>
      <div className="min-w-0" data-slot="folders-settings">
        <SettingsSectionHeading
          info={t`Where this workspace’s conversations start and which other folders their commands may change. Colour and icon are kept on this device.`}
          title={t`Folders`}
        />
        {picker ? (
          <SettingsRow htmlFor="folders-workspace" title={t`Workspace`}>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <SettingsSelectField
                  icon={<FolderIcon />}
                  id="folders-workspace"
                  placeholder={t`Choose a workspace`}
                  data-hint={workspace?.path}
                  value={workspace ? workspaceName(workspace) : undefined}
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="max-w-80">
                <DropdownMenuRadioGroup onValueChange={setPickedId} value={workspaceId}>
                  {list.map((item) => (
                    <DropdownMenuRadioItem key={item.id} data-hint={item.path} value={item.id}>
                      <span className="truncate">{workspaceName(item)}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </SettingsRow>
        ) : null}
        {body}
      </div>
    </SettingsScopeContext.Provider>
  );
}

interface Draft {
  name?: string;
  colour?: string;
  icon?: string;
}

function FolderTitle({ folder }: { folder: WorkspaceSourceFolder }) {
  return (
    // Wraps after its separators rather than ending in an ellipsis, so the leaf folder shows.
    <span
      className="block font-mono text-menu font-normal whitespace-normal"
      data-hint={folder.path}
    >
      <PathText path={folder.path} />
    </span>
  );
}

function WorkspaceFolders({ workspace }: { workspace: Workspace }) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const { appearance, save: saveAppearance } = useWorkspaceAppearance(
    settings.endpoint,
    workspace.id,
  );
  const { primary, additional } = workspaceFolders(workspace);
  const granted = useFolderGrants(
    workspace.id,
    additional.map((folder) => folder.path),
  );
  const [draft, setDraft] = useState<Draft>({});
  const [allowOpen, setAllowOpen] = useState(false);
  const [changeOpen, setChangeOpen] = useState(false);
  // Each opening mounts a fresh dialog, so its field starts from the current folders.
  const [opening, setOpening] = useState(0);
  const openAllow = () => {
    setOpening((count) => count + 1);
    setAllowOpen(true);
  };
  const openChange = () => {
    setOpening((count) => count + 1);
    setChangeOpen(true);
  };
  const [removing, setRemoving] = useState<string[]>([]);

  // The default workspace is the fixed Conversations section: shown, never renamed.
  const fixedName = workspace.id === DEFAULT_WORKSPACE_ID ? workspaceName(workspace) : undefined;
  const name = draft.name ?? workspace.display_name;
  const colour = draft.colour ?? appearance.colour;
  const icon = draft.icon ?? appearance.icon;
  const nameDirty = draft.name !== undefined && draft.name.trim() !== workspace.display_name;
  const colourDirty = draft.colour !== undefined && draft.colour !== appearance.colour;
  const iconDirty = draft.icon !== undefined && draft.icon !== appearance.icon;
  const count = [nameDirty, colourDirty, iconDirty].filter(Boolean).length;

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.key('workspaces', settings.endpoint) }),
      queryClient.invalidateQueries({
        predicate: ({ queryKey }) =>
          typeof queryKey[0] === 'string' &&
          queryKey[0].startsWith('workspace-') &&
          queryKey.includes(settings.endpoint) &&
          queryKey.includes(workspace.id),
      }),
    ]);

  const save = useMutation({
    mutationFn: async () => {
      if (colourDirty || iconDirty) {
        saveAppearance({ colour, icon });
        setDraft((current) => ({ name: current.name }));
      }
      if (nameDirty) {
        await repository.updateWorkspace(workspace.id, { name: name.trim() });
        await refresh();
      }
    },
    onSuccess: () => {
      setDraft({});
      announce(t`Workspace saved`);
    },
  });

  const allow = async (path: string) => {
    await repository.grantWorkspaceFolder(workspace.id, path);
    await refresh();
  };
  const changePrimary = async (path: string) => {
    await repository.updateWorkspace(workspace.id, {
      name: workspace.display_name,
      root_path: path,
    });
    await refresh();
  };
  const remove = async (folder: WorkspaceSourceFolder) => {
    setRemoving((current) => [...current, folder.path]);
    try {
      await repository.revokeWorkspaceFolder(workspace.id, folder.path);
      await refresh();
      toast.success(t`Removed ${ph({ name: folder.name })}`, {
        description: t`Its files are untouched.`,
        action: {
          label: t`Undo`,
          onClick: () =>
            void allow(folder.path).catch((reason: unknown) =>
              toast.error(t`Could not allow ${ph({ name: folder.name })} again`, {
                description: errorText(reason),
              }),
            ),
        },
      });
    } catch (reason) {
      toast.error(t`Could not remove ${ph({ name: folder.name })}`, {
        description: errorText(reason),
      });
    } finally {
      setRemoving((current) => current.filter((path) => path !== folder.path));
    }
  };
  const copyAction = (folder: WorkspaceSourceFolder) => (
    <IconButton
      icon={<CopyIcon />}
      label={t`Copy path of ${ph({ name: folder.name })}`}
      onClick={() =>
        void navigator.clipboard
          ?.writeText(folder.path)
          .then(() => toast.success(t`Folder path copied`, { description: folder.path }))
      }
    />
  );

  return (
    <div className="min-w-0">
      {fixedName ? (
        <SettingsRow
          info={t`Conversations started outside a project folder. This workspace can’t be renamed.`}
          title={t`Name`}
        >
          <span className="min-w-0 truncate text-menu text-muted-foreground">{fixedName}</span>
        </SettingsRow>
      ) : (
        <SettingsRow dirty={nameDirty} htmlFor="folders-name" title={t`Name`}>
          <Input
            aria-invalid={nameDirty && !name.trim() ? true : undefined}
            className="h-[1.875rem] w-full text-menu md:text-menu"
            disabled={save.isPending}
            id="folders-name"
            onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value }))}
            data-hint={name}
            value={name}
          />
        </SettingsRow>
      )}
      <SettingsRow dirty={colourDirty} title={t`Colour`}>
        <ColourSwatches
          disabled={save.isPending}
          onChange={(next) => setDraft((current) => ({ ...current, colour: next }))}
          value={colour}
        />
      </SettingsRow>
      <SettingsRow dirty={iconDirty} htmlFor="folders-icon" title={t`Icon`}>
        <IconSelect
          disabled={save.isPending}
          id="folders-icon"
          onChange={(next) => setDraft((current) => ({ ...current, icon: next }))}
          value={icon}
        />
      </SettingsRow>

      {/* Item lists share the setting rows' column (spec `.xrw`), so right edges meet. */}
      <div
        className={SETTINGS_COLUMN}
        data-slot="folders-lists"
        data-row-keys=""
        onKeyDown={rowArrowKeyDown}
      >
        <SettingsGroupLabel info={t`Conversations start here. Changing it never moves files.`}>
          {t`Primary folder`}
        </SettingsGroupLabel>
        <ItemList label={t`Primary folder`}>
          <ItemRow
            actions={copyAction(primary)}
            actionsWidth={ACTIONS_WIDTH}
            icon={<FolderIcon />}
            meta={t`Workspace folder`}
            slot={
              <Button onClick={openChange} size="sm" variant="outline">
                {t`Change`}
              </Button>
            }
            slotWidth={SLOT_WIDTH}
            title={<FolderTitle folder={primary} />}
            wrapMeta
          />
        </ItemList>

        <SettingsGroupLabel
          addLabel={t`Add folder`}
          info={t`Commands may create, change and delete files in these folders too. Removing one revokes access and deletes nothing.`}
          onAdd={openAllow}
        >
          {t`Additional folders`}
        </SettingsGroupLabel>
        <ItemList label={t`Additional folders`}>
          {additional.length ? (
            additional.map((folder) => {
              const fromSandbox = granted[folder.path] === 'granted';
              const busy = removing.includes(folder.path);
              const words = busy
                ? t`Removing…`
                : fromSandbox
                  ? t`Allowed by you from a sandbox block`
                  : t`Read and write`;
              return (
                <ItemRow
                  actions={
                    <>
                      {copyAction(folder)}
                      <IconButton
                        disabled={busy}
                        icon={<RemoveIcon />}
                        label={t`Remove ${ph({ name: folder.name })}`}
                        onClick={() => void remove(folder)}
                      />
                    </>
                  }
                  actionsWidth={ACTIONS_WIDTH}
                  data-source={fromSandbox ? 'sandbox' : undefined}
                  icon={fromSandbox ? <LockIcon /> : <FolderIcon />}
                  key={folder.path}
                  meta={words}
                  title={<FolderTitle folder={folder} />}
                  wrapMeta
                />
              );
            })
          ) : (
            <StateView
              className={ROW_STATE_WRAP}
              kind="empty"
              size="row"
              title={t`No additional folders. Commands write only in the primary folder.`}
            />
          )}
        </ItemList>
        <p
          className="flex min-h-[1.875rem] min-w-0 items-center gap-2 py-1 text-xs text-muted-foreground"
          data-slot="folders-note"
        >
          <InfoIcon aria-hidden="true" className="size-[0.8125rem] shrink-0" />
          <span className="min-w-0 break-words [word-break:auto-phrase] [line-break:strict]">
            {t`Running tools pick up folder changes when they finish.`}
          </span>
        </p>
      </div>

      <SaveBar
        count={count}
        error={save.error ? errorText(save.error) : undefined}
        invalid={nameDirty && !name.trim()}
        onDiscard={() => {
          save.reset();
          setDraft({});
        }}
        onSave={() => save.mutate()}
        saving={save.isPending}
      />
      <AllowFolderDialog
        key={`allow-${opening}`}
        additional={additional}
        onAllow={allow}
        onOpenChange={setAllowOpen}
        open={allowOpen}
        primary={primary.path}
      />
      <ChangePrimaryDialog
        key={`change-${opening}`}
        current={primary.path}
        onChange={changePrimary}
        onOpenChange={setChangeOpen}
        open={changeOpen}
      />
    </div>
  );
}
