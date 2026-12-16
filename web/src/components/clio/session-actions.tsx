import { useShortcut } from '@/lib/shortcuts/hooks';
import { MoreIcon } from '@/lib/icon-vocabulary';
import { Code2Icon, ExternalLinkIcon } from 'lucide-react';
import { useState, type ReactElement, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { lazyExport } from '@/lib/lazy-export';
import { KeyMenuItem } from './menu-key-items';
import { selectMenuKey } from './select-menu-key';
import type { ResourceActions, ResourceTarget } from './resource-dialogs';
import { SessionExportMenu } from './session-export-menu';
import { SessionMoveMenu } from './session-move-menu';
import type { SessionHistoryConfirmation } from './session-history-confirm-dialog';

const ClioShareSessionDialog = lazyExport(() => import('./share-session-dialog'), 'ClioShareSessionDialog');
const DeleteResourceDialog = lazyExport(() => import('./resource-dialogs'), 'DeleteResourceDialog');
const RenameResourceDialog = lazyExport(() => import('./resource-dialogs'), 'RenameResourceDialog');
const SessionHistoryConfirmDialog = lazyExport(() => import('./session-history-confirm-dialog'), 'SessionHistoryConfirmDialog');
import {
  SessionForkMenuItem,
  SessionHistoryMenuItems,
  SessionLifecycleMenuItems,
  SessionOrganizeMenuItems,
  SessionShareMenuItem,
  type SessionMenuTarget,
} from './session-management-menu';
import { NamedTooltip } from './primitives/icon-button';
import { TopBarEnd } from './top-bar-end';
import { t } from '@lingui/core/macro';

export interface ClioSessionActionsProps {
  title: string;
  disabled?: boolean;
  /** A Code thread's record leaves out pin, archive and delete: its sidebar deletes its worktree too. */
  management?: { session: SessionMenuTarget; actions: ResourceActions; endpoint: string };
  onFork?: () => Promise<void>;
  /** Undefined hides Compact, as `onShare` and `onUndo` hide theirs. */
  onCompact?: () => Promise<void>;
  compactDetail?: string;
  /** Secondary escape hatch to the OS's own terminal app. Undefined hides
   * the menu item (browser hosts, or a workspace with no known path). */
  onOpenSystemTerminal?: () => Promise<void>;
  /** Opens a linked Code thread on this conversation's workspace. Undefined hides it. */
  onContinueInCode?: () => Promise<void>;
  onShare?: (ttlSeconds: number) => Promise<string>;
  onUndo?: () => Promise<void>;
  /**
   * Replaces the More button, e.g. with the top bar's title and chevron. It must be a button
   * that forwards props; it gets the menu's open state and `disabled`.
   */
  trigger?: (state: { disabled: boolean }) => ReactNode;
  /** The trigger's hover name, quiet while its menu is open. */
  triggerTooltip?: string;
  /**
   * A second trigger for the same menu at the end of the top bar (the ⋯). Alt . opens the
   * menu from it when it is there.
   */
  more?: (state: { disabled: boolean }) => ReactNode;
}

function OptionalTooltip({
  label,
  quiet,
  children,
}: {
  label: string | undefined;
  quiet: boolean;
  children: ReactElement;
}) {
  if (!label) return children;
  return (
    <NamedTooltip align="start" label={label} quiet={quiet}>
      {children}
    </NamedTooltip>
  );
}

export function ClioSessionActions({
  title,
  trigger,
  triggerTooltip,
  more,
  disabled,
  management,
  onFork,
  onCompact,
  compactDetail,
  onOpenSystemTerminal,
  onContinueInCode,
  onShare,
  onUndo,
}: ClioSessionActionsProps) {
  const [confirmation, setConfirmation] = useState<SessionHistoryConfirmation>();
  const [sharing, setSharing] = useState(false);
  const [pending, setPending] = useState(false);
  const [renameTarget, setRenameTarget] = useState<ResourceTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ResourceTarget | null>(null);
  const [openMenu, setOpenMenu] = useState<'trigger' | 'more'>();
  useShortcut('conversation-menu', () => setOpenMenu(more ? 'more' : 'trigger'), {
    enabled: !disabled && !pending,
  });
  const run = async (action: () => Promise<void>) => {
    setPending(true);
    try {
      await action();
      return true;
    } catch {
      // The route owns the user-facing error toast. Keep this interaction
      // boundary from producing an unhandled rejection.
      return false;
    } finally {
      setPending(false);
    }
  };
  const confirm = async () => {
    const action = confirmation === 'compact' ? onCompact : onUndo;
    if (action && (await run(action))) {
      setConfirmation(undefined);
    }
  };
  const runManagementAction = (action: () => Promise<void>, success: string) => {
    void run(async () => {
      try {
        await action();
        toast.success(success);
      } catch (reason) {
        toast.error(reason instanceof Error ? reason.message : String(reason), {
          duration: Infinity,
          closeButton: true,
        });
        throw reason;
      }
    });
  };
  const items = (
    <>
      {management ? (
        <SessionOrganizeMenuItems
          actions={management.actions}
          onAction={runManagementAction}
          onRename={setRenameTarget}
          session={management.session}
        />
      ) : null}
      {onFork ? <SessionForkMenuItem onSelect={() => void run(onFork)} /> : null}
      {management ? (
        <SessionMoveMenu
          actions={management.actions}
          onAction={runManagementAction}
          session={management.session}
        />
      ) : null}
      {onShare ? <SessionShareMenuItem onSelect={() => setSharing(true)} /> : null}
      {management ? (
        <SessionExportMenu
          onExport={(mode) =>
            runManagementAction(
              () =>
                import('./session-export-download').then(({ downloadSessionExport }) =>
                  downloadSessionExport(
                    management.actions,
                    management.endpoint,
                    management.session.id,
                    title,
                    mode,
                  ),
                ),
              t`Session archive prepared for download`,
            )
          }
        />
      ) : null}
      <DropdownMenuSeparator />
      {onOpenSystemTerminal ? (
        <KeyMenuItem
          icon={ExternalLinkIcon}
          label={t`Open in system terminal`}
          menuKey="T"
          onSelect={() => void run(onOpenSystemTerminal)}
        />
      ) : null}
      {onContinueInCode ? (
        <KeyMenuItem
          icon={Code2Icon}
          label={t`Continue in Code`}
          menuKey="K"
          onSelect={() => void run(onContinueInCode)}
        />
      ) : null}
      <SessionHistoryMenuItems
        compact={Boolean(onCompact)}
        onConfirm={setConfirmation}
        undo={Boolean(onUndo)}
      />
      {management && management.session.session_kind !== 'code' ? (
        <>
          <DropdownMenuSeparator />
          <SessionLifecycleMenuItems
            actions={management.actions}
            onAction={runManagementAction}
            onDelete={setDeleteTarget}
            session={management.session}
          />
        </>
      ) : null}
    </>
  );
  return (
    <>
      <DropdownMenu
        onOpenChange={(open) => setOpenMenu(open ? 'trigger' : undefined)}
        open={openMenu === 'trigger'}
      >
        <OptionalTooltip label={triggerTooltip} quiet={openMenu === 'trigger'}>
          <DropdownMenuTrigger asChild>
            {trigger ? (
              trigger({ disabled: Boolean(disabled || pending) })
            ) : (
              <Button
                aria-label={t`Actions for ${title}`}
                className="max-sm:size-8"
                disabled={disabled || pending}
                size="icon-xs"
                variant="ghost"
              >
                <MoreIcon aria-hidden="true" />
              </Button>
            )}
          </DropdownMenuTrigger>
        </OptionalTooltip>
        <DropdownMenuContent
          align={trigger ? 'start' : 'end'}
          className="w-[290px]"
          onKeyDown={selectMenuKey}
        >
          {items}
        </DropdownMenuContent>
      </DropdownMenu>
      {more ? (
        <DropdownMenu
          onOpenChange={(open) => setOpenMenu(open ? 'more' : undefined)}
          open={openMenu === 'more'}
        >
          <TopBarEnd>
            <DropdownMenuTrigger asChild>
              {more({ disabled: Boolean(disabled || pending) })}
            </DropdownMenuTrigger>
          </TopBarEnd>
          <DropdownMenuContent align="end" className="w-[290px]" onKeyDown={selectMenuKey}>
            {items}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {confirmation ? (
        <SessionHistoryConfirmDialog
          confirmation={confirmation}
          onCancel={() => setConfirmation(undefined)}
          compactDetail={compactDetail}
          onConfirm={() => void confirm()}
          pending={pending}
        />
      ) : null}
      {management && renameTarget ? (
        <RenameResourceDialog
          actions={management.actions}
          key={`rename:${renameTarget.id}`}
          onClose={() => setRenameTarget(null)}
          target={renameTarget}
        />
      ) : null}
      {management && deleteTarget ? (
        <DeleteResourceDialog
          actions={management.actions}
          key={`delete:${deleteTarget.id}`}
          onClose={() => setDeleteTarget(null)}
          target={deleteTarget}
        />
      ) : null}
      {onShare && sharing ? (
        <ClioShareSessionDialog
          onOpenChange={setSharing}
          onShare={onShare}
          open={sharing}
          title={title}
        />
      ) : null}
    </>
  );
}
