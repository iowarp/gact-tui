import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useLingui } from '@lingui/react/macro';
import type { Session, Workspace } from '@clio/core/v3';
import {
  AlertCircleIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  FolderGit2Icon,
  GitBranchIcon,
  Loader2Icon,
} from 'lucide-react';
import {
  AddIcon,
  ConfigureIcon,
  DeleteIcon,
  EditIcon,
  MoreIcon,
} from '@clio/view-kit/react/icon-vocabulary';

import { Button } from '@clio/view-kit/react/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@clio/view-kit/react/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { Input } from '@clio/view-kit/react/input';
import { Sidebar, SidebarContent, SidebarRail, useSidebar } from '@/components/ui/sidebar';
import { ClioArchivedSessionsDialog } from '@/components/clio/archived-sessions-dialog';
import { ExternalAgentSettings } from '@/components/clio/external-agent-settings';
import { LocalSetupStatus } from '@/components/clio/local-setup-status';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { NavigationFooter } from '@/components/clio/navigation-footer';
import { NavigationHeader } from '@/components/clio/navigation-header';
import { useClioMenuConnections } from '@/hooks/use-clio-menu-connections';
import { connectionAvailabilityId } from '@/hooks/use-connection-availability';
import { useArchivedSessions } from '@/hooks/use-rail-sessions';
import { connectionScope } from '@/lib/connection-scope';
import {
  sessionExternalAgentMeta,
  externalAgentKey,
  type ExternalAgentEntry,
  type ExternalAgentSessionSummary,
} from '@/lib/external-agents';
import { formatCompactRelativeTime } from '@/lib/relative-time';
import { cn } from '@clio/view-kit/react/cn';
import { groupCodeSessions } from './code-api';

export interface CodeSidebarProps {
  endpoint: string;
  agent: ExternalAgentEntry | undefined;
  sessions: ExternalAgentSessionSummary[];
  allSessions: readonly Session[];
  workspaces: readonly Workspace[];
  sessionLookup?: Map<string, Session>;
  activeSessionId?: string;
  activeWorkspaceId?: string;
  isLoadingSessions?: boolean;
  hasMoreSessions?: boolean;
  isFetchingMoreSessions?: boolean;
  onLoadMoreSessions?: () => void;
  onSelectSession: (sessionId: string) => void;
  onNewThread: (target?: { workspaceId?: string; repoPath?: string }) => void;
  onRenameSession?: (sessionId: string, title: string) => Promise<void> | void;
  onDeleteSession?: (sessionId: string) => Promise<void> | void;
  onRestoreArchivedSession?: (sessionId: string) => Promise<void>;
}

type SessionStatusKey = 'running' | 'needs_input' | 'failed';

function sessionStatusTone(
  state: string | undefined,
): { key: SessionStatusKey; className: string } | null {
  switch (state) {
    case 'running':
      return {
        key: 'running',
        className:
          'border-status-running-foreground/25 bg-status-running text-status-running-foreground',
      };
    case 'waiting_approval':
    case 'waiting_input':
      return {
        key: 'needs_input',
        className: 'border-warning/30 bg-warning/10 text-warning-foreground',
      };
    case 'failed':
    case 'error':
      return {
        key: 'failed',
        className: 'border-destructive/30 bg-destructive/10 text-destructive',
      };
    default:
      return null;
  }
}

