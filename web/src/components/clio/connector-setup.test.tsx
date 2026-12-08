import { connectorSchema, pluginEntrySchema, type Connector } from '@clio/core/v3';
import { describe, expect, it } from 'vitest';
import { offeredPlugins, pluginConnectorStatus } from '@/lib/connector-presentation';
import { extensionEntries } from '@/lib/extension-library-entries';
import { draftValues, unfilledRequired } from '@/lib/connector-draft';

const connector = (value: Partial<Record<string, unknown>> = {}): Connector =>
  connectorSchema.parse({
    id: 'fixture-address',
    name: 'Fixture address',
    description: 'Needs an address and a sign-in',
    logo_url: null,
    source: 'catalog',
    enabled: true,
    tool_count: null,
    state: { status: 'needs', needs: ['address', 'account'], reason: null },
    needs: [
      {
        key: 'address',
        kind: 'address',
        label: 'Server address',
        required: true,
        agent_settable: true,
      },
      { key: 'account', kind: 'sign-in', label: 'Account', required: true },
      { key: 'token', kind: 'secret', label: 'Access token', required: false, has_value: true },
    ],
    ...value,
  });

describe('connector state in words', () => {
  it('lists connectors first; pickers offer a connector plugin only while it is on', () => {
    const plugins = [
      pluginEntrySchema.parse({ id: 'tools', ref: 'lab/tools', marketplace: 'lab', trusted: true }),
      pluginEntrySchema.parse({
        id: 'scenes',
        ref: 'clio/scenes',
        marketplace: 'clio',
        trusted: true,
        follows: 'fixture-address',
        connector: { id: 'fixture-address', name: 'Fixture address', enabled: false },
      }),
      pluginEntrySchema.parse({
        id: 'connector-fixture-on',
        ref: 'clio-connectors/connector-fixture-on',
        marketplace: 'clio-connectors',
        trusted: true,
        follows: 'fixture-on',
        connector: { id: 'fixture-on', name: 'Fixture on', enabled: true, status: 'ready' },
      }),
    ];
    const rows = extensionEntries({
      type: 'plugins',
      plugins,
      marketplaces: [],
      saved: [{ name: 'fixture-address', transport: 'http', always_load: false, spec: {} }],
      servers: [],
      connectors: [connector()],
    });
    expect(rows.map((row) => [row.kind, row.title])).toEqual([
      ['connector', 'Fixture address'],
      ['plugin', 'tools'],
    ]);
    expect(rows[0]!.status?.label).toBe('Needs server address and a sign-in');
    expect(offeredPlugins(plugins)?.map((plugin) => plugin.id)).toEqual([
      'tools',
      'connector-fixture-on',
    ]);
    expect(pluginConnectorStatus(plugins[2]!.connector!)).toBe('Ready');
  });

  it('sends only what changed, never an empty secret, and clears an emptied value', () => {
    const needs = connector({
      needs: [
        { key: 'address', kind: 'address', label: 'A', value: 'old', has_value: true },
        { key: 'token', kind: 'secret', label: 'T', has_value: true },
        { key: 'via', kind: 'value', label: 'V', value: 'hop', has_value: true },
      ],
    }).needs;
    expect(draftValues(needs, { address: 'old', token: '', via: '' })).toEqual({ via: null });
    expect(draftValues(needs, { address: 'new', token: 's3cret' })).toEqual({
      address: 'new',
      token: 's3cret',
    });
    expect(unfilledRequired(connector().needs, {}).map((need) => need.key)).toEqual([
      'address',
      'account',
    ]);
  });
});
