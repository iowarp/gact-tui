import type { WorkspaceResource } from '@clio/core/v3';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { DeleteIcon } from '@/lib/icon-vocabulary';
import { toast } from 'sonner';
import { ConfirmDialog } from './primitives/confirm-dialog';
import { Button } from '@/components/ui/button';
import { useState } from 'react';
import { useRepository } from '@/hooks/use-repository';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

/** Resource states a person is allowed to remove from the workspace. */
const REMOVABLE_STATES: readonly WorkspaceResource['state'][] = ['failed', 'quarantined', 'ready'];

/**
 * Removes one workspace resource from custody.
 *
 * A resource the service quarantined or failed to register is otherwise
 * permanent: the delete endpoint existed with nothing in the product able to
 * reach it, so a rejected upload sat in the workspace forever. Removal is
 * destructive and irreversible, so it is confirmed, and a service refusal is
 * reported rather than swallowed — the resource is still there.
 */
export function WorkspaceResourceRemoveAction({
  resource,
  workspaceId,
}: {
  resource: WorkspaceResource;
  workspaceId: string;
}) {
  const [open, setOpen] = useState(false);
  if (!REMOVABLE_STATES.includes(resource.state)) return null;
  return (
    <>
      <Button
        aria-label={`Remove ${resource.name}`}
        className="size-8 shrink-0"
        size="icon-sm"
        title="Remove from this workspace"
        variant="ghost"
        onClick={() => setOpen(true)}
      >
        <DeleteIcon aria-hidden="true" />
      </Button>
      <WorkspaceResourceRemoveDialog
        resource={resource}
        workspaceId={workspaceId}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}

/** The same confirmation is available from the common file menu or a standalone resource action. */
export function WorkspaceResourceRemoveDialog({
  resource,
  workspaceId,
  open,
  onOpenChange,
}: {
  resource: WorkspaceResource;
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const remove = useMutation({
    mutationFn: () => repository.deleteResource(workspaceId, resource.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: queryKeys.workspaceResources(settings.endpoint, workspaceId),
      });
      toast.success(`Removed ${resource.name}`);
    },
    onError: (error: Error) => toast.error(error.message),
  });

  // Bytes are still arriving; cancelling an upload is the upload's own concern,
  // not a removal from custody.
  if (!REMOVABLE_STATES.includes(resource.state)) return null;

  return (
    <ConfirmDialog
      cancelLabel="Keep resource"
      confirmLabel="Remove resource"
      description="The original bytes and every derivative made from them are deleted from the connected agent."
      disabled={remove.isPending}
      help="Messages that already used this resource keep their record of it."
      icon={<DeleteIcon aria-hidden="true" />}
      onConfirm={() => {
        remove.mutate();
      }}
      onOpenChange={onOpenChange}
      open={open}
      title={`Remove ${resource.name} from this workspace?`}
      tone="destructive"
    />
  );
}
