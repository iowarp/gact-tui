import {
  behaviorActivitySchema,
  behaviorsSchema,
  myPluginsSchema,
  pluginCardSchema,
  pluginExamplesSchema,
  pluginSettingsSchema,
  sessionSettingsSchema,
  sessionTimelineSchema,
  type MessageBlock,
} from '@clio/core/v3';
import changingCard from '../../../packages/core/src/v3/fixtures/plugin-card/changing_hook.json';
import changing from '../../../packages/core/src/v3/fixtures/plugin-card/changing_hook_difference.json';

/** Large synthetic data for each surface of plugins, in the shapes clio-agent sends. */
export const SESSION = 'sess_review';
const AT = Date.now() - 3_600_000;
const at = (seconds: number) => new Date(AT + seconds * 1000).toISOString();

const base = {
  approved_hosts: [],
  approved_methods: [],
  approved_sign_ins: [],
  applies_to: 'every_conversation',
  applies_to_choices: ['here', 'workspace', 'every_conversation'],
};
const card = (id: string, title: string, description = '') =>
  pluginCardSchema.parse({ ...changingCard, id, title, description });
const waiting = (id: string, title: string, more: object = {}) => ({
  version: `v-${id}`,
  card: card(id, title, 'Hides run ids before a message is sent.'),
  code_changed: true,
  can_keep_applying: true,
  ...more,
});
const file = (id: string, title: string, more: object = {}) => ({
  ...base,
  ref: `private-local/${id}`,
  plugin: id,
  place: 'personal',
  path: `/home/ana/.config/clio-agent/my-plugins/${id.replaceAll('-', '_')}.py`,
  card: card(id, title),
  running: { version: '0.3.1', description: `Counts what ${title.toLowerCase()} left behind.` },
  can_undo: true,
  can_keep_applying: true,
  ...more,
});

const PROBLEM = {
  severity: 'error',
  code: 'plugin_attribute_unknown',
  message: '`tolls` is not something a plugin can have. Did you mean `tools`?',
  file: 'lab_safety.py',
  line: 24,
  fix: 'Rename it to `tools`, or remove the line.',
};

export const MY_PLUGINS = myPluginsSchema.parse({
  folders: {
    personal: '/home/ana/.config/clio-agent/my-plugins',
    project: '/home/ana/projects/beamline-2026/.clio-agent/shared/plugins',
  },
  plugins: [
    file('lab-safety', 'Lab Safety', { diagnostics: [PROBLEM], waiting: null }),
    file('run-notes', 'Run Notes', {
      waiting: waiting('run-notes', 'Run Notes', { difference: changing }),
    }),
    file('scan-viewer', 'Scan Viewer', {
      card: null,
      running: null,
      waiting: waiting('scan-viewer', 'Scan Viewer'),
    }),
    file('unit-guard', 'Unit Guard', { keep_applying: true, applies_to: 'here' }),
    file('old-idea', 'Old Idea', {
      card: null,
      running: null,
      waiting: waiting('old-idea', 'Old Idea', { set_aside: true }),
    }),
    file('went-back', 'Went Back', {
      waiting: waiting('went-back', 'Went Back', { set_aside: true, difference: changing }),
    }),
    file('broken', 'broken', {
      card: null,
      running: null,
      diagnostics: [
        {
          ...PROBLEM,
          code: 'plugin_not_readable',
          file: 'broken.py',
          line: 3,
          message: 'invalid syntax: expected an indented block after class definition',
          fix: '',
        },
      ],
    }),
    ...Array.from({ length: 24 }, (_, index) =>
      file(`instrument-helper-${index + 1}`, `Instrument Helper ${index + 1}`),
    ),
    file('bench', 'Bench', {
      ref: 'project-0a1b2c3d4e5f6071/bench',
      place: 'project',
      applies_to: 'workspace',
      path: '/home/ana/projects/beamline-2026/.clio-agent/shared/plugins/bench.py',
    }),
  ],
});

export const NO_PLUGINS = myPluginsSchema.parse({ folders: MY_PLUGINS.folders, plugins: [] });

export const EXAMPLES = pluginExamplesSchema.parse({
  examples: [
    { id: 'tab', description: '' },
    { id: 'viewer', file_type: true },
    { id: 'tool' },
    { id: 'behavior' },
  ],
}).examples;

export const PLUGIN_SETTINGS = pluginSettingsSchema.parse({
  settings: [
    {
      name: 'limit',
      title: 'Most rows',
      description: 'How many runs a list shows.',
      default: 20,
      value: 50,
      set: true,
    },
    {
      name: 'folder',
      title: 'Where the runs are',
      description: '',
      default: 'runs/',
      value: 'runs/',
    },
    {
      name: 'strict',
      title: 'Refuse a value without its unit',
      description: '',
      default: true,
      value: true,
    },
  ],
}).settings;

const behavior = (plugin: string, name: string, title: string, mode = 'on', more: object = {}) => ({
  id: plugin ? `${plugin}.${name}` : name,
  plugin,
  title,
  mode,
  source: 'plugin',
  ...more,
});

export const BEHAVIORS = behaviorsSchema.parse({
  hooks: [
    behavior('lab-safety', 'hide_ids', 'Hide run ids'),
    behavior('lab-safety', 'confirm_delete', 'Ask before deleting files', 'watch'),
    behavior('lab-safety', 'units', 'Write units out in every table and figure the agent makes'),
    ...Array.from({ length: 12 }, (_, index) =>
      behavior(
        'instrument-helper',
        `check_${index}`,
        `Check ${index + 1} of an instrument`,
        'watch',
      ),
    ),
    behavior('', 'secret-scanner', '', 'on', { source: 'user' }),
    behavior('', 'site-policy', 'No uploads from the cluster', 'on', { source: 'managed' }),
  ],
}).hooks;

