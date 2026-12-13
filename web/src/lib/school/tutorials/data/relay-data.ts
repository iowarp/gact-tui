import {
  PROTOCOL_VERSION,
  type A2UISurface,
  type McpServerDefinition,
  type PluginPage,
  type SavedMcpService,
} from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import { dispatchPluginTabFrame } from '@/lib/a2ui/plugin-tab-store';
import {
  BASIC_CATALOG_ROW,
  CLIO_WORKSPACE_CATALOG_ROW,
} from '@/test-fixtures/a2ui/v0_9_1/fixtures';
import { PracticeTransport } from '../../practice/practice-transport';
import { createPracticeRepository } from '../../practice/practice-repository';
import computeFixture from './relay-compute-page.json';

const BASIC_A2UI_CATALOG_ID = BASIC_CATALOG_ROW.catalogId;

export const PRACTICE_RELAY_PAGE_ID = 'clio-relay/compute';
export const PRACTICE_RELAY_CONTEXT_SESSION_ID = 'practice-relay-ctx';

export const PRACTICE_RELAY_PAGE: PluginPage = {
  id: PRACTICE_RELAY_PAGE_ID,
  plugin: 'clio-relay',
  plugin_title: /* i18n-ignore: sample plugin fixture */ 'Relay',
  title: /* i18n-ignore: sample plugin fixture */ 'Compute',
  icon: 'server',
  server: 'lab-relay',
  resource: 'ui://relay/compute',
  available: true,
  reason: '',
  detail: /* i18n-ignore: sample plugin fixture */ 'Manage compute sites and queued jobs through lab-relay.',
  page: 'compute',
  placement: 'sidebar',
  context_session_id: PRACTICE_RELAY_CONTEXT_SESSION_ID,
};

function buildSurface(revision: number, refreshed: boolean): A2UISurface {
  const data = refreshed ? computeFixture.refreshedData : computeFixture.initialData;
  const surfaceId = computeFixture.surfaceId;
  return {
    id: surfaceId,
    session_id: PRACTICE_RELAY_CONTEXT_SESSION_ID,
    catalog_id: BASIC_A2UI_CATALOG_ID,
    protocol_version: '0.9.1',
    state: 'ready',
    revision,
    part_id: 'practice-relay-part-1',
    messages: [
      {
        version: 'v0.9.1',
        createSurface: { surfaceId, catalogId: BASIC_A2UI_CATALOG_ID },
      },
      {
        version: 'v0.9.1',
        updateDataModel: { surfaceId, path: '/', value: data },
      },
      {
        version: 'v0.9.1',
        updateComponents: { surfaceId, components: computeFixture.components },
      },
    ],
  };
}

