import type { AgentEntry, Session, Workspace } from '@clio/core/v3';
import { behaviorRefusal, reportFailure } from '@/lib/behavior-refusal';
import { useShortcut } from '@/lib/shortcuts/hooks';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useLocation, useMatch, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { Sidebar, SidebarContent, SidebarRail, useSidebar } from '@/components/ui/sidebar';
import { useClioMenuConnections } from '@/hooks/use-clio-menu-connections';
import { connectionAvailabilityId } from '@/hooks/use-connection-availability';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { LeftBarDialogContext } from '@/hooks/use-left-bar-dialog';
import { useRailKeyboard } from '@/hooks/use-rail-keyboard';
import { useArchivedSessions } from '@/hooks/use-rail-sessions';
import type { ListState } from '@/lib/list-state';
import { useMenuAction } from '@/tauri/menu-actions';
import { ClioArchivedSessionsDialog } from './archived-sessions-dialog';
import { ClioAttentionCenter, ClioAttentionNotifier } from './attention-center';
import { LocalSetupStatus } from './local-setup-status';
import { NavigationFooter } from './navigation-footer';
import { NavigationHeader } from './navigation-header';
import { StableInput } from './primitives/stable-input';
import { holdPreviews } from './row-preview-hold';
import { ClioResourceDialogs, type ResourceActions, type ResourceTarget } from './resource-dialogs';
import { WorkspaceNavigation } from './workspace-navigation';
import { downloadSessionExport } from './session-export-download';
import { newConversationRoute, returnRouteFromState } from '@/lib/workspace-route-memory';
import { connectionScope } from '@/lib/connection-scope';
import type { SessionAttention } from '@/lib/session-attention';
import { tourAnchor } from '@/lib/school/anchors';
import { NEW_WORKSPACE_EVENT } from '@/lib/clio-menu-request';
import { t, ph } from '@lingui/core/macro';

export interface ClioNavigationProps {
  endpoint: string;
  workspaces: readonly Workspace[];
  sessions: readonly Session[];
  activeWorkspaceId: string;
  activeSessionId: string;
  actions: ResourceActions;
  /** Installed agents, to name the agent each conversation runs. */
  agents: readonly AgentEntry[];
  onOpenWorkspaceFiles?: () => void;
  attentions: Readonly<Record<string, SessionAttention>>;
  /** The workspace list's loading or failure, while it lists none. */
  workspacesState?: ListState;
  /** The conversation an unsent draft already became (it owns source work); the draft row stands for it. */
  draftSessionId?: string;
}

const NO_ITEMS: readonly never[] = [];

/**
 * The left bar. Its pages re-render on every keystroke in the draft and every
 * streamed update; the bar renders only when what it lists changes. Callbacks
 * and the list state's retry are read at call time, so inline ones from the
 * page don't count as a change.
 */
export function ClioNavigation(props: ClioNavigationProps) {
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const openWorkspaceFiles = useCallback(() => latest.current.onOpenWorkspaceFiles?.(), []);
  const retryWorkspaces = useCallback(() => latest.current.workspacesState?.retry(), []);
  const listed = props.workspacesState !== undefined;
  const loading = props.workspacesState?.loading ?? false;
  const error = props.workspacesState?.error;
  const workspacesState = useMemo(
    () => (listed ? { loading, error, retry: retryWorkspaces } : undefined),
    [listed, loading, error, retryWorkspaces],
  );
  return (
    <ClioNavigationView
      {...props}
      agents={props.agents.length ? props.agents : NO_ITEMS}
      onOpenWorkspaceFiles={props.onOpenWorkspaceFiles ? openWorkspaceFiles : undefined}
      sessions={props.sessions.length ? props.sessions : NO_ITEMS}
      workspaces={props.workspaces.length ? props.workspaces : NO_ITEMS}
      workspacesState={workspacesState}
    />
  );
}

