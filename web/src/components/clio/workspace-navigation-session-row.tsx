import type { Session, SessionExportMode, SessionExportOptions } from '@clio/core/v3';
import {
  BellRingIcon,
  ExternalLinkIcon,
  GitForkIcon,
  MessageSquareIcon,
  PinIcon,
  PinOffIcon,
} from 'lucide-react';
import { EditIcon, MoreIcon } from '@clio/view-kit/react/icon-vocabulary';
import { Link, UNSAFE_NavigationContext } from 'react-router-dom';
import { memo, useContext, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { IconButton, NamedTooltip } from '@/components/clio/primitives/icon-button';
import { ListRow } from '@/components/clio/primitives/list-row';
import { RingSpinner } from '@/components/clio/primitives/ring-spinner';
import { Button } from '@clio/view-kit/react/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useIsMobile } from '@/hooks/use-mobile';
import { useLeftBarDialog } from '@/hooks/use-left-bar-dialog';
import { hasUnseenActivity, sessionInteractionAt } from '@/lib/recent-sessions';
import { canForkSession, isSessionRunning, isUserBranch } from '@/lib/session-state';
import { type SessionAttention, sessionAttentionLabel } from '@/lib/session-attention';
import { cn } from '@clio/view-kit/react/cn';
import { conversationForkOrigin, forkAuthorLabel } from './conversation-fork-origin';
import { KeyMenuItem } from './menu-key-items';
import { selectMenuKey } from './select-menu-key';
import { formatFullTimestamp } from '@/lib/full-timestamp';
import { ClioRelativeTime } from './relative-time';
import { holdPreviews, previewsHeld } from './row-preview-hold';
import { useHoldRailWhile } from './rail-menu-hold';
import type { ResourceActions, ResourceTarget } from './resource-dialogs';
import { SessionAttentionIndicators } from './session-attention-indicators';
import { sessionModeLabel } from './session-behavior-options';
import { SessionExportMenu } from './session-export-menu';
import { SessionMoveMenu } from './session-move-menu';
import {
  SessionHistoryConfirmDialog,
  type SessionHistoryConfirmation,
} from './session-history-confirm-dialog';
import {
  SessionForkMenuItem,
  SessionHistoryMenuItems,
  SessionLifecycleMenuItems,
  SessionOrganizeMenuItems,
  SessionShareMenuItem,
} from './session-management-menu';
import { ClioShareSessionDialog } from './share-session-dialog';
import { WorkspaceTagMark } from './workspace-mark';
import { plural, t, ph } from '@lingui/core/macro';

interface SessionNavigationRowProps {
  session: Session;
  workspaceId: string;
  /** The workspace folder, when known; desktop offers the system terminal there. */
  workspacePath?: string;
  /** The workspace's name, which a pinned row's mark shows on hover. */
  workspaceName?: string;
  activeSessionId: string;
  seenRevision?: string;
  /** The name of the agent the conversation runs. */
  agentLabel?: string;
  actions: ResourceActions;
  onRename: (target: ResourceTarget) => void;
  onDelete: (target: ResourceTarget) => void;
  onDownloadSession: (
    sessionId: string,
    title: string,
    mode: SessionExportMode,
    options?: SessionExportOptions,
  ) => Promise<void>;
  onAction: (action: () => Promise<void>, success: string) => void;
  onVisit: (session: Session) => void;
  attention?: SessionAttention;
  /** How many agent forks deep this row sits under its origin's row. */
  nestedDepth?: number;
  /** A row of its own (Pinned, Conversations) rather than one under a workspace. */
  topLevel?: boolean;
}

/**
 * A row re-renders only when its own conversation, attention or selection
 * changed: streaming and list refreshes elsewhere leave it alone. Callbacks
 * must be stable (the rail passes latest-ref wrappers).
 */
export const SessionNavigationRow = memo(function SessionNavigationRow({
  session,
  workspaceId,
  workspacePath,
  workspaceName,
  activeSessionId,
  seenRevision,
  agentLabel,
  actions,
  onRename,
  onDelete,
  onDownloadSession,
  onAction,
  onVisit,
  attention,
  nestedDepth = 0,
  topLevel = false,
}: SessionNavigationRowProps) {
  const forkLabel = forkAuthorLabel(conversationForkOrigin(session));
  const row = (
    <SessionRow
      actions={actions}
      activeSessionId={activeSessionId}
      agentLabel={agentLabel}
      attention={attention}
      forkLabel={forkLabel}
      onAction={onAction}
      onDelete={onDelete}
      onDownloadSession={onDownloadSession}
      onRename={onRename}
      onVisit={onVisit}
      seenRevision={seenRevision}
      session={session}
      topLevel={topLevel}
      workspaceId={workspaceId}
      workspaceName={workspaceName}
      workspacePath={workspacePath}
    />
  );
  if (!forkLabel && !nestedDepth) return row;
  // An agent's fork sits under its origin and names its author and note in text.
  return (
    <div
      className={cn('grid min-w-0', nestedDepth > 0 && 'ml-3 border-l border-sidebar-border pl-1')}
      data-slot="agent-fork-row"
    >
      {row}
      {forkLabel ? (
        <NamedTooltip align="start" label={forkLabel} side="right">
          <p className="truncate px-2 pb-1 text-caption leading-4 text-muted-foreground">
            {forkLabel}
          </p>
        </NamedTooltip>
      ) : null}
    </div>
  );
}, sameRowProps);

function sameRowProps(prev: SessionNavigationRowProps, next: SessionNavigationRowProps): boolean {
  for (const key of Object.keys({ ...prev, ...next }) as (keyof SessionNavigationRowProps)[]) {
    if (key === 'activeSessionId') {
      if ((prev.activeSessionId === prev.session.id) !== (next.activeSessionId === next.session.id))
        return false;
    } else if (key === 'attention') {
      if (!sameAttention(prev.attention, next.attention)) return false;
    } else if (!Object.is(prev[key], next[key])) {
      return false;
    }
  }
  return true;
}

// The attention map is rebuilt on every list change; compare what the row shows.
function sameAttention(a?: SessionAttention, b?: SessionAttention): boolean {
  if (a === b) return true;
  if (!a || !b || a.total !== b.total) return false;
  const sameList = <T,>(x: readonly T[] = [], y: readonly T[] = []) =>
    x.length === y.length && x.every((item, index) => Object.is(item, y[index]));
  return (
    sameList(a.permissionIds, b.permissionIds) &&
    sameList(a.questionIds, b.questionIds) &&
    sameList(a.mcpTaskInputIds, b.mcpTaskInputIds) &&
    sameList(a.a2uiIds, b.a2uiIds) &&
    sameList(a.unknownIds, b.unknownIds) &&
    sameList(a.requests, b.requests)
  );
}

function SessionRow({
  session,
  workspaceId,
  workspacePath,
  workspaceName,
  activeSessionId,
  seenRevision,
  agentLabel,
  actions,
  onRename,
  onDelete,
  onDownloadSession,
  onAction,
  onVisit,
  attention,
  forkLabel,
  topLevel,
}: Omit<SessionNavigationRowProps, 'nestedDepth'> & { forkLabel?: string }) {
  const running = isSessionRunning(session.state);
  const needsAttention = Boolean(attention?.total);
  const unseen =
    !running &&
    !needsAttention &&
    session.id !== activeSessionId &&
    hasUnseenActivity(session, seenRevision);
  const active = session.id === activeSessionId;
  const interactionAt = sessionInteractionAt(session);
  // The open conversation is read as it changes, so leaving it keeps it seen.
  useEffect(() => {
    if (!active) return;
    onVisit(session);
    return () => onVisit(session);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- record per revision, not per object
  }, [active, interactionAt, onVisit]);
  // The router's navigator, not useNavigate(): that one follows the location, so
  // every memoized row would re-render on each conversation switch.
  const { navigator } = useContext(UNSAFE_NavigationContext);
  // Share and history confirmations open outside the phone sheet, which closes first.
  const [dialog, presentDialog] = useLeftBarDialog();
  const closeDialog = () => presentDialog(null);
  // One menu for ⋯ and right-click; the hover card stays out of its way while open.
  const [menuOpen, setMenuOpen] = useState(false);
  useHoldRailWhile(menuOpen);
  const [hoverOpen, setHoverOpen] = useState(false);
  // While a pinned row's workspace tag shows, the row's own hover stays closed.
  const [tagOpen, setTagOpen] = useState(false);
  // The phone sheet leaves no room beside it for the preview, and touch has no hover.
  const isMobile = useIsMobile();
  const { forkSession, shareSession, openSystemTerminal, compactSession, undoSession } = actions;
  const hasHistoryActions = Boolean(compactSession && undoSession);
  const openShare = (share: NonNullable<ResourceActions['shareSession']>) =>
    presentDialog(
      <RowShareDialog
        onClose={closeDialog}
        sessionId={session.id}
        share={share}
        title={session.title || t`Untitled session`}
      />,
    );
  const openHistoryConfirm = (confirmation: SessionHistoryConfirmation) =>
    presentDialog(
      <HistoryConfirm
        action={confirmation === 'compact' ? compactSession : undoSession}
        confirmation={confirmation}
        onClose={closeDialog}
        sessionId={session.id}
      />,
    );
  const href = `/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(session.id)}`;
  return (
    <>
      <HoverCard
        closeDelay={100}
        onOpenChange={(next) => {
          if (next && previewsHeld()) return;
          setHoverOpen(next);
        }}
        open={hoverOpen && !menuOpen && !isMobile && !tagOpen}
        openDelay={260}
      >
        <HoverCardTrigger asChild>
          {/* Its own slot wins over the trigger's, so the left bar can style the row. */}
          <ListRow
            data-slot="list-row"
            onContextMenu={(event) => {
              event.preventDefault();
              setHoverOpen(false);
              setMenuOpen(true);
            }}
            actions={
              <DropdownMenu
                onOpenChange={(open) => {
                  setMenuOpen(open);
                  if (open) setHoverOpen(false);
                }}
                open={menuOpen}
              >
                <DropdownMenuTrigger asChild>
                  <IconButton
                    icon={<MoreIcon />}
                    label={t`Session actions for ${ph({ title: session.title })}`}
                    size="sm"
                    tooltip={false}
                  />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-[290px]" onKeyDown={selectMenuKey}>
                  <KeyMenuItem
                    icon={MessageSquareIcon}
                    label={t`Open`}
                    menuKey="Enter"
                    onSelect={() => {
                      onVisit(session);
                      navigator.push(href);
                    }}
                  />
                  <SessionOrganizeMenuItems
                    actions={actions}
                    onAction={onAction}
                    onRename={onRename}
                    session={session}
                  />
                  {forkSession && canForkSession(session) ? (
                    <SessionForkMenuItem
                      onSelect={() =>
                        onAction(() => forkSession(session.id), t`Forked into a new conversation`)
                      }
                    />
                  ) : null}
                  <SessionMoveMenu actions={actions} onAction={onAction} session={session} />
                  {shareSession ? (
                    <SessionShareMenuItem onSelect={() => openShare(shareSession)} />
                  ) : null}
                  <SessionExportMenu
                    onExport={(mode, options) =>
                      onAction(
                        () => onDownloadSession(session.id, session.title, mode, options),
                        t`Session archive prepared for download`,
                      )
                    }
                    onPreviewOmissions={
                      actions.previewSessionDocumentOmissions
                        ? (mode, signal) =>
                            actions.previewSessionDocumentOmissions!(session.id, mode, signal)
                        : undefined
                    }
                  />
                  {(openSystemTerminal && workspacePath) || hasHistoryActions ? (
                    <DropdownMenuSeparator />
                  ) : null}
                  {openSystemTerminal && workspacePath ? (
                    <KeyMenuItem
                      icon={ExternalLinkIcon}
                      label={t`Open in system terminal`}
                      menuKey="T"
                      onSelect={() => void openSystemTerminal(workspacePath)}
                    />
                  ) : null}
                  {hasHistoryActions ? (
                    <SessionHistoryMenuItems onConfirm={openHistoryConfirm} />
                  ) : null}
                  <DropdownMenuSeparator />
                  <SessionLifecycleMenuItems
                    actions={actions}
                    onAction={onAction}
                    onDelete={onDelete}
                    session={session}
                  />
                </DropdownMenuContent>
              </DropdownMenu>
            }
            actionsOverlay
            actionsWidth={24}
            className={cn(
              'data-selected:bg-accent data-selected:text-accent-foreground',
              topLevel ? 'pl-2.5' : 'pl-[34px]',
            )}
            data-session-row={session.id}
            icon={
              session.pinned && topLevel ? (
                <WorkspaceTagMark
                  id={workspaceId}
                  name={workspaceName ?? t`Conversations`}
                  onTagChange={(open) => {
                    setTagOpen(open);
                    if (open) setHoverOpen(false);
                  }}
                />
              ) : undefined
            }
            iconWidth={16}
            data-rail-item={`session:${session.id}`}
            // Its hover card (on pointer and focus) shows the whole title.
            data-truncation-hint={isMobile ? undefined : 'off'}
            meta={
              needsAttention && attention ? (
                <NamedTooltip
                  label={t`Needs your response: ${ph({ needs: sessionAttentionLabel(attention) })}`}
                  quiet={hoverOpen}
                  side="right"
                >
                  <span
                    aria-label={t`Needs your response: ${ph({ needs: sessionAttentionLabel(attention) })}`}
                    aria-live="polite"
                    className="inline-flex size-4 cursor-pointer items-center justify-center text-action"
                    role="status"
                  >
                    <BellRingIcon aria-hidden="true" className="size-3.5" />
                  </span>
                </NamedTooltip>
              ) : running ? (
                <NamedTooltip label={t`Working now`} quiet={hoverOpen} side="right">
                  <span
                    aria-label={t`Working now`}
                    aria-live="polite"
                    className="inline-flex size-4 cursor-pointer items-center justify-center text-info"
                    role="status"
                  >
                    <RingSpinner />
                  </span>
                </NamedTooltip>
              ) : (
                <span className="inline-flex items-center">
                  {unseen ? <span className="sr-only">{t`New activity,`} </span> : null}
                  <ClioRelativeTime
                    className={cn(
                      'text-caption group-data-selected/list-row:text-accent-foreground/80',
                      unseen ? 'text-foreground' : 'text-muted-foreground',
                    )}
                    compact
                    timestamp={sessionInteractionAt(session)}
                  />
                </span>
              )
            }
            selected={active}
            title={
              <Link
                className={cn(
                  'rounded-[6px] outline-none after:absolute after:inset-0 after:rounded-[6px] focus-visible:after:ring-1 focus-visible:after:ring-ring',
                  active
                    ? 'text-accent-foreground'
                    : unseen || needsAttention
                      ? 'text-foreground'
                      : 'text-foreground/85 group-hover/list-row:text-foreground',
                )}
                data-active={active}
                data-rail-focus=""
                onClick={(event) => {
                  holdPreviews(event.clientX, event.clientY);
                  setHoverOpen(false);
                  onVisit(session);
                }}
                onMouseDown={(event) => event.preventDefault()}
                to={href}
              >
                {session.pinned && !topLevel ? (
                  <PinIcon aria-hidden="true" className="mr-1 inline size-3 align-[-1px]" />
                ) : null}
                {isUserBranch(session) ? (
                  <GitForkIcon
                    aria-label={forkLabel ?? t`Conversation branch`}
                    className="mr-1 inline size-3 align-[-1px]"
                    role="img"
                  />
                ) : null}
                {session.title || t`Untitled session`}
              </Link>
            }
          />
        </HoverCardTrigger>
        <HoverCardContent align="start" className="w-80 p-3" side="right" sideOffset={8}>
          <div className="flex min-w-0 items-start gap-2">
            <div className="min-w-0 flex-1">
              <button
                className="group/name flex max-w-full items-start gap-1 rounded-sm text-left font-medium outline-none hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onRename({ kind: 'session', id: session.id, label: session.title })}
                type="button"
              >
                {/* The card is where a cut row title reads whole, so it wraps. */}
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {session.title || t`Untitled session`}
                </span>
                <EditIcon
                  aria-hidden="true"
                  className="mt-[3px] size-3 shrink-0 opacity-0 transition-opacity group-hover/name:opacity-100 group-focus/name:opacity-100"
                />
              </button>
              {needsAttention && attention ? (
                <div className="mt-1">
                  <SessionAttentionIndicators attention={attention} showResponseLabel />
                </div>
              ) : (
                <p className="mt-0.5 text-meta text-muted-foreground">
                  {running ? t`Working now` : sessionStateLabel(session.state)}
                </p>
              )}
            </div>
            <Button
              aria-label={
                session.pinned
                  ? t`Unpin ${ph({ title: session.title })}`
                  : t`Pin ${ph({ title: session.title })}`
              }
              onClick={() =>
                onAction(
                  () => actions.setSessionPinned(session.id, !session.pinned),
                  session.pinned ? t`Session unpinned` : t`Session pinned`,
                )
              }
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              {session.pinned ? <PinOffIcon aria-hidden="true" /> : <PinIcon aria-hidden="true" />}
            </Button>
          </div>
          <div className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1.5 border-t pt-3 text-meta">
            {forkLabel ? (
              <>
                <span className="text-muted-foreground">{t`Origin`}</span>
                <span className="[overflow-wrap:anywhere]">{forkLabel}</span>
              </>
            ) : null}
            <span className="text-muted-foreground">{t`Started`}</span>
            <span>{startedLabel(session.created_at)}</span>
            {session.message_count !== undefined ? (
              <>
                <span className="text-muted-foreground">{t`Messages`}</span>
                <span>{messageCountLabel(session.message_count)}</span>
              </>
            ) : null}
            <span className="text-muted-foreground">{t`Agent`}</span>
            <span className="truncate">{agentLabel || t`Agent unavailable`}</span>
            <span className="text-muted-foreground">{t`Model`}</span>
            <span className="truncate">{session.model_id || t`Inherited workspace default`}</span>
            <span className="text-muted-foreground">{t`Last interaction`}</span>
            <ClioRelativeTime timestamp={sessionInteractionAt(session)} />
            <span className="text-muted-foreground">{t`Work mode`}</span>
            <span>{sessionModeLabel(session.mode)}</span>
          </div>
        </HoverCardContent>
      </HoverCard>
      {dialog}
    </>
  );
}

/** Compact or remove-last confirmation; it owns its pending state so it outlives the row. */
function RowShareDialog({
  onClose,
  sessionId,
  share,
  title,
}: {
  onClose: () => void;
  sessionId: string;
  share: NonNullable<ResourceActions['shareSession']>;
  title: string;
}) {
  const { captureOrigin, canApplyLiveUi } = useConnectionActionOrigin();
  return (
    <ClioShareSessionDialog
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onShare={async (ttlSeconds) => {
        const origin = captureOrigin();
        try {
          return await share(sessionId, ttlSeconds);
        } catch (error) {
          if (canApplyLiveUi(origin)) {
            toast.error(t`Unable to create a share link`, {
              description: error instanceof Error ? error.message : String(error),
            });
          }
          throw error;
        }
      }}
      open
      title={title}
    />
  );
}

function HistoryConfirm({
  action,
  confirmation,
  sessionId,
  onClose,
}: {
  action: ((sessionId: string) => Promise<unknown>) | undefined;
  confirmation: SessionHistoryConfirmation;
  sessionId: string;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(false);
  const { captureOrigin, canApplyLiveUi, isMounted } = useConnectionActionOrigin();
  const confirm = async () => {
    if (!action) return;
    const origin = captureOrigin();
    setPending(true);
    try {
      await action(sessionId);
      if (canApplyLiveUi(origin)) onClose();
    } catch (error) {
      if (canApplyLiveUi(origin)) {
        toast.error(
          confirmation === 'compact'
            ? t`Unable to compact this conversation`
            : t`Unable to remove the last message`,
          { description: error instanceof Error ? error.message : String(error) },
        );
      }
    } finally {
      if (isMounted()) setPending(false);
    }
  };
  return (
    <SessionHistoryConfirmDialog
      confirmation={confirmation}
      onCancel={onClose}
      onConfirm={() => void confirm()}
      pending={pending}
    />
  );
}

function sessionStateLabel(state: Session['state']): string {
  return (
    {
      queued: t`Queued`,
      running: t`Working now`,
      stopping: t`Stopping the model execution`,
      stopped: t`Model stopped; accepted background work continues`,
      cancellation_requested: t`Cancellation requested; waiting for settlement`,
      task_state_uncertain: t`Inspect work before deciding to retry`,
      recovering: t`Recovering recorded work`,
      pause_requested: t`Pause requested`,
      paused: t`Paused`,
      yielded: t`Assignment waiting for results or messages`,
      recovery_required: t`Inspect work before continuing`,
      waiting_permission: t`Waiting for approval`,
      waiting_user: t`Waiting for you`,
      completed: t`Completed`,
      failed: t`Needs attention`,
      cancelled: t`Cancelled`,
      interrupted: t`Interrupted`,
      unknown: t`Unknown state`,
    } satisfies Record<Session['state'], string>
  )[state];
}

function startedLabel(timestamp: string): string {
  const time = new Date(timestamp);
  if (Number.isNaN(time.getTime())) return t`at an unknown time`;
  return formatFullTimestamp(time);
}

function messageCountLabel(count: number | undefined): string {
  if (count === undefined) return '';
  if (count === 0) return t`No messages yet`;
  return plural(count, { one: '# message', other: '# messages' });
}
