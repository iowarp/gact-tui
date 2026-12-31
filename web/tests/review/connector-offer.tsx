// The agent's offer to add a connector (`ConnectorOfferResponse`) with a value the agent
// suggested (desktop-control HS3). Production card and pending-interaction host, fixture
// data, no service. `?case=required|optional-saved|secret|several`, `?theme=dark`,
// `?width=phone`.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import {
  connectorSchema,
  pluginEntrySchema,
  type ClioRepository,
  type PendingInteraction,
} from '@clio/core/v3';
import '../../src/index.css';
import '../../src/lib/shortcuts/view-kit';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { ClioPendingInteractions } from '../../src/components/clio/pending-interactions';
import { ArchiveConnectionProvider } from '../../src/providers/connection-provider';
import { AppearanceProvider } from '../../src/providers/appearance-provider';
import { RepositoryOverride } from '../../src/providers/repository-override-context';
import { ForcedTheme } from '../../src/theme/forced-theme';

const params = new URLSearchParams(location.search);
const phone = params.get('width') === 'phone';
const reviewCase = params.get('case') || 'required';

const driver = {
  key: 'driver',
  kind: 'value',
  label: 'Where the driver is',
  help: 'The full path to the driver program.',
  required: true,
  agent_settable: true,
};
const scale = {
  key: 'scale',
  kind: 'value',
  label: 'Window scale',
  help: 'How much to enlarge a window before it is looked at.',
  required: false,
  agent_settable: true,
  value: '1.5',
  has_value: true,
};
const token = {
  key: 'token',
  kind: 'secret',
  label: 'Access token',
  help: 'Issued by the driver’s own sign-in page.',
  required: true,
  agent_settable: false,
};
const OFFERED = '/opt/example/bin/example-driver';

const needsFor: Record<string, unknown[]> = {
  required: [driver],
  'optional-saved': [driver, scale],
  // A secret never carries a suggested value, so its field stays empty.
  secret: [driver, token],
  several: [driver, scale, token],
};
const offeredFor: Record<string, Record<string, string>> = {
  required: { driver: OFFERED },
  'optional-saved': { driver: OFFERED, scale: '2' },
  secret: { driver: OFFERED, token: 'not-shown' },
  several: { driver: OFFERED, scale: '2', token: 'not-shown' },
};

const needs = needsFor[reviewCase] ?? needsFor.required!;
const connector = connectorSchema.parse({
  id: 'example-driver',
  name: 'Example driver',
  description:
    'Looks at and acts on the windows of the desktop, through a driver program installed on this computer.',
  desktop: ['x11', 'windows', 'macos'],
  needs,
  state: { status: 'needs', needs: ['driver'], reason: null },
  plugin_ref: 'clio/example-driver',
  requires: 'The driver program, installed on this computer.',
});
const plugin = pluginEntrySchema.parse({
  id: 'example-driver',
  ref: 'clio/example-driver',
  marketplace: 'clio',
  trusted: true,
  skills: ['example-driver-guide'],
  mcp_servers: ['example-driver'],
  follows: 'example-driver',
  connector: { id: 'example-driver', name: 'Example driver', enabled: false },
});

const repository = {
  capabilities: async () => ({
    capabilities: { x_clio_agent_plugins: true, x_clio_extension_library: true },
    gact_versions: [],
  }),
  plugins: async () => ({ plugins: [plugin], default_marketplace_error: null }),
  connectors: async () => [connector],
  sessionConnector: async () => connector,
  connectorLogo: async () => '',
} as unknown as ClioRepository;

const offered = offeredFor[reviewCase] ?? offeredFor.required!;
const request: PendingInteraction = {
  id: 'connector-offer-review',
  kind: 'connector_setup',
  owner_session_id: 'session1',
  attended_session_id: 'session1',
  status: 'pending',
  title: 'Add Example driver to this conversation?',
  requires_human_response: true,
  source: { protocol: 'native', tool_name: 'offer_plugin' },
  created_at: '2026-10-15T12:00:00Z',
  actions: ['submit', 'decline'],
  payload: {
    intent: 'enable',
    connector_id: 'example-driver',
    connector_name: 'Example driver',
    reason: 'You asked me to look at the settings window, and its driver is not on yet.',
    missing: (needs as { key: string }[]).map((need) => ({
      ...need,
      ...(need.key in offered ? { offered: offered[need.key] } : {}),
    })),
  },
};

function Review() {
  const [outcome, setOutcome] = useState('');
  return (
    <main className="mx-auto flex min-h-dvh max-w-3xl flex-col bg-background px-3 py-6 text-foreground">
      <p className="mb-4 text-xs text-muted-foreground">
        UI review with simulated data and the production offer card. No inference.
      </p>
      <p className="mb-6 max-w-xl text-muted-foreground">
        Open the settings window and read me its title.
      </p>
      {outcome ? (
        <p className="rounded-md bg-muted p-3 break-words" role="status">
          {outcome}
        </p>
      ) : (
        <ClioPendingInteractions
          interactions={[request]}
          onResponse={async (_request, answer) => {
            setOutcome(
              answer.action === 'decline'
                ? 'Not now. The agent can choose another approach.'
                : `Add sent. Values sent with it: ${JSON.stringify(answer.values ?? {})}`,
            );
          }}
          viewedSessionId="session1"
        />
      )}
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ArchiveConnectionProvider>
      <RepositoryOverride.Provider value={repository}>
        <ForcedTheme theme={params.get('theme') === 'dark' ? 'dark' : 'light'}>
          <AppearanceProvider>
            <MemoryRouter>
              <TooltipProvider>
                <div className={phone ? 'px-1' : ''}>
                  <Review />
                </div>
              </TooltipProvider>
            </MemoryRouter>
          </AppearanceProvider>
        </ForcedTheme>
      </RepositoryOverride.Provider>
    </ArchiveConnectionProvider>
  </QueryClientProvider>,
);
