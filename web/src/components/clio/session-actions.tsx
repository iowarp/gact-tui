import {
  ExternalLinkIcon,
  GitForkIcon,
  PackageOpenIcon,
  Share2Icon,
  Undo2Icon,
} from 'lucide-react';
import { MoreIcon } from '@/lib/icon-vocabulary';
import { useState } from 'react';
import type { Session } from '@clio/core/v3';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConfirmDialog } from './primitives/confirm-dialog';
import { ClioShareSessionDialog } from './share-session-dialog';
import {
  DeleteResourceDialog,
  RenameResourceDialog,
  type ResourceActions,
  type ResourceTarget,
} from './resource-dialogs';
import { downloadSessionExport } from './session-export-download';
import { SessionExportMenu } from './session-export-menu';
import { SessionLifecycleMenuItems, SessionOrganizeMenuItems } from './session-management-menu';

export interface ClioSessionActionsProps {
  title: string;
  disabled?: boolean;
  management?: { session: Session; actions: ResourceActions; endpoint: string };
  onFork?: () => Promise<void>;
  onCompact: () => Promise<void>;
  /** Secondary escape hatch to the OS's own terminal app. Undefined hides
   * the menu item (browser hosts, or a workspace with no known path). */
  onOpenSystemTerminal?: () => Promise<void>;
  onShare: (ttlSeconds: number) => Promise<string>;
  onUndo: () => Promise<void>;
}

export function ClioSessionActions({
  title,
  disabled,
  management,
  onFork,
  onCompact,
  onOpenSystemTerminal,
  onShare,
  onUndo,
}: ClioSessionActionsProps) {
  const [confirmation, setConfirmation] = useState<'compact' | 'undo'>();
  const [sharing, setSharing] = useState(false);
  const [pending, setPending] = useState(false);
  const [renameTarget, setRenameTarget] = useState<ResourceTarget | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ResourceTarget | null>(null);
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
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={`Actions for ${title}`}
            className="max-sm:size-8"
            disabled={disabled || pending}
            size="icon-xs"
            variant="ghost"
          >
            <MoreIcon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-64">
          {management ? (
            <>
              <SessionOrganizeMenuItems
                actions={management.actions}
                onAction={runManagementAction}
                onRename={setRenameTarget}
                session={management.session}
              />
              <DropdownMenuSeparator />
            </>
          ) : null}
          {onFork ? (
            <DropdownMenuItem className="whitespace-nowrap" onSelect={() => void run(onFork)}>
              <GitForkIcon aria-hidden="true" /> Branch into a new session
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem className="whitespace-nowrap" onSelect={() => setSharing(true)}>
            <Share2Icon aria-hidden="true" /> Share read-only link
          </DropdownMenuItem>
          {management ? (
            <SessionExportMenu
              onExport={(mode) =>
                runManagementAction(
                  () =>
                    downloadSessionExport(
                      management.actions,
                      management.endpoint,
                      management.session.id,
                      title,
                      mode,
                    ),
                  'Session archive prepared for download',
                )
              }
            />
          ) : null}
          <DropdownMenuSeparator />
          {onOpenSystemTerminal ? (
            <DropdownMenuItem
              className="whitespace-nowrap"
              onSelect={() => void run(onOpenSystemTerminal)}
            >
              <ExternalLinkIcon aria-hidden="true" /> Open in system terminal
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            className="whitespace-nowrap"
            onSelect={() => setConfirmation('compact')}
          >
            <PackageOpenIcon aria-hidden="true" /> Compact conversation
          </DropdownMenuItem>
          <DropdownMenuItem
            className="whitespace-nowrap"
            onSelect={() => setConfirmation('undo')}
            variant="destructive"
          >
            <Undo2Icon aria-hidden="true" /> Remove last message
          </DropdownMenuItem>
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
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        cancelLabel={confirmation === 'undo' ? 'Keep message' : 'Cancel'}
        confirmLabel={confirmation === 'undo' ? 'Remove message' : 'Compact conversation'}
        description={
          confirmation === 'undo'
            ? 'The service permanently removes the last stored message.'
            : 'Adds a summary checkpoint. Earlier messages stay; export for a portable copy.'
        }
        icon={
          confirmation === 'undo' ? (
            <Undo2Icon aria-hidden="true" />
          ) : (
            <PackageOpenIcon aria-hidden="true" />
          )
        }
        onConfirm={() => run(confirmation === 'undo' ? onUndo : onCompact)}
        onOpenChange={(open) => {
          if (!open) setConfirmation(undefined);
        }}
        open={confirmation !== undefined}
        pending={pending}
        pendingLabel="Working…"
        title={confirmation === 'undo' ? 'Remove last message?' : 'Compact this conversation?'}
        tone={confirmation === 'undo' ? 'destructive' : 'default'}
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