export const settings = (value: object, source = 'session') =>
  sessionSettingsSchema.parse({
    session_id: SESSION,
    root_session_id: SESSION,
    settings: { 'hooks.mode': { value, source } },
    own: source === 'session' ? { 'hooks.mode': value } : {},
  });

const act = (index: number, more: object) => ({
  id: `event_${index}`,
  hook_id: 'lab-safety.confirm_delete',
  plugin: 'lab-safety',
  title: 'Ask before deleting files',
  point: 'tool_call',
  mode: 'on',
  tool_name: 'shell_bash',
  session_id: SESSION,
  turn_id: 'turn_1',
  started_at: at(3000 - index * 11),
  duration_ms: 3.2,
  ...more,
});
const LONG = Array.from({ length: 60 }, (_, line) => `echo "run ${line}" >> summary.txt`).join(
  '\n',
);
const KINDS = [
  {
    did: ['ask'],
    message: 'This command deletes files. Run it?',
    answer: { by: 'user', action: 'allow', choice: 'Yes' },
  },
  {
    did: ['ask'],
    message: 'This deletes run_04. Run it?',
    answer: { by: 'system', action: 'allow', choice: '' },
  },
  {
    hook_id: 'lab-safety.hide_ids',
    title: 'Hide run ids',
    point: 'prompt_submit',
    tool_name: '',
    did: ['change'],
    before: { text: 'Compare run P1234-0091 with P1234-0107.' },
    after: { text: 'Compare run [id] with [id].' },
  },
  {
    did: ['change'],
    before: { arguments: { command: LONG, timeout: 30 } },
    after: {
      arguments: {
        command: LONG.replaceAll('>> summary.txt', '>> archive/summary.txt'),
        timeout: 30,
      },
    },
  },
  { mode: 'watch', would: ['deny'], message: 'The archive is read-only during a run.' },
  {
    hook_id: 'lab-safety.units',
    title: 'Write units out',
    point: 'tool_result',
    tool_name: 'fs_read_file',
    did: ['add'],
    message: 'The energies in this file are in keV.',
    session_id: 'sess_child',
  },
  {
    hook_id: 'instrument-helper.check_4',
    title: 'Check 5 of an instrument',
    plugin: 'instrument-helper',
    failure: 'hook_raised',
    message: "it raised KeyError: 'command'",
    did: [],
  },
];

const ROWS = Array.from({ length: 240 }, (_, index) => act(index, KINDS[index % KINDS.length]!));
export const ACTIVITY = behaviorActivitySchema.parse({
  session_id: SESSION,
  rows: ROWS,
  total: 1312,
  runs: { 'lab-safety.confirm_delete': 412, 'lab-safety.hide_ids': 38, 'secret-scanner': 412 },
});
export const NO_ACTIVITY = behaviorActivitySchema.parse({ session_id: SESSION });

const call = (index: number, tool: string, label: string, more: object = {}) => ({
  call_id: `call_${index}`,
  tool,
  label,
  at_s: index * 9,
  run_s: 1.4,
  argument_chars: 180,
  result_chars: 2400,
  state: 'completed',
  ...more,
});
export const TIMELINE = sessionTimelineSchema.parse({
  session_id: SESSION,
  turns: [
    {
      message_id: 'message_long',
      started_at: at(0),
      summary: {
        elapsed_s: 1486,
        model_s: 903,
        tools_s: 121,
        person_s: 402,
        agents_s: 38,
        other_s: 22,
        steps: 96,
        tool_calls: 131,
        output_tokens: 48210,
        repeated_arguments: [
          {
            at_s: 412,
            tool: 'make_plugin',
            call_id: 'c1',
            chars: 21840,
            repeats_at_s: 96,
            share: 0.93,
            step_model_s: 171,
          },
        ],
        called_again: [{ at_s: 602, after_s: 1.2, tool: 'fs_read_file', call_id: 'c2', alike: 1 }],
      },
      steps: Array.from({ length: 96 }, (_, index) => ({
        at_s: index * 15,
        model_s: index === 27 ? 171 : 8.4,
        output_chars: index === 27 ? 21840 : 640,
        calls:
          index % 7 === 6
            ? []
            : [
                call(
                  index,
                  index === 27 ? 'make_plugin' : 'fs_read_file',
                  index === 27 ? 'lab-notes' : `data/run_${index}/spectrum_long_name_${index}.csv`,
                  index === 27 ? { waited_s: 61 } : index === 12 ? { state: 'failed' } : {},
                ),
                ...(index % 9 === 0
                  ? [
                      call(1000 + index, 'shell_bash', 'python fit.py', {
                        parent_call_id: `call_${index}`,
                      }),
                    ]
                  : []),
              ],
      })),
    },
    {
      message_id: 'message_short',
      started_at: at(2000),
      summary: { elapsed_s: 4, model_s: 4, model_time: 'between_steps', steps: 1 },
      steps: [{ at_s: 0, model_s: 4, output_chars: 90 }],
    },
  ],
});

const notice = (source: string, by: string[], reason = ''): MessageBlock => ({
  id: source,
  type: 'notice',
  source,
  text: 'text of the service',
  metadata: { by, ...(reason ? { reason } : {}) },
});
export const NOTICES: MessageBlock[] = [
  notice('hook_prompt_changed', ['Hide run ids', 'Write units out']),
  notice('hook_prompt_answered', ['Lab Safety']),
  notice('hook_turn_finished', ['Two commands'], 'Two commands are enough for one question.'),
  notice('hook_follow_up', ['Lab book']),
  notice('hook_model_again', []),
];
