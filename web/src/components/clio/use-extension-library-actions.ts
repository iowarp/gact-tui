import type { McpServerDefinition } from '@clio/core/v3';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { useRepository } from '@/hooks/use-repository';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { downloadBytes } from './surface-export';
import { ph, t } from '@lingui/core/macro';

/** The extension library's writes: refresh after a change, reconnect an MCP server, export the private marketplace. */
export function useExtensionLibraryActions() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const client = useQueryClient();
  const [exporting, setExporting] = useState(false);

  const invalidate = () =>
    Promise.all(
      (
        [
          'connectors',
          'plugins',
          'plugin-marketplaces',
          'agents',
          'agent-resolution',
          'session-agent',
          'mcp-configurations',
          'mcp-servers',
          'tools',
        ] as const
      ).map((key) => client.invalidateQueries({ queryKey: queryKeys.key(key, settings.endpoint) })),
    );
  const reconnect = useMutation({
    mutationFn: (server: McpServerDefinition) => repository.reconnectMcpServer(server.id),
    onSuccess: async (_value, server) => {
      await client.invalidateQueries({ queryKey: queryKeys.key('mcp-servers', settings.endpoint) });
      toast.success(t`Reconnected ${ph({ name: server.name })}`);
    },
    onError: (error: Error) => toast.error(t`Reconnect failed`, { description: error.message }),
  });
  const exportMarketplace = async () => {
    setExporting(true);
    try {
      downloadBytes(
        await repository.exportLocalMarketplace(),
        'application/zip',
        'private-local-marketplace.zip',
      );
    } catch (error) {
      toast.error(t`Could not export marketplace`, {
        description: error instanceof Error ? error.message : t`Try again`,
      });
    } finally {
      setExporting(false);
    }
  };

  return { exporting, exportMarketplace, invalidate, reconnect };
}
