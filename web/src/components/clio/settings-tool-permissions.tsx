import type { PluginEntry, StructuredError, ToolSetting, ToolSettings } from '@clio/core/v3';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDownIcon, ChevronRightIcon } from 'lucide-react';
import { useCallback, useDeferredValue, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useRepository } from '@/hooks/use-repository';
import { useSavedMcpServices } from '@/hooks/use-saved-mcp-services';
import { scrollParent, useSeenInView } from '@/hooks/use-seen-in-view';
import {
  isOperationalPlugin,
  useAgentPluginsSupported,
  useOperationalPluginIds,
  usePluginCatalog,
  usePluginMarketplaces,
} from '@/hooks/use-session-agent';
import { useSettingsBrandName } from '@/hooks/use-settings-agent-name';
import { connectionScope } from '@/lib/connection-scope';
import { isShippedPlugin } from '@/lib/extension-library-entries';
import { serviceEntryTitle } from '@/lib/mcp-service-presentation';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ListDetailLayout } from './primitives/detail-pane';
import { StateView } from './primitives/state-view';
import { ToolDetailPane } from './settings-tool-detail';
import { useToolSettingsEditor } from './settings-tools-editor';
import { OutcomeModeField, ToolFilterField } from './settings-tools-picker';
import { ToolSettingsTable, type ToolTableSection } from './settings-tools-table';
import { formatStructuredError } from './settings-tools-section';
import { plural, t, ph } from '@lingui/core/macro';

type ToolOriginGroup = 'clio' | 'marketplace' | 'external';

function toolCount(count: number): string {
  return plural(count, { one: '# tool', other: '# tools' });
}

function mcpServerCount(count: number): string {
  return plural(count, { one: '# MCP server', other: '# MCP servers' });
}

/** How long the tools read for this page stay cached once nothing shows them. */
const SECTION_CACHE_MS = 30_000;

/** Where a plugin's tools come from, without repeating a standalone server's own name. */
function originText(settings: ToolSettings, own = false): string[] {
  const servers = [
    ...new Set(settings.tools.filter((tool) => tool.server).map((tool) => tool.server)),
  ];
  const parts: string[] = [];
  if (!own && servers.length) parts.push(mcpServerCount(servers.length));
  if (settings.tools.some((tool) => tool.kind === 'script')) parts.push(t`Skill scripts`);
  return parts;
}

/** Plain unit summary for a mixed group of servers and plugins (never "sources"). */
function originUnitSummary(items: readonly ToolSource[]): string {
  const servers = items.filter((item) => item.own).length;
  const plugins = items.length - servers;
  if (servers > 0 && plugins > 0) {
    return `${mcpServerCount(servers)}, ${plural(plugins, {
      one: '# plugin',
      other: '# plugins',
    })}`;
  }
  if (servers > 0) return mcpServerCount(servers);
  return plural(plugins, { one: '# plugin', other: '# plugins' });
}

/**
 * Split leading structured error type/code prefixes (e.g.
 * "PrepareError: mcp_prepare_launcher_missing: 'foo' is not on PATH")
 * so the row leads with the plain sentence while keeping the full raw string
 * one click away under Technical details, without rewriting the text.
 */
function matches(text: string, term: string): boolean {
  return text.toLocaleLowerCase().includes(term);
}

/** One group of the table: an installed plugin, or one of the person's own MCP servers. */
interface ToolSource {
  id: string;
  origin: ToolOriginGroup;
  title: string;
  hint: string;
  /** What is known before its settings are read. */
  catalog: string;
  count: number;
  read: (signal: AbortSignal, options?: { refresh?: boolean }) => Promise<ToolSettings>;
  /** A person's or workspace's server; an agent that can't read it leaves it out. */
  own?: boolean;
  /** Known startup failure reported by the connector before /v1/settings/tools finishes. */
  connectorError?: StructuredError;
  connectorReason?: string;
}

