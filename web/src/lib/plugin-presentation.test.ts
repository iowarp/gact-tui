import { agentResolutionSchema, type AgentEntry } from '@clio/core/v3';
import { describe, expect, it } from 'vitest';
import {
  agentDisplayName,
  capabilitySummary,
  pluginContributions,
  removedPluginReason,
  resolvedPluginName,
  resolvedPluginOrigin,
  unwrapFragmentText,
  userAgentId,
} from './plugin-presentation';

const agents = [
  { ref: 'clio/standard', id: 'standard', name: 'CLIO', kind: 'agent', plugins: [] },
  { ref: 'user/mine', id: 'mine', name: 'Mine', kind: 'user', plugins: [] },
] as unknown as AgentEntry[];

describe('plugin presentation', () => {
  it('names a parent agent from its ref, a ranged id, or falls back to the id', () => {
    expect(agentDisplayName('clio/standard', agents)).toBe('CLIO');
    expect(agentDisplayName('standard@^1', agents)).toBe('CLIO');
    expect(agentDisplayName('lab/unknown@1.2', agents)).toBe('unknown');
  });

  it('suggests a user agent id from its name', () => {
    expect(userAgentId('HDF5 analyst')).toBe('hdf5-analyst');
  });

  it('joins wrapped prompt lines into paragraphs and keeps Markdown blocks', () => {
    const text = [
      'Use `prepare_execution_runtime` when managed executable',
      'paths are needed.',
      '',
      '- one item',
      '- another item',
      '```',
      'code line',
      'second code line',
      '```',
      'Last paragraph',
      'continues here.',
      '## Heading',
      'Body under it.',
    ].join('\n');
    expect(unwrapFragmentText(text)).toBe(
      [
        'Use `prepare_execution_runtime` when managed executable paths are needed.',
        '',
        '- one item',
        '- another item',
        '```',
        'code line',
        'second code line',
        '```',
        'Last paragraph continues here.',
        '## Heading',
        'Body under it.',
      ].join('\n'),
    );
  });

  it('separates deferred tools and servers from listed ones, counting both', () => {
    const resolution = agentResolutionSchema.parse({
      agent: { ref: 'clio/standard', id: 'standard' },
      tools: [
        { name: 'create_a2ui_surface', plugin: 'visuals' },
        { name: 'capture_a2ui_surface', plugin: 'visuals', defer: true },
        { name: 'shell_bash', plugin: 'shell', defer: null },
      ],
      mcp_servers: {
        home: { plugin: 'visuals', spec: { type: 'stdio' }, defer: true },
        web: { plugin: 'visuals', spec: { type: 'stdio' } },
      },
    });
    const visuals = pluginContributions(resolution, 'visuals');
    expect(visuals.tools).toEqual(['create_a2ui_surface']);
    expect(visuals.deferredTools).toEqual(['capture_a2ui_surface']);
    expect(visuals.mcpServers).toEqual([
      { name: 'home', type: 'stdio', deferred: true },
      { name: 'web', type: 'stdio', deferred: false },
    ]);
    expect(capabilitySummary(visuals)).toBe('2 tools, 2 MCP servers');
    expect(pluginContributions(resolution, 'shell').tools).toEqual(['shell_bash']);
  });

  it('names a connector plugin by its connector and says why it left (CN10, PL-D1)', () => {
    const connector = { id: 'viewer', name: 'Viewer', logo_url: null, logo_dark_url: null };
    expect(resolvedPluginName({ id: 'connector-viewer', connector })).toBe('Viewer');
    expect(resolvedPluginName({ id: 'shell', connector: null })).toBe('shell');
    expect(
      resolvedPluginOrigin({
        id: 'connector-viewer',
        provenance: { source: 'user', via: '', label: '' },
        connector,
      }),
    ).toBe('Connector you added');
    expect(
      resolvedPluginOrigin({
        id: 'connector-viewer',
        provenance: { source: 'agent', via: 'mine', label: '' },
        connector,
      }),
    ).toBe('Connector (from mine)');
    // A plugin that bundles a connector is a plugin: its origin reads as any plugin's.
    expect(
      resolvedPluginOrigin({
        id: 'viewer-scenes',
        provenance: { source: 'user', via: '', label: '' },
        connector,
      }),
    ).toBe('Added by you');
    expect(
      removedPluginReason({ id: 'connector-viewer', reason: 'connector_off', because: 'viewer' }),
    ).toContain('turned off');
    expect(
      removedPluginReason({ id: 'x', reason: 'connector_not_found', because: 'gone' }),
    ).toContain('no longer exists');
  });
});