export function CodeSidebar({
  endpoint,
  agent,
  sessions,
  allSessions,
  workspaces,
  sessionLookup,
  activeSessionId,
  activeWorkspaceId,
  isLoadingSessions,
  hasMoreSessions,
  isFetchingMoreSessions,
  onLoadMoreSessions,
  onSelectSession,
  onNewThread,
  onRenameSession,
  onDeleteSession,
  onRestoreArchivedSession,
}: CodeSidebarProps) {
  const { t } = useLingui();
  const location = useLocation();
  const { settings, connectionAvailabilities } = useClioMenuConnections(endpoint);
  const scope = connectionScope(settings);
  const { isMobile, setOpenMobile } = useSidebar();
  const closeSheet = useCallback(() => {
    if (isMobile) setOpenMobile(false);
  }, [isMobile, setOpenMobile]);
  const sheetRoute = useRef(location.pathname);
  useEffect(() => {
    if (sheetRoute.current === location.pathname) return;
    sheetRoute.current = location.pathname;
    closeSheet();
  }, [closeSheet, location.pathname]);

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const archived = useArchivedSessions(allSessions, archivedOpen);
  const [renameTarget, setRenameTarget] = useState<{ id: string; title: string } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; title: string } | null>(null);
  const [mutating, setMutating] = useState(false);

  const groups = useMemo(
    () => groupCodeSessions(sessions, workspaces, sessionLookup),
    [sessions, workspaces, sessionLookup],
  );

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleRenameSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!renameTarget || !renameValue.trim() || !onRenameSession) return;
    setMutating(true);
    try {
      await onRenameSession(renameTarget.id, renameValue.trim());
      setRenameTarget(null);
    } finally {
      setMutating(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget || !onDeleteSession) return;
    setMutating(true);
    try {
      await onDeleteSession(deleteTarget.id);
      setDeleteTarget(null);
    } finally {
      setMutating(false);
    }
  };

  const canCreate = Boolean(agent?.availability.available);

  return (
    <>
      <Sidebar collapsible="icon" contained>
        <nav
          aria-label={t`Code workspace navigation`}
          data-keyboard-region=""
          data-slot="code-sidebar"
          className="flex h-full min-w-0 flex-1 flex-col"
        >
          <NavigationHeader
            surface="code"
            activeSessionId={activeSessionId}
            activeWorkspaceId={activeWorkspaceId}
          />

          {/* Quick actions bar: New code thread + Coder settings */}
          <div className="flex items-center gap-1.5 border-b border-sidebar-border/80 px-2.5 py-2 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:items-center group-data-[collapsible=icon]:border-b-0 group-data-[collapsible=icon]:px-1.5">
            <NamedTooltip
              label={
                canCreate
                  ? t`Start a new isolated code thread`
                  : agent?.availability.message || t`Code plugin is unavailable`
              }
            >
              <span className="min-w-0 flex-1 group-data-[collapsible=icon]:flex-none group-data-[collapsible=icon]:w-8">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!canCreate}
                  onClick={() => {
                    closeSheet();
                    onNewThread();
                  }}
                  className="h-8 w-full cursor-pointer justify-start gap-2 text-xs font-medium group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
                >
                  <AddIcon className="size-3.5 shrink-0" />
                  <span className="truncate group-data-[collapsible=icon]:hidden">
                    {t`New code thread`}
                  </span>
                </Button>
              </span>
            </NamedTooltip>

            <NamedTooltip label={t`Coder settings`}>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => {
                  closeSheet();
                  setSettingsOpen(true);
                }}
                aria-label={t`Coder settings`}
                className="size-8 shrink-0 cursor-pointer text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              >
                <ConfigureIcon className="size-3.5" />
              </Button>
            </NamedTooltip>
          </div>

          {/* Plugin availability notice */}
          {agent && !agent.availability.available ? (
            <div
              role="status"
              className="mx-2.5 mt-2.5 flex items-start gap-2 rounded-md border border-warning/30 bg-warning/10 px-2.5 py-2 text-[11px] text-warning-foreground group-data-[collapsible=icon]:hidden"
            >
              <AlertCircleIcon className="mt-0.5 size-3.5 shrink-0 text-warning" />
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium">{t`Coding plugin unavailable`}</p>
                {agent.availability.message ? (
                  <p className="break-words opacity-90">{agent.availability.message}</p>
                ) : null}
                {agent.availability.fix ? (
                  <p className="break-words text-muted-foreground">{agent.availability.fix}</p>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Grouped folder/repository Code threads (keep SidebarContent flex-1 in icon mode so NavigationFooter stays pinned to the bottom) */}
          <SidebarContent className="gap-0 px-2 py-2 group-data-[collapsible=icon]:p-0">
            <div className="group-data-[collapsible=icon]:hidden">
              {isLoadingSessions && sessions.length === 0 ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                <Loader2Icon className="size-3.5 animate-spin" />
                {t`Loading code threads...`}
              </div>
            ) : groups.length === 0 ? (
              <div className="space-y-2 px-2 py-6 text-center">
                <p className="text-xs font-medium text-sidebar-foreground">
                  {t`No code threads yet`}
                </p>
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  {t`Create a code thread to work in an isolated Git worktree alongside files and diffs.`}
                </p>
                {hasMoreSessions && onLoadMoreSessions ? (
                  <div className="pt-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={onLoadMoreSessions}
                      disabled={isFetchingMoreSessions}
                      className="h-7 w-full cursor-pointer text-xs text-muted-foreground hover:text-sidebar-foreground"
                    >
                      {isFetchingMoreSessions ? (
                        <>
                          <Loader2Icon className="mr-1.5 size-3 animate-spin" />
                          {t`Loading more...`}
                        </>
                      ) : (
                        t`Load more threads`
                      )}
                    </Button>
                  </div>
                ) : null}
              </div>
            ) : (
              <div className="space-y-2.5">
                {groups.map((group) => {
                  const collapsed = Boolean(collapsedGroups[group.key]);
                  return (
                    <section key={group.key} aria-label={group.label}>
                      <div className="group flex items-center gap-1 rounded-md px-1 py-1 text-[11px] font-medium text-muted-foreground">
                        <button
                          type="button"
                          onClick={() => toggleGroup(group.key)}
                          aria-expanded={!collapsed}
                          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-xs text-left hover:text-sidebar-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {collapsed ? (
                            <ChevronRightIcon className="size-3 shrink-0" />
                          ) : (
                            <ChevronDownIcon className="size-3 shrink-0" />
                          )}
                          <FolderGit2Icon className="size-3.5 shrink-0 text-muted-foreground" />
                          <NamedTooltip label={group.repoPath || group.label}>
                            <span className="truncate text-sidebar-foreground/90">
                              {group.label}
                            </span>
                          </NamedTooltip>
                        </button>

                        {canCreate ? (
                          <NamedTooltip label={t`New code thread in ${group.label}`}>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              onClick={() => {
                                closeSheet();
                                onNewThread({
                                  workspaceId: group.workspaceId,
                                  repoPath: group.repoPath,
                                });
                              }}
                              aria-label={t`New code thread in ${group.label}`}
                              className="size-5 shrink-0 cursor-pointer opacity-70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground hover:opacity-100"
                            >
                              <AddIcon className="size-3" />
                            </Button>
                          </NamedTooltip>
                        ) : null}
                      </div>

                      {!collapsed ? (
                        <ul className="mt-0.5 space-y-0.5 pl-1">
                          {group.sessions.map((session) => {
                            const isActive = session.id === activeSessionId;
                            const meta = sessionExternalAgentMeta(session.metadata);
                            const branch = session.branch || meta?.branch;
                            const statusTone = sessionStatusTone(session.state);
                            const statusLabel = statusTone
                              ? statusTone.key === 'running'
                                ? t`Running`
                                : statusTone.key === 'needs_input'
                                  ? t`Needs input`
                                  : t`Failed`
                              : null;
                            const timestamp = session.updated_at || session.created_at;

                            return (
                              <li key={session.id} className="group/item relative flex items-center">
                                <button
                                  type="button"
                                  onClick={() => {
                                    closeSheet();
                                    onSelectSession(session.id);
                                  }}
                                  aria-current={isActive ? 'page' : undefined}
                                  className={cn(
                                    'flex min-w-0 flex-1 cursor-pointer flex-col gap-1 rounded-md px-2 py-1.5 pr-8 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                    isActive
                                      ? 'bg-sidebar-accent text-sidebar-accent-foreground'
                                      : 'text-sidebar-foreground/85 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground',
                                  )}
                                >
                                  <span className="truncate text-xs font-medium leading-snug">
                                    {session.title}
                                  </span>
                                  <span className="flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                                    {branch ? (
                                      <span className="inline-flex max-w-[125px] items-center gap-1 truncate font-mono">
                                        <GitBranchIcon className="size-2.5 shrink-0" />
                                        <span className="truncate">{branch}</span>
                                      </span>
                                    ) : null}
                                    {statusTone && statusLabel ? (
                                      <span
                                        className={cn(
                                          'inline-flex shrink-0 items-center rounded border px-1 py-0 text-[10px] font-medium leading-tight',
                                          statusTone.className,
                                        )}
                                      >
                                        {statusLabel}
                                      </span>
                                    ) : null}
                                    {timestamp ? (
                                      <span className="ml-auto shrink-0">
                                        {formatCompactRelativeTime(timestamp)}
                                      </span>
                                    ) : null}
                                  </span>
                                </button>

                                {onRenameSession || onDeleteSession ? (
                                  <DropdownMenu>
                                    <NamedTooltip label={t`Thread actions`}>
                                      <DropdownMenuTrigger asChild>
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="icon-sm"
                                          aria-label={t`Actions for ${session.title}`}
                                          className="absolute right-1 size-6 cursor-pointer opacity-0 transition-opacity group-hover/item:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
                                        >
                                          <MoreIcon className="size-3.5" />
                                        </Button>
                                      </DropdownMenuTrigger>
                                    </NamedTooltip>
                                    <DropdownMenuContent align="end" className="w-40">
                                      {onRenameSession ? (
                                        <DropdownMenuItem
                                          onSelect={() => {
                                            setRenameTarget({
                                              id: session.id,
                                              title: session.title,
                                            });
                                            setRenameValue(session.title);
                                          }}
                                          className="cursor-pointer gap-2 text-xs"
                                        >
                                          <EditIcon className="size-3.5" />
                                          {t`Rename`}
                                        </DropdownMenuItem>
                                      ) : null}
                                      {onDeleteSession ? (
                                        <DropdownMenuItem
                                          onSelect={() =>
                                            setDeleteTarget({
                                              id: session.id,
                                              title: session.title,
                                            })
                                          }
                                          className="cursor-pointer gap-2 text-xs text-destructive focus:text-destructive"
                                        >
                                          <DeleteIcon className="size-3.5" />
                                          {t`Delete`}
                                        </DropdownMenuItem>
                                      ) : null}
                                    </DropdownMenuContent>
                                  </DropdownMenu>
                                ) : null}
                              </li>
                            );
                          })}
                        </ul>
                      ) : null}
                    </section>
                  );
                })}

                {hasMoreSessions && onLoadMoreSessions ? (
                  <div className="pt-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={onLoadMoreSessions}
                      disabled={isFetchingMoreSessions}
                      className="h-7 w-full cursor-pointer text-xs text-muted-foreground hover:text-sidebar-foreground"
                    >
                      {isFetchingMoreSessions ? (
                        <>
                          <Loader2Icon className="mr-1.5 size-3 animate-spin" />
                          {t`Loading more...`}
                        </>
                      ) : (
                        t`Load more threads`
                      )}
                    </Button>
                  </div>
                ) : null}
              </div>
            )}
            </div>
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
            onOpenArchived={() => {
              closeSheet();
              setArchivedOpen(true);
            }}
            scope={scope}
          />
        </nav>
        <SidebarRail />
      </Sidebar>

      <ClioArchivedSessionsDialog
        open={archivedOpen}
        onOpenChange={setArchivedOpen}
        sessions={archived.sessions}
        workspaces={workspaces}
        onRestore={onRestoreArchivedSession ?? (async () => {})}
        onDelete={async (targetId) => {
          await onDeleteSession?.(targetId);
        }}
      />

      {/* Coder settings Dialog */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle>{t`Coder settings`}</DialogTitle>
            <DialogDescription>
              {agent
                ? t`Runtime options exposed by ${agent.title || agent.id}.`
                : t`Configure runtime options for the coding engine.`}
            </DialogDescription>
          </DialogHeader>
          <div className="mt-2 max-h-[65vh] overflow-y-auto pr-1">
            {agent ? (
              <ExternalAgentSettings
                sessionId={activeSessionId}
                agentId={externalAgentKey(agent)}
                variant="panel"
              />
            ) : (
              <p className="py-4 text-xs text-muted-foreground">
                {t`No coding engine plugin is currently registered.`}
              </p>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Rename thread Dialog */}
      <Dialog
        open={Boolean(renameTarget)}
        onOpenChange={(open) => {
          if (!open) setRenameTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-[400px]">
          <form onSubmit={handleRenameSubmit}>
            <DialogHeader>
              <DialogTitle>{t`Rename code thread`}</DialogTitle>
            </DialogHeader>
            <div className="mt-3">
              <Input
                value={renameValue}
                onChange={(event) => setRenameValue(event.target.value)}
                placeholder={t`Thread title`}
                autoFocus
              />
            </div>
            <DialogFooter className="mt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => setRenameTarget(null)}
                disabled={mutating}
                className="cursor-pointer"
              >
                {t`Cancel`}
              </Button>
              <Button
                type="submit"
                disabled={!renameValue.trim() || mutating}
                className="cursor-pointer"
              >
                {t`Save`}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete thread Dialog */}
      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>{t`Delete code thread?`}</DialogTitle>
            <DialogDescription>
              {t`This deletes "${deleteTarget?.title ?? ''}" and its conversation history.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="mt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteTarget(null)}
              disabled={mutating}
              className="cursor-pointer"
            >
              {t`Cancel`}
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={handleDeleteConfirm}
              disabled={mutating}
              className="cursor-pointer"
            >
              {t`Delete`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