function pluginSection(
  source: ToolSource,
  settings: ToolSettings,
  term: string,
  onRetry: () => void,
  onConnect: (connection: string, pluginRef: string) => void,
): ToolTableSection | undefined {
  const pluginHit = !term || matches(source.title, term) || matches(source.hint, term);
  const tools = pluginHit
    ? settings.tools
    : settings.tools.filter(
        (tool) =>
          matches(tool.name, term) || matches(tool.description, term) || matches(tool.server, term),
      );
  if (tools.length) {
    return {
      id: source.id,
      title: source.title,
      hint: source.hint,
      bulkLabel: t`All ${ph({ title: source.title })} tools`,
      bulkPhrase: t`all ${ph({ title: source.title })} tools`,
      meta: [
        ...originText(settings, source.own),
        tools.length < settings.tools.length
          ? plural(settings.tools.length, {
              one: `${ph({ shown: tools.length })} of # tool`,
              other: `${ph({ shown: tools.length })} of # tools`,
            })
          : toolCount(settings.tools.length),
      ],
      tools,
    };
  }
  const serverErrors = Object.entries(settings.server_errors ?? {});
  if (serverErrors.length && pluginHit) {
    const firstKey = serverErrors[0]?.[0];
    const structured = firstKey ? settings.server_error_details?.[firstKey] : undefined;
    const errorDetail = serverErrors.map(([, message]) => message).join(' ');
    const split = formatStructuredError(structured, errorDetail);
    if (structured?.code === 'connector_disabled') {
      const connectionName = structured.connection?.trim() || firstKey || source.id;
      const pluginName = structured.display_name?.trim() || source.title;
      const text = t`Enable ${ph({ plugin: pluginName })} in Extensions to use its tools.`;
      return {
        id: source.id,
        title: source.title,
        hint: source.hint,
        bulkLabel: t`All ${ph({ title: source.title })} tools`,
        bulkPhrase: t`all ${ph({ title: source.title })} tools`,
        tools: [],
        notice: {
          text,
          title: text,
          status: t`Not enabled`,
          tone: 'idle',
          action: {
            label: t`Open in Extensions`,
            onClick: () => onConnect(connectionName, source.id),
          },
        },
      };
    }
    if (structured?.code === 'connection_required') {
      const connectionName = structured.connection?.trim() || firstKey || source.id;
      const text = structured.connection?.trim()
        ? t`Add the “${ph({ connection: connectionName })}” connection in Extensions to use this plugin’s tools.`
        : split.text;
      return {
        id: source.id,
        title: source.title,
        hint: source.hint,
        bulkLabel: t`All ${ph({ title: source.title })} tools`,
        bulkPhrase: t`all ${ph({ title: source.title })} tools`,
        tools: [],
        notice: {
          text,
          title: text,
          status: t`Needs a connection`,
          tone: 'idle',
          action: {
            label: t`Connect`,
            onClick: () => onConnect(connectionName, source.id),
          },
        },
      };
    }
    return {
      id: source.id,
      title: source.title,
      hint: source.hint,
      bulkLabel: t`All ${ph({ title: source.title })} tools`,
      bulkPhrase: t`all ${ph({ title: source.title })} tools`,
      tools: [],
      notice: {
        text: split.text,
        title: split.technical ?? errorDetail,
        technical: split.technical,
        status: t`Couldn’t start`,
        tone: 'error',
        retry: onRetry,
      },
    };
  }
  if (settings.servers_not_loaded.length && pluginHit) {
    if (source.connectorError || source.connectorReason) {
      const split = formatStructuredError(source.connectorError, source.connectorReason);
      return {
        id: source.id,
        title: source.title,
        hint: source.hint,
        bulkLabel: t`All ${ph({ title: source.title })} tools`,
        bulkPhrase: t`all ${ph({ title: source.title })} tools`,
        tools: [],
        notice: {
          text: split.text,
          title: split.technical ?? source.connectorReason ?? split.text,
          technical: split.technical,
          status: t`Couldn’t start`,
          tone: 'error',
          retry: onRetry,
        },
      };
    }
    if (!source.own) {
      return {
        id: source.id,
        title: source.title,
        hint: source.hint,
        bulkLabel: t`All ${ph({ title: source.title })} tools`,
        bulkPhrase: t`all ${ph({ title: source.title })} tools`,
        tools: [],
        notice: {
          text: t`Tools appear once this server starts.`,
          title: t`Not started yet: ${ph({ servers: settings.servers_not_loaded.join(', ') })}.`,
          status: t`Starts when used`,
          tone: 'idle',
          action: {
            label: t`Load tools`,
            onClick: onRetry,
          },
        },
      };
    }
    return {
      id: source.id,
      title: source.title,
      hint: source.hint,
      bulkLabel: t`All ${ph({ title: source.title })} tools`,
      bulkPhrase: t`all ${ph({ title: source.title })} tools`,
      tools: [],
      notice: {
        text: t`No tools returned yet.`,
        title: t`No tools returned from ${ph({ servers: settings.servers_not_loaded.join(', ') })}.`,
        status: t`Unavailable`,
        tone: 'idle',
        retry: onRetry,
      },
    };
  }
  return undefined;
}

