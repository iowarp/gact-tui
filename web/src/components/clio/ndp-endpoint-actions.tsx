import { useState } from 'react';
import type { NDPEndpointConnection } from '@clio/core/v3';
import { MoreIcon } from '@/lib/icon-vocabulary';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ConfirmDialog } from './primitives/confirm-dialog';

/** Visibility is reversible; removing a saved connection requires an explicit decision. */
export function NDPEndpointActions({
  endpoint,
  pending,
  onEdit,
  onHidden,
  onRemove,
}: {
  endpoint: NDPEndpointConnection;
  pending: boolean;
  onEdit: () => void;
  onHidden: (hidden: boolean) => void;
  onRemove: () => Promise<unknown>;
}) {
  const [removing, setRemoving] = useState(false);
  const [error, setError] = useState('');
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label="Endpoint actions" disabled={pending}>
            <MoreIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onEdit}>Edit endpoint</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onHidden(!endpoint.hidden)}>
            {endpoint.hidden ? 'Show endpoint' : 'Hide endpoint'}
          </DropdownMenuItem>
          <DropdownMenuItem
            className="text-destructive"
            onSelect={() => {
              setError('');
              setRemoving(true);
            }}
          >
            Remove endpoint…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        cancelLabel="Keep endpoint"
        confirmLabel="Remove endpoint"
        description="Remove this workspace’s saved API connection. Captured files stay in Sources."
        error={error}
        help="The remote service and its running streams are not stopped."
        onConfirm={async () => {
          try {
            await onRemove();
            return true;
          } catch (failure) {
            setError(failure instanceof Error ? failure.message : 'Could not remove endpoint');
            return false;
          }
        }}
        onOpenChange={setRemoving}
        open={removing}
        pending={pending}
        title={`Remove ${endpoint.name}?`}
        tone="destructive"
      />
    </>
  );
}
