import type { PluginEntry, ToolSettings } from '@clio/core/v3';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { useRepository } from '@/hooks/use-repository';
import { usePluginCatalog } from '@/hooks/use-session-agent';
import { connectionScope } from '@/lib/connection-scope';
import type { McpServiceEntry } from '@/lib/mcp-service-entries';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ToolSettingsBody } from './plugin-tool-settings';
import { StateView } from './primitives/state-view';
import { splitErrorNotice } from './settings-tools-section';
import { t, ph } from '@lingui/core/macro';

/** Where one MCP server's tool settings are read from. */
type McpToolSource =
  /** A plugin's server, or a bundled one whose tools a plugin provides. */
  | { kind: 'plugin'; ref: string; plugin: string; server?: string; names?: readonly string[] }
  /** A person's or workspace's own server, read by its name. */
  | { kind: 'server'; name: string };

function mcpToolSource(entry: McpServiceEntry, plugins: readonly PluginEntry[]): McpToolSource {
  const server = entry.server;
  if (server?.source === 'plugin' && server.plugin) {
    const plugin =
      plugins.find((item) => item.id === server.plugin && item.mcp_servers.includes(server.name)) ??
      plugins.find((item) => item.id === server.plugin);
    if (plugin) return { kind: 'plugin', ref: plugin.ref, plugin: plugin.id, server: server.name };
  }
  if (server?.transport === 'in_process' && server.tools.length) {
    const names = server.tools;
    const plugin = plugins.find((item) => names.every((name) => item.tools.includes(name)));
    if (plugin) return { kind: 'plugin', ref: plugin.ref, plugin: plugin.id, names };
  }
  return { kind: 'server', name: entry.saved?.name ?? server?.name ?? entry.name };
}

function serverShare(data: ToolSettings, source: McpToolSource): ToolSettings {
  if (source.kind !== 'plugin') return data;
  if (source.names) {
    const names = new Set(source.names);
    return {
      ...data,
      tools: data.tools.filter((tool) => names.has(tool.name)),
      servers_not_loaded: [],
    };
  }
  const server = source.server;
  return {
    ...data,
    tools: data.tools.filter((tool) => tool.server === server),
    servers_not_loaded: data.servers_not_loaded.filter((name) => name === server),
  };
}

/**
 * One MCP server's tools with the same rows as the Tools page: permission, I/O and
 * what a call does, each opening its details. An agent that can't report them for
 * this server keeps the plain list (`fallback`).
 */
export function McpServerToolSettings({
  entry,
  title,
  fallback,
}: {
  entry: McpServiceEntry;
  title: string;
  fallback: ReactNode;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const plugins = usePluginCatalog();
  const [retrying, setRetrying] = useState(false);
  const [showTechnical, setShowTechnical] = useState(false);
  const waiting = plugins.isPending && plugins.fetchStatus !== 'idle';
  const source = waiting ? undefined : mcpToolSource(entry, plugins.data?.plugins ?? []);
  const queryKey = [
    'tool-settings',
    scope,
    source?.kind === 'plugin' ? source.ref : `server:${source?.name ?? ''}`,
  ] as const;
  const view = useQuery({
    enabled: Boolean(source),
    queryKey,
    queryFn: ({ signal }) =>
      source!.kind === 'plugin'
        ? repository.toolSettings(source!.ref, signal)
        : repository.serverToolSettings(source!.name, signal),
    // Never hang on Loading tool settings… retrying a failing server probe.
    retry: false,
  });
  const data = view.data && source ? serverShare(view.data, source) : undefined;
  const retryProbe = async () => {
    if (!source) return;
    setRetrying(true);
    try {
      const fresh =
        source.kind === 'plugin'
          ? await repository.toolSettings(source.ref, undefined, { refresh: true })
          : await repository.serverToolSettings(source.name, undefined, { refresh: true });
      queryClient.setQueryData(queryKey, fresh);
    } catch {
      void view.refetch();
    } finally {
      setRetrying(false);
    }
  };
  if (!source || view.isPending)
    return <StateView kind="loading" size="row" title={t`Loading tool settings…`} />;
  if (view.error) {
    const parsed = splitErrorNotice(view.error.message);
    if (source.kind === 'plugin') {
      return (
        <div className="grid min-w-0 gap-2">
          <StateView
            action={{ label: t`Retry`, onClick: () => void retryProbe() }}
            detail={parsed.text}
            kind="error"
            size="row"
            title={t`Couldn’t start`}
            wrapDetail
          />
          {parsed.technical ? (
            <div className="grid min-w-0 gap-1">
              <Button
                className="justify-self-start px-0 text-xs text-muted-foreground"
                onClick={() => setShowTechnical((value) => !value)}
                size="compact"
                variant="ghost"
              >
                {showTechnical ? t`Hide technical details` : t`Technical details`}
              </Button>
              {showTechnical ? (
                <pre className="overflow-x-auto rounded-md border border-border/70 bg-muted/40 p-2 font-mono text-xs break-all whitespace-pre-wrap text-muted-foreground">
                  {parsed.technical}
                </pre>
              ) : null}
            </div>
          ) : null}
        </div>
      );
    }
    return (
      <div className="grid min-w-0 gap-1">
        <p className="truncate text-xs text-faint" title={view.error.message}>
          {t`This agent doesn’t report permission and caller settings for this server’s tools.`}
        </p>
        {fallback}
      </div>
    );
  }
  const serverErrors = Object.values(data?.server_errors ?? {}).filter(Boolean);
  if (data && !data.tools.length && serverErrors.length > 0) {
    const parsed = splitErrorNotice(serverErrors.join('; '));
    return (
      <div className="grid min-w-0 gap-2">
        <StateView
          action={{ label: retrying ? t`Retrying…` : t`Retry`, onClick: () => void retryProbe() }}
          detail={parsed.text}
          kind="error"
          size="row"
          title={t`Couldn’t start`}
          wrapDetail
        />
        {parsed.technical ? (
          <div className="grid min-w-0 gap-1">
            <Button
              className="justify-self-start px-0 text-xs text-muted-foreground"
              onClick={() => setShowTechnical((value) => !value)}
              size="compact"
              variant="ghost"
            >
              {showTechnical ? t`Hide technical details` : t`Technical details`}
            </Button>
            {showTechnical ? (
              <pre className="overflow-x-auto rounded-md border border-border/70 bg-muted/40 p-2 font-mono text-xs break-all whitespace-pre-wrap text-muted-foreground">
                {parsed.technical}
              </pre>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }
  if (!data || (!data.tools.length && !data.servers_not_loaded.length)) return fallback;
  return (
    <ToolSettingsBody
      backLabel={t`All tools`}
      data={data}
      emptyTitle={t`This server reported no tools.`}
      label={t`Tools of ${title}`}
      origin={() =>
        source.kind === 'plugin'
          ? t`${title} server, from ${ph({ plugin: source.plugin })}`
          : t`${title} server`
      }
    />
  );
}
