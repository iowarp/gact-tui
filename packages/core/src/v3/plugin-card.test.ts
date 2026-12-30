import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  pluginCardHosts,
  pluginCardSchema,
  pluginSignInLineSchema,
} from './plugin-card-contract.js';

/**
 * The golden cards are clio-agent's `tests/fixtures/plugin_card/`, copied byte for byte. Its
 * `tests/test_plugins/test_plugin_contracts.py` makes them, so a field one side renames
 * fails there or here.
 */
const folder = new URL('./fixtures/plugin-card/', import.meta.url);
const golden = (name: string) =>
  JSON.parse(readFileSync(new URL(name, folder), 'utf8')) as Record<string, unknown>;

describe('the plugin card', () => {
  it.each(readdirSync(folder).filter((name) => !name.includes('difference')))(
    'decodes %s with every line',
    (name) => {
      const sent = golden(name);
      expect(pluginCardSchema.parse(sent)).toMatchObject({ id: sent.id, lines: sent.lines });
    },
  );

  it('names the connection and the hosts of each sign-in', () => {
    const { lines } = pluginCardSchema.parse(golden('sign_ins.json'));
    const signIns = lines.filter((line) => line.kind === 'sign_in');
    expect(signIns.map((line) => pluginSignInLineSchema.parse(line))).toMatchObject([
      { connection: 'ndp', hosts: ['catalog.example.org', 'files.example.org'], views: true },
      { connection: null, title: 'Tracker API key', hosts: ['tracker.example.org'] },
    ]);
    expect(pluginCardHosts(pluginCardSchema.parse(golden('viewer_and_runtime.json')))).toEqual([
      'api.materialsproject.org',
      'localhost:8888',
      '10.0.0.5',
      'docs.example.org',
    ]);
    // A line that does not say where a sign-in goes is not shown as if it had said so.
    const unsaid = { ...golden('sign_ins.json'), lines: [{ kind: 'sign_in', name: 'ndp' }] };
    expect(pluginCardSchema.safeParse(unsaid).success).toBe(false);
  });
});
