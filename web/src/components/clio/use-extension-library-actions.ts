import type { McpServerDefinition } from '@clio/core/v3';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { invalidatePluginDependents } from '@/lib/plugin-dependent-reads';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { downloadBytes } from '@clio/view-kit/a2ui/surface-export';
import { ph, t } from '@lingui/core/macro';

/** The extension library's writes: refresh after a change, reconnect an MCP server, export the private marketplace. */
export function useExtensionLibraryActions() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const { captureOrigin, canApplyLiveUi, canInvalidateEndpointCache } =
    useConnectionActionOrigin();
  const client = useQueryClient();
  const [exporting, setExporting] = useState(false);

  const invalidate = () =>
    invalidatePluginDependents(
      client,
      settings,
      [queryKeys.key('connectors', settings.endpoint, connectionScope(settings))],
      { includeEndpointReads: canInvalidateEndpointCache() },
    );
  const reconnect = useMutation({
    mutationFn: (server: McpServerDefinition) => repository.reconnectMcpServer(server.id),
    onMutate: () => captureOrigin(),
    onSuccess: async (_value, server, origin) => {
      if (canInvalidateEndpointCache(origin)) {
        await client.invalidateQueries({
          queryKey: queryKeys.key('mcp-servers', origin?.endpoint ?? settings.endpoint),
        });
      }
      if (!canApplyLiveUi(origin)) return;
      toast.success(t`Reconnected ${ph({ name: server.name })}`);
    },
    onError: (error: Error, _server, origin) => {
      if (!canApplyLiveUi(origin)) return;
      toast.error(t`Reconnect failed`, { description: error.message });
    },
  });
  const exportMarketplace = async () => {
    const origin = captureOrigin();
    setExporting(true);
    try {
      const archive = await repository.exportLocalMarketplace();
      if (!canApplyLiveUi(origin)) return;
      downloadBytes(archive, 'application/zip', 'private-local-marketplace.zip');
    } catch (error) {
      if (!canApplyLiveUi(origin)) return;
      toast.error(t`Could not export marketplace`, {
        description: error instanceof Error ? error.message : t`Try again`,
      });
    } finally {
      if (canApplyLiveUi(origin)) setExporting(false);
    }
  };

  return { exporting, exportMarketplace, invalidate, reconnect };
}
