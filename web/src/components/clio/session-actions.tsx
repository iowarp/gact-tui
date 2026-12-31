import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { behaviorRefusal, reportFailure } from '@/lib/behavior-refusal';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { MoreIcon } from '@clio/view-kit/react/icon-vocabulary';
import { ExternalLinkIcon, WandSparklesIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react';
import type { Session } from '@clio/core/v3';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { KeyMenuItem } from './menu-key-items';
import { selectMenuKey } from './select-menu-key';
import { ClioShareSessionDialog } from './share-session-dialog';
import {
  DeleteResourceDialog,
  RenameResourceDialog,
  type ResourceActions,
  type ResourceTarget,
} from './resource-dialogs';
import { downloadSessionExport } from './session-export-download';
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
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { TopBarEnd } from './top-bar-end';
import { t } from '@lingui/core/macro';

export interface ClioSessionActionsProps {
  title: string;
  disabled?: boolean;
  management?: { session: Session; actions: ResourceActions; endpoint: string };
  onFork?: () => Promise<void>;
  onCompact: () => Promise<void>;
  /** Secondary escape hatch to the OS's own terminal app. Undefined hides
   * the menu item (browser hosts, or a workspace with no known path). */
  onOpenSystemTerminal?: () => Promise<void>;
  /** Shows what plugins do by themselves in the conversation, and what they did. */
  onPluginActivity?: () => void;
  onShare: (ttlSeconds: number) => Promise<string>;
  onUndo: () => Promise<void>;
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
  onOpenSystemTerminal,
  onPluginActivity,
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
  const { scope, captureOrigin, canApplyLiveUi } = useConnectionActionOrigin();
  const connectionScopeRef = useRef(scope);
  useEffect(() => {
    if (connectionScopeRef.current === scope) return;
    connectionScopeRef.current = scope;
    setConfirmation(undefined);
    setSharing(false);
    setPending(false);
    setRenameTarget(null);
    setDeleteTarget(null);
    setOpenMenu(undefined);
  }, [scope]);
  const run = async (action: () => Promise<void>, origin = captureOrigin()) => {
    setPending(true);
    try {
      await action();
      return true;
    } catch {
      // The route owns the user-facing error toast. Keep this interaction
      // boundary from producing an unhandled rejection.
      return false;
    } finally {
      if (canApplyLiveUi(origin)) setPending(false);
    }
  };
  const confirm = async () => {
    const origin = captureOrigin();
    const succeeded = await run(confirmation === 'compact' ? onCompact : onUndo, origin);
    if (succeeded && canApplyLiveUi(origin)) {
      setConfirmation(undefined);
    }
  };
  const runManagementAction = (action: () => Promise<void>, success: string) => {
    const origin = captureOrigin();
    void run(async () => {
      try {
        await action();
        if (canApplyLiveUi(origin)) toast.success(success);
      } catch (reason) {
        if (canApplyLiveUi(origin) && behaviorRefusal(reason)) {
          reportFailure('', reason);
        } else if (canApplyLiveUi(origin)) {
          toast.error(reason instanceof Error ? reason.message : String(reason), {
            duration: Infinity,
            closeButton: true,
          });
        }
        throw reason;
      }
    }, origin);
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
      <SessionShareMenuItem onSelect={() => setSharing(true)} />
      {management ? (
        <SessionExportMenu
          onExport={(mode, options) => {
            const origin = captureOrigin();
            runManagementAction(
              () =>
                downloadSessionExport(
                  management.actions,
                  origin.endpoint,
                  management.session.id,
                  title,
                  mode,
                  options,
                  () => canApplyLiveUi(origin),
                ),
              t`Session archive prepared for download`,
            );
          }}
          onPreviewOmissions={
            management.actions.previewSessionDocumentOmissions
              ? (mode, signal) =>
                  management.actions.previewSessionDocumentOmissions!(
                    management.session.id,
                    mode,
                    signal,
                  )
              : undefined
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
      {onPluginActivity ? (
        <DropdownMenuItem onSelect={onPluginActivity}>
          <WandSparklesIcon aria-hidden="true" />
          {t`Plugin activity`}
        </DropdownMenuItem>
      ) : null}
      <SessionHistoryMenuItems onConfirm={setConfirmation} />
      {management ? (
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
      <SessionHistoryConfirmDialog
        confirmation={confirmation}
        onCancel={() => setConfirmation(undefined)}
        onConfirm={() => void confirm()}
        pending={pending}
      />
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
      <ClioShareSessionDialog
        onOpenChange={setSharing}
        onShare={onShare}
        open={sharing}
        title={title}
      />
    </>
  );
}