const ClioNavigationView = memo(function ClioNavigationView({
  endpoint,
  workspaces,
  sessions,
  activeWorkspaceId,
  activeSessionId,
  actions,
  agents,
  onOpenWorkspaceFiles,
  attentions,
  workspacesState,
  draftSessionId,
}: ClioNavigationProps) {
  const location = useLocation();
  const { settings, connectionAvailabilities } = useClioMenuConnections(endpoint);
  const [createWorkspaceOpen, setCreateWorkspaceOpen] = useState(false);
  const [renameTarget, setRenameTarget] = useState<ResourceTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ResourceTarget | null>(null);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const archived = useArchivedSessions(sessions, archivedOpen);
  // On a phone the left bar is a sheet; a dialog opened from it closes the sheet first.
  const { isMobile, setOpenMobile } = useSidebar();
  const closeSheet = useCallback(() => {
    if (isMobile) setOpenMobile(false);
  }, [isMobile, setOpenMobile]);
  // The shell stays mounted across conversations, so leaving a route through the sheet closes it.
  const sheetRoute = useRef(location.pathname);
  useEffect(() => {
    if (sheetRoute.current === location.pathname) return;
    sheetRoute.current = location.pathname;
    closeSheet();
  }, [closeSheet, location.pathname]);
  const withSheetClosed =
    <T,>(open: (value: T) => void) =>
    (value: T) => {
      closeSheet();
      open(value);
    };
  const [rowDialog, setRowDialog] = useState<ReactNode>(null);
  const presentRowDialog = useCallback(
    (dialog: ReactNode) => {
      if (dialog) closeSheet();
      setRowDialog(dialog);
    },
    [closeSheet],
  );
  const importInputRef = useRef<HTMLInputElement>(null);
  const navRef = useRef<HTMLElement>(null);
  useRailKeyboard(navRef);
  // The workspace chosen by "Import conversation here"; the service files the
  // import there when the blob names an existing workspace.
  const importWorkspaceRef = useRef<string | undefined>(undefined);

  const navigate = useNavigate();
  const draftMatch = useMatch('/workspaces/:workspaceId/new');
  // A new conversation is a draft in place; it becomes a row once it is sent.
  const openNewSession = (workspaceId = activeWorkspaceId) => {
    void navigate(newConversationRoute(workspaceId || 'ws_default'));
  };
  // Open folder › In a tab: the Files tab here, or a new conversation in that workspace with it open.
  const openWorkspaceFilesTab = (workspaceId: string) => {
    if (workspaceId === activeWorkspaceId && onOpenWorkspaceFiles) {
      closeSheet();
      onOpenWorkspaceFiles();
      return;
    }
    void navigate(newConversationRoute(workspaceId), {
      state: {
        globalSearchResource: {
          scope: connectionScope(settings),
          request: { kind: 'resources', section: 'files' },
        },
      },
    });
  };
  // A workspace's settings are its Settings › Folders page (spec), over the page behind.
  const openWorkspaceSettings = (workspaceId: string) => {
    closeSheet();
    void navigate('/settings/folders', {
      state: {
        endpoint: settings.endpoint,
        scope,
        from: location.pathname.startsWith('/workspaces/')
          ? location.pathname
          : returnRouteFromState(location.state, settings.endpoint, scope),
        workspaceId,
      },
    });
  };
  const { scope, captureOrigin, canApplyLiveUi } = useConnectionActionOrigin();
  const connectionScopeRef = useRef(scope);
  useEffect(() => {
    if (connectionScopeRef.current === scope) return;
    connectionScopeRef.current = scope;
    setRowDialog(null);
    setRenameTarget(null);
    setDeleteTarget(null);
    setCreateWorkspaceOpen(false);
    setArchivedOpen(false);
  }, [scope]);
  const downloadSession = async (
    sessionId: string,
    title: string,
    mode: import('@clio/core/v3').SessionExportMode,
    options?: import('@clio/core/v3').SessionExportOptions,
  ) => {
    const origin = captureOrigin();
    return downloadSessionExport(
      actions,
      origin.endpoint,
      sessionId,
      title,
      mode,
      options,
      () => canApplyLiveUi(origin),
    );
  };
  const runNavigationAction = (action: () => Promise<void>, success: string) => {
    const origin = captureOrigin();
    void action()
      .then(() => {
        if (canApplyLiveUi(origin)) toast.success(success);
      })
      .catch((reason: unknown) => {
        if (!canApplyLiveUi(origin)) return;
        if (behaviorRefusal(reason)) {
          reportFailure('', reason);
          return;
        }
        console.error('Navigation action failed', reason);
        toast.error(reason instanceof Error ? reason.message : String(reason), {
          duration: Infinity,
          closeButton: true,
        });
      });
  };
  // 'import-session' and 'export-session' used to also be reachable via the
  // native File menu (removed — see menu_spec.rs's application-menu trim);
  // the direct paths below (the header's import button, per-session export)
  // already cover them, so no useMenuAction registration is needed for
  // either.
  const importSession = (workspaceId?: string) => {
    importWorkspaceRef.current = workspaceId;
    importInputRef.current?.click();
  };
  useMenuAction('new-session', () => openNewSession());
  useShortcut('new-conversation-browser', () => openNewSession(), { allowInTextField: true });
  useShortcut('import-conversation', () => importSession(), {
    allowInTextField: true,
  });
  useShortcut('previous-conversation', () => stepConversation(-1), { allowInTextField: true });
  useShortcut('next-conversation', () => stepConversation(1), { allowInTextField: true });
  useEffect(() => {
    const open = () => openNewSession();
    window.addEventListener('clio:new-session', open);
    return () => window.removeEventListener('clio:new-session', open);
  });
  useEffect(() => {
    const open = () => withSheetClosed(setCreateWorkspaceOpen)(true);
    window.addEventListener(NEW_WORKSPACE_EVENT, open);
    return () => window.removeEventListener(NEW_WORKSPACE_EVENT, open);
  });
  useMenuAction('new-workspace', () => window.dispatchEvent(new Event(NEW_WORKSPACE_EVENT)));

  return (
    <>
      <ClioAttentionNotifier
        activeSessionId={activeSessionId}
        attentions={attentions}
        sessions={sessions}
      />
      <LeftBarDialogContext.Provider value={presentRowDialog}>
        <Sidebar collapsible="icon" contained>
          <nav
            aria-label={t`Workspace navigation`}
            data-keyboard-region=""
            // Wheeling moves rows under a still pointer; their previews wait for it to move.
            onWheel={(event) => holdPreviews(event.clientX, event.clientY)}
            ref={navRef}
            {...tourAnchor('workspace-navigation')}
            className="flex h-full min-w-0 flex-1 flex-col"
          >
            <NavigationHeader
              activeSessionId={activeSessionId}
              activeWorkspaceId={activeWorkspaceId}
              attentionControl={
                <li className="shrink-0">
                  <ClioAttentionCenter
                    activeSessionId={activeSessionId}
                    attentions={attentions}
                    sessions={sessions}
                    workspaces={workspaces}
                  />
                </li>
              }
              onImportSession={() => importSession()}
              onNewSession={() => openNewSession()}
            />
            <SidebarContent className="gap-0">
              <WorkspaceNavigation
                actions={actions}
                attentions={attentions}
                activeSessionId={activeSessionId}
                activeWorkspaceId={activeWorkspaceId}
                agents={agents}
                draftWorkspaceId={draftMatch?.params.workspaceId}
                draftSessionId={draftMatch ? draftSessionId : undefined}
                onAction={runNavigationAction}
                onCreateSession={openNewSession}
                onDelete={withSheetClosed(setDeleteTarget)}
                onDownloadSession={downloadSession}
                onEditWorkspace={openWorkspaceSettings}
                onImportSession={importSession}
                onNewWorkspace={() => withSheetClosed(setCreateWorkspaceOpen)(true)}
                onOpenWorkspaceFiles={openWorkspaceFilesTab}
                onRename={withSheetClosed(setRenameTarget)}
                sessions={sessions}
                workspaces={workspaces}
                workspacesState={workspacesState}
              />
            </SidebarContent>
            <LocalSetupStatus />
            <NavigationFooter
              availability={
                connectionAvailabilities[
                  connectionAvailabilityId(settings.endpoint === endpoint ? settings : endpoint)
                ]
              }
              endpoint={endpoint}
              from={location.pathname}
              onOpenArchived={() => withSheetClosed(setArchivedOpen)(true)}
              scope={scope}
            />
          </nav>
          <SidebarRail />
        </Sidebar>
      </LeftBarDialogContext.Provider>
      {rowDialog}
      <StableInput
        accept="application/json,.json"
        aria-label={t`Import session file`}
        tabIndex={-1}
        className="sr-only"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          const workspaceId = importWorkspaceRef.current;
          event.currentTarget.value = '';
          importWorkspaceRef.current = undefined;
          if (!file) return;
          const origin = captureOrigin();
          void file
            .text()
            .then((text) => JSON.parse(text) as unknown)
            .then((value) => {
              if (!isConversationExport(value)) throw new NotAnExportError();
              if (!canApplyLiveUi(origin)) return false;
              return actions.importSession(importBlobInto(value, workspaceId)).then(() => true);
            })
            .then((imported) => {
              if (imported && canApplyLiveUi(origin)) toast.success(t`Session imported`);
            })
            .catch((error: unknown) => {
              if (!canApplyLiveUi(origin)) return;
              // A file that isn't an export is the person's choice, not a parser fault.
              toast.error(t`Couldn't import ${ph({ name: file.name })}`, {
                description:
                  error instanceof SyntaxError || error instanceof NotAnExportError
                    ? t`This file isn't a conversation export. Choose a .json file exported from a conversation.`
                    : error instanceof Error && error.message
                      ? error.message
                      : t`The session could not be imported.`,
              });
            });
        }}
        ref={importInputRef}
        type="file"
      />
      <ClioResourceDialogs
        actions={actions}
        createWorkspaceOpen={createWorkspaceOpen}
        deleteTarget={deleteTarget}
        onCreateWorkspaceOpenChange={setCreateWorkspaceOpen}
        onDeleteTargetChange={setDeleteTarget}
        onRenameTargetChange={setRenameTarget}
        renameTarget={renameTarget}
        workspaces={workspaces}
      />
      <ClioArchivedSessionsDialog
        onDelete={actions.deleteSession}
        onOpenChange={setArchivedOpen}
        onRestore={actions.restoreSession}
        open={archivedOpen}
        sessions={archived.sessions}
        state={archived.state}
        workspaces={workspaces}
      />
    </>
  );
});