/** What the catalog already says about a plugin's tools, before its settings are read. */
function catalogMeta(plugin: PluginEntry): string {
  const parts: string[] = [];
  if (plugin.mcp_servers.length) parts.push(mcpServerCount(plugin.mcp_servers.length));
  if (plugin.tools.length) parts.push(toolCount(plugin.tools.length));
  return parts.join(', ');
}

/**
 * Settings › Tools and MCP servers › Tools: every tool the agent can call
 * (CLIO's own built-in tools, installed CLIO Marketplace plugins, and added
 * External MCP servers/plugins), grouped by origin with eager tools/list loading.
 */
export function ToolPermissionsSettings() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const brandName = useSettingsBrandName();
  const supported = useAgentPluginsSupported();
  const catalog = usePluginCatalog();
  const marketplaces = usePluginMarketplaces();
  const saved = useSavedMcpServices();
  const servers = useQuery({
    queryKey: queryKeys.key('mcp-servers', settings.endpoint, 'global'),
    queryFn: ({ signal }) => repository.mcpServers(undefined, signal),
    enabled: supported !== false,
  });
  const operationalIds = useOperationalPluginIds(supported === true);
  const [groupOpen, setGroupOpen] = useState<Record<ToolOriginGroup, boolean>>({
    clio: false,
    marketplace: false,
    external: true,
  });
  const toggleGroup = useCallback((group: ToolOriginGroup) => {
    setGroupOpen((current) => ({ ...current, [group]: !current[group] }));
  }, []);

  // List every tool the agent can actually call, grouped by origin metadata:
  // - CLIO: in-process built-in servers (source === 'builtin')
  // - CLIO Marketplace: installed shipped plugins with tools or MCP servers
  // - External: added external MCP servers and external installed plugins
  // Uninstalled catalog items are never in catalog.data.plugins.
  const sources = useMemo<ToolSource[]>(() => {
    const installedMarketplaces = marketplaces.data ?? [];
    const activeServers = servers.data ?? [];
    const savedByName = new Map((saved.data ?? []).map((service) => [service.name, service]));
    const plugins = (catalog.data?.plugins ?? []).filter(
      (plugin) => plugin.tools.length > 0 || plugin.mcp_servers.length > 0,
    );
    const coveredServers = new Set(plugins.flatMap((plugin) => plugin.mcp_servers));
    const pluginToolNames = plugins.flatMap((plugin) => plugin.tools);
    const extraServerNames = new Set<string>();
    const result: ToolSource[] = [];

    for (const server of activeServers) {
      const savedService = savedByName.get(server.name);
      const isBuiltin =
        !savedService && (server.source === 'builtin' || server.transport === 'in_process');
      const coveredByPluginTools =
        isBuiltin && pluginToolNames.some((toolName) => toolName.startsWith(`${server.name}_`));
      if (coveredServers.has(server.name) || coveredByPluginTools || extraServerNames.has(server.name))
        continue;
      extraServerNames.add(server.name);
      result.push({
        id: `server:${server.name}`,
        origin: isBuiltin ? 'clio' : 'external',
        title: serviceEntryTitle({ name: server.name, server, saved: savedService }),
        hint: server.name,
        catalog: t`MCP server`,
        count: server.tools_count,
        read: (signal, options) => repository.serverToolSettings(server.name, signal, options),
        own: true,
      });
    }
    for (const service of saved.data ?? []) {
      if (coveredServers.has(service.name) || extraServerNames.has(service.name)) continue;
      extraServerNames.add(service.name);
      result.push({
        id: `server:${service.name}`,
        origin: 'external',
        title: serviceEntryTitle({ name: service.name, saved: service }),
        hint: service.name,
        catalog: t`MCP server`,
        count: 0,
        read: (signal, options) => repository.serverToolSettings(service.name, signal, options),
        own: true,
      });
    }
    for (const plugin of plugins) {
      const shipped = isShippedPlugin(plugin, installedMarketplaces);
      const operational = shipped && isOperationalPlugin(plugin, operationalIds);
      const connectorError =
        plugin.connector?.status === 'unreachable'
          ? plugin.connector.error ?? undefined
          : undefined;
      const connectorReason =
        plugin.connector?.status === 'unreachable'
          ? plugin.connector.reason || undefined
          : undefined;
      result.push({
        id: plugin.ref,
        origin: !shipped ? 'external' : operational ? 'clio' : 'marketplace',
        title: plugin.title || plugin.connector?.name || plugin.id,
        hint: plugin.description || plugin.ref,
        catalog: catalogMeta(plugin),
        count: plugin.tools.length,
        read: (signal, options) => repository.toolSettings(plugin.ref, signal, options),
        connectorError,
        connectorReason,
      });
    }
    return result;
  }, [
    catalog.data?.plugins,
    marketplaces.data,
    operationalIds,
    repository,
    saved.data,
    servers.data,
  ]);
  const editor = useToolSettingsEditor();
  const [filter, setFilter] = useState('');
  const [mode, setMode] = useState('');
  // The field answers each key at once; the table, its reads and the layout key follow.
  const term = useDeferredValue(filter).trim().toLocaleLowerCase();
  const container = useRef<HTMLDivElement>(null);
  const isGroupVisible = useCallback(
    (origin: ToolOriginGroup) => Boolean(term) || groupOpen[origin],
    [groupOpen, term],
  );
  // Groups (`data-tool-group`) are replaced when the sources, expanded origin groups, or filter change.
  const seen = useSeenInView(
    container,
    'data-tool-group',
    `${sources.map((source) => source.id).join('\n')}\n${groupOpen.clio}:${groupOpen.marketplace}:${groupOpen.external}\n${term}`,
  );
  const results = useQueries({
    queries: sources.map((source) => ({
      queryKey: ['tool-settings', scope, source.id],
      queryFn: ({ signal }: { signal: AbortSignal }) => source.read(signal),
      enabled:
        isGroupVisible(source.origin) &&
        (source.origin !== 'marketplace' ||
          seen.has(source.id) ||
          (Boolean(term) && (matches(source.title, term) || matches(source.hint, term)))),
      // Every plugin's tool list is the heaviest cache in Settings; leaving Tools lets it go.
      gcTime: SECTION_CACHE_MS,
      retry: false,
    })),
  });
  const location = useLocation();
  const navigate = useNavigate();
  const openConnectionInExtensions = useCallback(
    (connection: string, pluginRef: string) => {
      const existing =
        location.state && typeof location.state === 'object' ? location.state : {};
      void navigate(
        {
          pathname: location.pathname.replace(/[^/]+$/, 'plugins'),
          search: location.search,
          hash: location.hash,
        },
        {
          state: {
            ...existing,
            selectConnection: connection,
            selectPluginRef: pluginRef,
          },
        },
      );
    },
    [location.hash, location.pathname, location.search, location.state, navigate],
  );
  const retrySource = useCallback(
    (source: ToolSource) => {
      const key = ['tool-settings', scope, source.id];
      void queryClient.fetchQuery({
        queryKey: key,
        queryFn: ({ signal }) => source.read(signal, { refresh: true }),
        staleTime: 0,
      });
    },
    [queryClient, scope],
  );
  const loaded = results.flatMap((result) => (result.data ? [result.data] : []));
  const modes = loaded[0]?.approval_modes ?? ['ask'];
  const shown = mode && modes.includes(mode) ? mode : (modes[0] ?? 'ask');
  const sectionsByOrigin = useMemo(() => {
    const grouped: Record<ToolOriginGroup, ToolTableSection[]> = {
      clio: [],
      marketplace: [],
      external: [],
    };
    sources.forEach((source, index) => {
      const result = results[index];
      const bucket = grouped[source.origin];
      if (!isGroupVisible(source.origin)) return;
      if (result && !result.data && !result.error) {
        if (term && !matches(source.title, term) && !matches(source.hint, term)) return;
        if (source.connectorError || source.connectorReason) {
          const split = formatStructuredError(source.connectorError, source.connectorReason);
          bucket.push({
            id: source.id,
            title: source.title,
            hint: source.hint,
            bulkLabel: t`All ${ph({ title: source.title })} tools`,
            bulkPhrase: t`all ${ph({ title: source.title })} tools`,
            tools: [],
            notice: {
              text: split.text,
              title: split.technical ?? source.connectorReason ?? split.text,
              technical: split.technical,
              status: t`Couldn’t start`,
              tone: 'error',
              retry: () => retrySource(source),
            },
          });
          return;
        }
        const fetching = result.fetchStatus === 'fetching';
        bucket.push({
          id: source.id,
          title: source.title,
          hint: source.hint,
          bulkLabel: t`All ${ph({ title: source.title })} tools`,
          bulkPhrase: t`all ${ph({ title: source.title })} tools`,
          tools: [],
          notice: fetching
            ? { text: source.catalog, status: t`Loading`, tone: 'running' }
            : { text: source.catalog, status: t`Not loaded yet`, tone: 'idle' },
          reserveRows: source.count,
        });
        return;
      }
      if (result?.error) {
        if (term && !matches(source.title, term) && !matches(source.hint, term)) return;
        bucket.push({
          id: source.id,
          title: source.title,
          hint: source.hint,
          bulkLabel: t`All ${ph({ title: source.title })} tools`,
          bulkPhrase: t`all ${ph({ title: source.title })} tools`,
          tools: [],
          notice: {
            text: result.error.message || t`Tool settings couldn’t be loaded.`,
            title: result.error.message,
            status: t`Couldn’t load`,
            tone: 'error',
            retry: () => retrySource(source),
          },
        });
        return;
      }
      if (!result?.data) return;
      if (result.fetchStatus === 'fetching' && !result.data.tools.length) {
        if (term && !matches(source.title, term) && !matches(source.hint, term)) return;
        bucket.push({
          id: source.id,
          title: source.title,
          hint: source.hint,
          bulkLabel: t`All ${ph({ title: source.title })} tools`,
          bulkPhrase: t`all ${ph({ title: source.title })} tools`,
          tools: [],
          notice: {
            text: source.catalog,
            status: t`Loading`,
            tone: 'running',
          },
          reserveRows: source.count,
        });
        return;
      }
      const section = pluginSection(
        source,
        result.data,
        term,
        () => retrySource(source),
        openConnectionInExtensions,
      );
      if (section) bucket.push(section);
    });
    return grouped;
  }, [isGroupVisible, openConnectionInExtensions, results, retrySource, sources, term]);
  const countsByOrigin = useMemo(
    () => ({
      clio: sources.filter((source) => source.origin === 'clio').length,
      marketplace: sources.filter((source) => source.origin === 'marketplace').length,
      external: sources.filter((source) => source.origin === 'external').length,
    }),
    [sources],
  );
  const allSections = [
    ...sectionsByOrigin.clio,
    ...sectionsByOrigin.marketplace,
    ...sectionsByOrigin.external,
  ];
  const anySources = sources.length > 0;

  // A tool's details beside the table. Under 40rem the pane replaces the table, which
  // loses its scroll; closing returns to the same row.
  const [open, setOpen] = useState<string>();
  const back = useRef<{ name: string; scroll: number } | null>(null);
  const onOpenTool = useCallback((tool: ToolSetting) => {
    const scroller = container.current ? scrollParent(container.current) : null;
    back.current = { name: tool.name, scroll: scroller?.scrollTop ?? 0 };
    setOpen(tool.name);
  }, []);
  const onCloseTool = useCallback(() => {
    const returning = back.current;
    back.current = null;
    setOpen(undefined);
    if (!returning) return;
    // Under 40rem the table remounts and its window fills in a few frames later.
    let frames = 20;
    let scrolled = false;
    const focusRow = () => {
      const element = container.current;
      if (element && !scrolled) {
        scrolled = true;
        const scroller = scrollParent(element);
        const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
        if (scroller && element.clientWidth < 48 * rem) scroller.scrollTop = returning.scroll;
      }
      const name = element?.querySelector<HTMLElement>(
        `[data-tool="${CSS.escape(returning.name)}"] [data-tool-open]`,
      );
      if (name) name.focus({ preventScroll: true });
      else if (--frames > 0) requestAnimationFrame(focusRow);
    };
    requestAnimationFrame(focusRow);
  }, []);
  let detail: { tool: ToolSetting; origin?: string } | undefined;
  if (open) {
    for (const [index, source] of sources.entries()) {
      const tool = results[index]?.data?.tools.find((item) => item.name === open);
      if (!tool) continue;
      detail = {
        tool,
        origin: source.own
          ? t`${ph({ title: source.title })} server`
          : tool.server
            ? t`${ph({ server: tool.server })} server, from ${ph({ title: source.title })}`
            : source.title,
      };
      break;
    }
  }
  let body;
  // Filtering and outcome modes only mean something once there are tools.
  let toolbar = false;
  if (supported === false) {
    body = (
      <StateView
        kind="unavailable"
        size="row"
        title={t`This service doesn’t offer plugin tools.`}
      />
    );
  } else if (catalog.error || servers.error) {
    const loadError = catalog.error ?? servers.error;
    body = (
      <div title={loadError?.message}>
        <StateView
          action={{
            label: t`Retry`,
            onClick: () => {
              if (catalog.error) void catalog.refetch();
              if (servers.error) void servers.refetch();
            },
          }}
          kind="error"
          size="row"
          title={t`Plugin tools couldn’t be loaded.`}
        />
      </div>
    );
  } else if (catalog.isPending || servers.isPending) {
    body = <StateView kind="loading" size="row" title={t`Loading plugin tools…`} />;
  } else if (term && !allSections.length && results.some((result) => result.isPending)) {
    toolbar = true;
    body = <StateView kind="loading" size="row" title={t`Searching plugin tools…`} />;
  } else if (!anySources) {
    body = (
      <StateView
        kind="empty"
        size="row"
        title={t`No plugin tools yet. Extensions that bring tools list them here.`}
      />
    );
  } else if (term && !allSections.length) {
    toolbar = true;
    body = (
      <StateView
        action={{ label: t`Clear filter`, onClick: () => setFilter('') }}
        kind="empty"
        size="row"
        title={t`No tools match “${ph({ filter: filter.trim() })}”.`}
      />
    );
  } else {
    toolbar = true;
    const clioSources = sources.filter((source) => source.origin === 'clio');
    const clioSummary = originUnitSummary(clioSources);
    const clioHeading = t`${ph({ brand: brandName })} (${ph({ count: clioSummary })})`;
    const externalSources = sources.filter((source) => source.origin === 'external');
    const externalSummary = originUnitSummary(externalSources);
    const externalHeading =
      externalSources.length > 0
        ? t`External (${ph({ count: externalSummary })})`
        : t`External (0)`;
    const originGroups: {
      id: ToolOriginGroup;
      heading: string;
      count: number;
      sections: ToolTableSection[];
      emptyText?: string;
    }[] = [
      {
        id: 'clio',
        heading: clioHeading,
        count: countsByOrigin.clio,
        sections: sectionsByOrigin.clio,
      },
      {
        id: 'marketplace',
        heading: plural(countsByOrigin.marketplace, {
          one: 'Optional (# plugin with tools)',
          other: 'Optional (# plugins with tools)',
        }),
        count: countsByOrigin.marketplace,
        sections: sectionsByOrigin.marketplace,
      },
      {
        id: 'external',
        heading: externalHeading,
        count: countsByOrigin.external,
        sections: sectionsByOrigin.external,
        emptyText: t`No external MCP servers or plugins added yet.`,
      },
    ];
    const visibleGroups = originGroups.filter((group) => {
      if (term) return group.sections.length > 0;
      if (group.id === 'external') return true;
      return group.count > 0;
    });
    body = (
      <div className="space-y-4">
        {visibleGroups.map((group) => {
          const expanded = isGroupVisible(group.id);
          return (
            <section data-slot={`tools-origin-${group.id}`} key={group.id}>
              <button
                aria-expanded={expanded}
                className="mb-1.5 flex w-full cursor-pointer items-center gap-1.5 rounded-sm px-1 py-1 text-left text-meta font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => toggleGroup(group.id)}
                type="button"
              >
                {expanded ? (
                  <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0" />
                ) : (
                  <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
                )}
                <span>{group.heading}</span>
              </button>
              {expanded ? (
                group.sections.length ? (
                  <ToolSettingsTable
                    editor={editor}
                    label={group.heading}
                    mode={shown}
                    onOpenTool={onOpenTool}
                    openTool={detail?.tool.name}
                    sections={group.sections}
                  />
                ) : group.emptyText ? (
                  <p className="px-2 py-2 text-xs text-muted-foreground">{group.emptyText}</p>
                ) : null
              ) : null}
            </section>
          );
        })}
      </div>
    );
  }
  const list = (
    <div className="@container/page grid min-w-0 grid-cols-1 gap-3">
      {toolbar ? (
        <div className="flex min-w-0 items-center gap-x-4 gap-y-2 @max-[36rem]/page:flex-wrap">
          <ToolFilterField
            className="w-[min(22.5rem,45%)] shrink @max-[36rem]/page:w-full"
            onChange={setFilter}
            value={filter}
          />
          <span className="flex-1 @max-[36rem]/page:hidden" />
          <OutcomeModeField modes={modes} onChange={setMode} value={shown} />
        </div>
      ) : null}
      {body}
    </div>
  );
  return (
    <div className="min-w-0" data-slot="tool-permissions" ref={container}>
      <ListDetailLayout
        detail={
          detail ? (
            <ToolDetailPane
              busy={editor.busy.has(detail.tool.name)}
              editor={editor}
              mode={shown}
              onClose={onCloseTool}
              origin={detail.origin}
              status={editor.status[detail.tool.name]}
              tool={detail.tool}
            />
          ) : undefined
        }
        list={list}
        narrowBehavior="overlay"
        onCloseDetail={onCloseTool}
      />
    </div>
  );
}
