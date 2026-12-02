import type { CommandDefinition, SummonTargets } from '@clio/core/v3';
import { describe, expect, it } from 'vitest';
import { matchingSummons, summonReferences, typedSummons } from '@/lib/composer-reference-domain';
import { commandForName, commandGroups } from '@/lib/command-table';
import { summonServerLabel } from './injection-presentation';

function row(partial: Partial<CommandDefinition> & { id: string }): CommandDefinition {
  return {
    kind: 'command',
    name: partial.id,
    qualified_id: partial.id,
    title: partial.id,
    source: 'plugin',
    plugin: '',
    label: '',
    status: 'available',
    enabled: true,
    unsupported_fields: [],
    aliases: [],
    arguments: [],
    metadata: {},
    ...partial,
  };
}

const targets: SummonTargets = {
  subagents: [{ id: 'explore', plugin: 'review', description: 'Finds where things are.' }],
  servers: [
    { name: 'fixture_docs', plugin: 'docs', description: 'Docs.', deferred: true, tools: null },
    { name: 'hdf5', plugin: 'data', description: 'HDF5.', deferred: false, tools: 14 },
  ],
  workflows: [
    {
      id: 'draft-review',
      plugin: 'wtfp',
      description: 'Draft a section, then review it.',
      inputs: [{ name: 'section', description: 'The section', required: true }],
    },
  ],
  flows: [
    { id: 'council', plugin: 'flows', description: 'Several models answer; one synthesizes.' },
  ],
};

describe('the / menu', () => {
  it('groups commands, then skills, then each server’s prompts', () => {
    const groups = commandGroups([
      row({ id: '/mcp__hdf5__summarize', kind: 'mcp_prompt', label: 'hdf5' }),
      row({ id: '/run-a-study', kind: 'skill' }),
      row({ id: '/goal', kind: 'builtin', plugin: 'core' }),
      row({ id: '/hello', kind: 'command', source: 'clio_workspace' }),
    ]);
    expect(groups.map((group) => group.heading)).toEqual(['Commands', 'Skills', 'hdf5 prompts']);
    expect(groups[0]?.rows.map((command) => command.id)).toEqual(['/goal', '/hello']);
  });

  it('runs a bare name, a qualified name or an alias, and names the choices when ambiguous', () => {
    const commands = [
      row({ id: '/a:notes', name: '/notes', qualified_id: '/a:notes', ambiguous: true }),
      row({ id: '/b:notes', name: '/notes', qualified_id: '/b:notes', ambiguous: true }),
      row({ id: '/cron', kind: 'builtin', aliases: ['/schedule'] }),
      row({
        id: '/hello',
        enabled: false,
        disabled_reason: 'command_shadowed',
        disabled_detail: 'shadowed by .clio/commands/hello.md',
      }),
    ];
    expect(commandForName(commands, '/notes')).toEqual({ qualified: ['/a:notes', '/b:notes'] });
    expect(commandForName(commands, '/b:notes').command?.qualified_id).toBe('/b:notes');
    expect(commandForName(commands, '/schedule').command?.id).toBe('/cron');
    // A shadowed file never runs: the name belongs to the file that wins.
    expect(commandForName(commands, '/hello').command).toBeUndefined();
  });
});

describe('the @ popover', () => {
  it('offers a name that matches before a description that mentions the query', () => {
    const rows = summonReferences({
      subagents: [
        { id: 'explore', plugin: 'delegation', description: 'Finds things; no review.' },
        { id: 'review', plugin: 'delegation', description: 'Checks work.' },
        { id: 'peer-review', plugin: 'delegation', description: 'A second reader.' },
      ],
      servers: [],
    });
    expect(matchingSummons(rows, 'rev').map((row) => row.id)).toEqual([
      'review',
      'peer-review',
      'explore',
    ]);
    expect(matchingSummons(rows, 'zzz')).toEqual([]);
    expect(matchingSummons(rows, '')).toHaveLength(3);
  });

  it('turns an exact @name typed in full into a summons and leaves prose alone', () => {
    expect(typedSummons('Email bob@example.org about @explore', targets, [])).toEqual([
      { type: 'summon', target_kind: 'subagent', target: 'explore' },
    ]);
    expect(typedSummons('ask @explorer and @hdf5.', targets, [])).toEqual([
      { type: 'summon', target_kind: 'server', target: 'hdf5' },
    ]);
    expect(typedSummons('run @draft-review, then @council', targets, [])).toEqual([
      { type: 'summon', target_kind: 'workflow', target: 'draft-review' },
      { type: 'summon', target_kind: 'flow', target: 'council' },
    ]);
    // A chip the person picked is not sent twice.
    expect(
      typedSummons('@explore again', targets, [
        { type: 'summon', target_kind: 'subagent', target: 'explore' },
      ]),
    ).toEqual([]);
  });
});

describe('the @ popover, plugins to add', () => {
  const withPlugins: SummonTargets = {
    subagents: [{ id: 'explore', plugin: 'core', description: 'Finds things.' }],
    servers: [],
    plugins: [
      { id: 'paraview', name: 'ParaView', kind: 'connector', description: 'See 3D fields.' },
      { id: 'explore', name: 'explore', kind: 'plugin', description: 'A plugin of the same name.' },
    ],
  };

  it('turns @paraview into a plugin summons, and a name the conversation has wins', () => {
    expect(typedSummons('show it in @paraview', withPlugins, [])).toEqual([
      { type: 'summon', target_kind: 'plugin', target: 'paraview' },
    ]);
    expect(typedSummons('ask @explore', withPlugins, [])).toEqual([
      { type: 'summon', target_kind: 'subagent', target: 'explore' },
    ]);
  });
});

describe('the transcript', () => {
  it('names the tools a server summons loaded', () => {
    const text =
      'The person pointed this message at the hdf5 tools.\n\nLoaded 2 tools; call them.\n\n' +
      '## hdf5_list  (hdf5)\nList.\n\n## hdf5_read  (hdf5)\nRead.';
    expect(summonServerLabel({ source: 'summon_server', text })).toBe('Loaded 2 tools from hdf5');
  });
});
