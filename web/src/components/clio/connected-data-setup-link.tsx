import { useContext, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ToolPresentationBlock } from '@clio/core/v3';
import { DatabaseIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { connectionScope } from '@/lib/connection-scope';
import { vocab } from '@/lib/brand-vocabulary';
import { lazyExport } from '@/lib/lazy-export';
import { PresentationNavigation } from './presentation-navigation';
import { InfoTip } from './info-tip';
import { t, ph } from '@lingui/core/macro';

const ConnectedSourcePicker = lazyExport(() => import('./connected-source-picker'), 'ConnectedSourcePicker');

/** A tool may offer setup; only a user opens this private, owner-checked surface. */
export function ConnectedDataSetupLink({ block }: { block: ToolPresentationBlock }) {
  const navigation = useContext(PresentationNavigation);
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const [openedScope, setOpenedScope] = useState<string>();
  const workspaceId = block.workspace_id;
  const sameWorkspace = Boolean(workspaceId && workspaceId === navigation?.workspaceId);
  const open = openedScope === scope && sameWorkspace;
  const owner = useQuery({
    queryKey: ['connected-data-setup-owner', scope, workspaceId, block.uri],
    queryFn: ({ signal }) => repository.storageProviders(signal),
    enabled: open,
    retry: false,
    staleTime: 0,
  });
  const matches = owner.data?.clio_id === block.uri && Boolean(block.uri);
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1">
        <Button
          variant="outline"
          size="sm"
          disabled={!sameWorkspace || (open && owner.isFetching)}
          onClick={() => {
            setOpenedScope(scope);
            if (open) void owner.refetch();
          }}
        >
          <DatabaseIcon aria-hidden="true" className="size-4" />
          {t`Connect data`}
        </Button>
        <InfoTip label={t`About private data setup`}>
          {t`Sign-in runs privately in your browser, outside the agent conversation. The agent receives only status and the data references you approve. Paths belong to the connected ${ph({ agent: vocab.agent })}.`}
        </InfoTip>
      </div>
      {!sameWorkspace && (
        <p className="text-xs text-muted-foreground">
          {t`Open the original workspace to connect its data.`}
        </p>
      )}
      {open && owner.isFetching && (
        <p role="status" className="text-xs">
          {t`Checking the connected ${ph({ agent: vocab.agent })}…`}
        </p>
      )}
      {open && !owner.isFetching && (owner.error || !matches) && (
        <p role="alert" className="text-sm text-destructive">
          {owner.error
            ? t`Could not check this connection. Retry Connect data.`
            : t`This setup belongs to a different ${ph({ agent: vocab.agent })}. Reconnect to the original host.`}
        </p>
      )}
      {open && matches && !owner.isFetching && workspaceId && (
        <ConnectedSourcePicker
          key={`${scope}:${workspaceId}`}
          workspaceId={workspaceId}
          sessionId={navigation?.sessionId}
          open
          onOpenChange={(next) => {
            if (!next) setOpenedScope(undefined);
          }}
        />
      )}
    </div>
  );
}