export function createRelayPractice(onEvent: (name: string) => void) {
  let servers: McpServerDefinition[] = [];
  let savedServices: SavedMcpService[] = [];
  let revision = 1;
  let refreshed = false;

  const addRemoteServer = (name: string, url: string) => {
    const id = `mcp-${name}`;
    const server: McpServerDefinition = {
      id,
      name,
      transport: 'http',
      status: 'ready',
      tools_count: 6,
      tools: ['list_sites', 'submit_job', 'job_status'],
      source: 'user',
      enabled: true,
      spec: { url },
    };
    const saved: SavedMcpService = {
      name,
      label: name,
      transport: 'http',
      always_load: false,
      spec: { url, authentication: 'auto' },
    };
    servers = [...servers.filter((s) => s.name !== name), server];
    savedServices = [...savedServices.filter((s) => s.name !== name), saved];
    onEvent('remote-added');
    return { server, saved };
  };

  const transport = new PracticeTransport([
    {
      method: 'GET',
      pattern: '/v1/capabilities',
      handle: () => ({
        gact_versions: ['v3'],
        a2ui_versions: ['v0.9'],
        replay: { supported: false },
        capabilities: {
          x_clio_agent_plugins: true,
          x_clio_extension_library: true,
        },
        degradations: [],
        model_catalog: {
          source: 'server',
          observed_at: '2026-10-01T09:00:00Z',
          stale: false,
        },
      }),
    },
    {
      method: 'GET',
      pattern: '/v1/mcp/servers',
      handle: () => ({ servers }),
    },
    {
      method: 'GET',
      pattern: '/v1/mcp/configuration',
      handle: () => ({ servers: savedServices }),
    },
    {
      method: 'GET',
      pattern: '/v1/extensions/connectors',
      handle: () => ({ connectors: [] }),
    },
    {
      method: 'GET',
      pattern: '/v1/extensions',
      handle: () => ({ extensions: [], catalogs: [] }),
    },
    {
      method: 'GET',
      pattern: '/v1/tools',
      handle: () => ({ tools: [] }),
    },
    {
      method: 'GET',
      pattern: /^\/v1\/sessions\/[^/]+\/a2ui\/catalogs$/u,
      handle: () => ({ catalogs: [CLIO_WORKSPACE_CATALOG_ROW, BASIC_CATALOG_ROW] }),
    },
    {
      method: 'GET',
      pattern: /^\/v1\/sessions\/[^/]+\/a2ui\/capabilities$/u,
      handle: () => ({
        agent: {
          'v0.9': {
            supportedCatalogIds: [
              CLIO_WORKSPACE_CATALOG_ROW.catalogId,
              BASIC_CATALOG_ROW.catalogId,
            ],
          },
        },
        client: null,
        selection: null,
      }),
    },
    {
      method: 'GET',
      pattern: /^\/v1\/sessions\/[^/]+\/interactions$/u,
      handle: () => ({ interactions: [] }),
    },
    {
      method: 'GET',
      pattern: '/v1/connectors',
      handle: () => ({ connectors: [] }),
    },
    {
      method: 'POST',
      pattern: '/v1/connectors',
      handle: (request) => {
        const input = (request.body ?? {}) as { name?: string; url?: string };
        const name = (input.name ?? 'lab-relay').trim() || 'lab-relay';
        const url = (input.url ?? 'https://relay.example.edu/mcp').trim();
        addRemoteServer(name, url);
        return {
          id: name,
          name,
          description: '',
          logo_url: null,
          logo_dark_url: null,
          source: 'custom',
          enabled: true,
          transport: 'http',
          tool_count: 6,
          needs: [],
          state: { status: 'ready', needs: [], reason: null, error: null },
        };
      },
    },
    {
      method: 'POST',
      pattern: '/v1/extensions/connectors',
      handle: (request) => {
        const input = (request.body ?? {}) as { name?: string; url?: string };
        const name = (input.name ?? 'lab-relay').trim() || 'lab-relay';
        const url = (input.url ?? 'https://relay.example.edu/mcp').trim();
        addRemoteServer(name, url);
        return {
          id: `connector:${name}`,
          name,
          title: name,
          kind: 'connector',
          source: 'user',
          enabled: true,
          url,
          transport: 'http',
          tools_count: 6,
          needs: [],
          state: { status: 'ready' },
        };
      },
    },
    {
      method: 'PUT',
      pattern: /^\/v1\/mcp\/configuration\/([^/]+)$/u,
      handle: (request, match) => {
        const input = (request.body ?? {}) as { url?: string };
        const name = decodeURIComponent(match?.[1] ?? 'lab-relay');
        const url = (input.url ?? 'https://relay.example.edu/mcp').trim();
        addRemoteServer(name, url);
        return {
          name,
          configured: true,
          scope: 'user',
          status: 'ready',
          transport: 'http',
          tools_count: 6,
          tools: ['list_sites', 'submit_job', 'job_status'],
          tool_details: [],
          spec: { url, authentication: 'auto' },
          retryable: false,
        };
      },
    },
    {
      method: 'POST',
      pattern: /^\/v1\/mcp\/servers\/([^/]+)\/reconnect$/u,
      handle: (_request, match) => ({
        id: decodeURIComponent(match?.[1] ?? ''),
        status: 'ready',
        tools_count: 6,
      }),
    },
    {
      method: 'DELETE',
      pattern: /^\/v1\/mcp\/servers\/([^/]+)$/u,
      handle: (_request, match) => {
        const id = decodeURIComponent(match?.[1] ?? '');
        servers = servers.filter((s) => s.id !== id);
        return { deleted: true };
      },
    },
    {
      method: 'DELETE',
      pattern: /^\/v1\/mcp\/configuration\/([^/]+)$/u,
      handle: (_request, match) => {
        const name = decodeURIComponent(match?.[1] ?? '');
        savedServices = savedServices.filter((s) => s.name !== name);
        servers = servers.filter((s) => s.name !== name);
        return {
          name,
          configured: false,
          scope: 'user',
          status: 'ready',
          tools_count: 0,
          tools: [],
          tool_details: [],
          retryable: false,
          removed: true,
        };
      },
    },
    {
      method: 'GET',
      pattern: '/v1/plugin-pages',
      handle: () => ({ pages: [PRACTICE_RELAY_PAGE] }),
    },
    {
      method: 'POST',
      pattern: /^\/v1\/plugin-pages\/[^/]+\/[^/]+\/open$/u,
      handle: () => ({
        page: PRACTICE_RELAY_PAGE,
        context_session_id: PRACTICE_RELAY_CONTEXT_SESSION_ID,
        surfaces: [buildSurface(revision, refreshed)],
        revision,
      }),
    },
    {
      method: 'GET',
      pattern: /^\/v1\/plugin-pages\/[^/]+\/[^/]+\/status$/u,
      handle: () => ({
        state: 'ready',
        steps: [],
      }),
    },
    {
      method: 'POST',
      pattern: /^\/v1\/plugin-pages\/[^/]+\/[^/]+\/actions$/u,
      handle: () => {
        refreshed = true;
        revision += 1;
        const surface = buildSurface(revision, refreshed);
        dispatchPluginTabFrame(
          {
            eventName: 'plugin_page.surface.upserted',
            data: {
              protocol_version: PROTOCOL_VERSION,
              type: 'plugin_page.surface.upserted',
              occurred_at: new Date().toISOString(),
              scope: {
                connection_id: 'practice',
                session_id: PRACTICE_RELAY_CONTEXT_SESSION_ID,
              },
              entity_id: PRACTICE_RELAY_PAGE_ID,
              entity_revision: revision,
              payload: {
                page_id: PRACTICE_RELAY_PAGE_ID,
                revision,
                surface,
              },
            },
          },
          PRACTICE_RELAY_CONTEXT_SESSION_ID,
        );
        onEvent('page-action');
        return {
          status: 'ok',
          outcome: 'applied',
          surface_ids: [computeFixture.surfaceId],
          toast: {
            message: t`Site status refreshed — 2 sites healthy.`,
            tone: 'positive',
          },
        };
      },
    },
  ]);

  const ensureRemoteAdded = () => {
    if (servers.some((s) => s.name === 'lab-relay')) return;
    addRemoteServer('lab-relay', 'https://relay.example.edu/mcp');
  };

  const ensurePageRefreshed = () => {
    ensureRemoteAdded();
    if (refreshed) return;
    refreshed = true;
    revision += 1;
  };

  return {
    repository: createPracticeRepository(transport),
    page: PRACTICE_RELAY_PAGE,
    ensureRemoteAdded,
    ensurePageRefreshed,
  };
}