/** Opens the conversation above or below the current one, in the left bar's visible order. */
function stepConversation(step: -1 | 1) {
  const links = [
    ...document.querySelectorAll<HTMLAnchorElement>('[data-session-row] a[data-active]'),
  ];
  const current = links.findIndex((link) => link.dataset.active === 'true');
  const target = current < 0 ? links[step < 0 ? links.length - 1 : 0] : links[current + step];
  target?.click();
}

/** Valid JSON that is not a conversation export, such as a package.json. */
class NotAnExportError extends Error {}

/** A conversation export carries its session and its messages; other JSON does not. */
function isConversationExport(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const blob = value as Record<string, unknown>;
  return (
    typeof blob.session === 'object' &&
    blob.session !== null &&
    !Array.isArray(blob.session) &&
    Array.isArray(blob.messages)
  );
}

/** Points an export blob at the chosen workspace, keeping its other fields. */
function importBlobInto(value: unknown, workspaceId: string | undefined): unknown {
  if (!workspaceId || typeof value !== 'object' || value === null || Array.isArray(value)) {
    return value;
  }
  const blob = value as Record<string, unknown>;
  const workspace =
    typeof blob.workspace === 'object' && blob.workspace !== null ? blob.workspace : {};
  return { ...blob, workspace: { ...workspace, id: workspaceId } };
}
