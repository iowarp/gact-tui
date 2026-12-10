import type { PluginMarketplace } from '@clio/core/v3';
import { PracticeTransport } from '@/lib/school/practice/practice-transport';
import { SCHOOL_OFFER_CONNECTOR, schoolOfferConnectorRow } from './offer';

const LOCAL_MARKETPLACE: PluginMarketplace = {
  name: 'local',
  source: '',
  ref: '',
  pinned: false,
  commit: '',
  floor_commit: '',
  min_clio_version: '',
  format: 'clio',
  trusted: true,
  trust_reason: '',
  default: true,
  parent: '',
  installed_at: '2026-10-01T09:00:00Z',
  diagnostics: [],
};

export function createMarketplacePractice(emit: (event: string) => void) {
  let marketplaces: PluginMarketplace[] = [LOCAL_MARKETPLACE];
  let earthTrusted = false;
  let geoEnabled = false;

  const ensureMarketplaceInstalled = () => {
    if (marketplaces.some((m) => m.name === 'earth-plugins')) return;
    marketplaces = [
      ...marketplaces,
      {
        name: 'earth-plugins',
        source: 'https://github.com/earth-lab/clio-earth-plugins',
        ref: 'main',
        pinned: false,
        commit: 'a1b2c3d4',
        floor_commit: '',
        min_clio_version: '',
        format: 'clio',
        trusted: earthTrusted,
        trust_reason: earthTrusted ? '' : 'third_party',
        default: false,
        parent: '',
        installed_at: '2026-10-01T09:01:00Z',
        diagnostics: [],
      },
    ];
  };

  const ensureMarketplaceTrusted = () => {
    ensureMarketplaceInstalled();
    earthTrusted = true;
    marketplaces = marketplaces.map((m) =>
      m.name === 'earth-plugins' ? { ...m, trusted: true, trust_reason: '' } : m,
    );
  };

  const ensureConnectorEnabled = () => {
    ensureMarketplaceTrusted();
    geoEnabled = true;
  };

  const currentPlugins = () =>
    earthTrusted
      ? [
          {
            id: 'earth-tracks',
            ref: 'earth-plugins/earth-tracks',
            name: /* i18n-ignore: sample marketplace plugin fixture */ 'Earth Tracks',
            marketplace: 'earth-plugins',
            version: '1.2.0',
            description:
              /* i18n-ignore: sample marketplace plugin fixture */ 'Inspect storm tracks and geospatial datasets.',
            enabled: true,
            trusted: true,
            skills: [],
            commands: [],
            mcp_servers: [],
            diagnostics: [],
          },
        ]
      : [];

  const currentConnectors = () => [
    {
      ...schoolOfferConnectorRow(),
      enabled: geoEnabled,
      tool_count: geoEnabled ? 4 : null,
    },
  ];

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
      pattern: '/v1/plugins',
      handle: () => ({ plugins: currentPlugins() }),
    },
    {
      method: 'GET',
      pattern: '/v1/plugins/offer-list',
      handle: () => ({
        cap: 6,
        total: 1,
        listed_count: 1,
        customized: false,
        include: [],
        exclude: [],
        entries: [
          {
            key: `connector:${SCHOOL_OFFER_CONNECTOR.id}`,
            kind: 'connector',
            id: SCHOOL_OFFER_CONNECTOR.id,
            name: SCHOOL_OFFER_CONNECTOR.name,
            // i18n-ignore: sample connector summary
            summary: 'Spatial queries, geocoding and coordinate transforms.',
            enabled: geoEnabled,
            logo_url: null,
            logo_dark_url: null,
            default_listed: true,
            listed: true,
          },
        ],
      }),
    },
    {
      method: 'GET',
      pattern: '/v1/plugins/marketplaces',
      handle: () => ({ marketplaces }),
    },
    {
      method: 'GET',
      pattern: /^\/v1\/plugins\/marketplaces\/updates(\?|$)/,
      handle: () => ({ updates: [] }),
    },
    {
      method: 'POST',
      pattern: '/v1/plugins/marketplaces',
      handle: (request) => {
        const body = (request.body ?? {}) as { source?: string; name?: string };
        const name = body.name?.trim() || 'earth-plugins';
        const added: PluginMarketplace = {
          name,
          source: body.source || 'https://github.com/example-lab/earth-plugins.git',
          ref: 'main',
          pinned: false,
          commit: 'a1b2c3d',
          floor_commit: '',
          min_clio_version: '',
          format: 'clio',
          trusted: false,
          trust_reason: '',
          default: false,
          parent: '',
          installed_at: new Date().toISOString(),
          diagnostics: [],
        };
        marketplaces = [...marketplaces.filter((m) => m.name !== name), added];
        emit('marketplace-installed');
        return {
          marketplace: name,
          format: 'clio',
          trusted: false,
          plugins: [],
          pending_trust: ['earth-tracks'],
          agents: [],
          diagnostics: [],
        };
      },
    },
    {
      method: 'POST',
      pattern: /^\/v1\/plugins\/marketplaces\/([^/]+)\/trust$/,
      handle: (request) => {
        const match = request.path.match(/^\/v1\/plugins\/marketplaces\/([^/]+)\/trust$/);
        const name = match ? decodeURIComponent(match[1]!) : 'earth-plugins';
        earthTrusted = true;
        marketplaces = marketplaces.map((m) =>
          m.name === name ? { ...m, trusted: true } : m,
        );
        emit('marketplace-trusted');
        return {
          marketplace: name,
          format: 'clio',
          trusted: true,
          plugins: ['earth-tracks'],
          pending_trust: [],
          agents: [],
          diagnostics: [],
        };
      },
    },
    {
      method: 'POST',
      pattern: '/v1/plugins/check',
      handle: () => ({ ok: true, diagnostics: [] }),
    },
    {
      method: 'GET',
      pattern: '/v1/plugins/local',
      handle: () => ({ items: [] }),
    },
    {
      method: 'GET',
      pattern: '/v1/plugin-pages',
      handle: () => ({ pages: [] }),
    },
    {
      method: 'GET',
      pattern: '/v1/agents',
      handle: () => ({ agents: [] }),
    },
    {
      method: 'GET',
      pattern: /^\/v1\/mcp\/servers(\?|$)/,
      handle: () => ({ servers: [] }),
    },
    {
      method: 'GET',
      pattern: '/v1/mcp/configuration',
      handle: () => ({ servers: [] }),
    },
    {
      method: 'GET',
      pattern: /^\/v1\/extensions\/mcp-registry(\?|$)/,
      handle: () => {
        emit('discover-opened');
        return { servers: [], next_cursor: '' };
      },
    },
    {
      method: 'GET',
      pattern: '/v1/connectors',
      handle: () => ({ connectors: currentConnectors() }),
    },
    {
      method: 'GET',
      pattern: `/v1/connectors/${SCHOOL_OFFER_CONNECTOR.id}/logo`,
      handle: () => SCHOOL_OFFER_CONNECTOR.logo_svg,
    },
    {
      method: 'POST',
      pattern: new RegExp(`^/v1/connectors/${SCHOOL_OFFER_CONNECTOR.id}/enable$`),
      handle: () => {
        geoEnabled = true;
        emit('connector-enabled');
        return currentConnectors()[0];
      },
    },
  ]);

  return {
    transport,
    ensureMarketplaceInstalled,
    ensureMarketplaceTrusted,
    ensureConnectorEnabled,
  };
}

export function createMarketplaceTransport(emit: (event: string) => void): PracticeTransport {
  return createMarketplacePractice(emit).transport;
}
