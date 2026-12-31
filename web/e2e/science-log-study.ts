import type { ScriptRule } from './real-stack';

/*
 * A study as an agent writes one, by the entries of clio-agent's
 * `tests/test_gact/test_science_log_contract.py`: what sets a pendulum's period. Each step is
 * one call of the scripted model, in the order of `calls`.
 */

type Call = { name: string; arguments: Record<string, unknown> };

const entry = (type: string, fields: object, links?: object): Call => ({
  name: 'log_entry',
  arguments: { type, fields, ...(links ? { links } : {}) },
});
/** The id the `n`th call of `log_entry` gave. */
const id = (n: number) => `{{tool_json:log_entry:${n}.id}}`;
/** The `n`th run. */
const run = (n: number) => `{{call_ref:run_python:${n}}}`;
const python = (code: string): Call => ({ name: 'run_python', arguments: { code } });

/** The rules that make `calls` one after the other, and then say `text`. */
export function turnOf(
  user: string,
  first: number,
  calls: readonly (Call & { delay_s?: number })[],
  text: string,
): ScriptRule[] {
  return [
    ...calls.map(({ delay_s, ...call }, index) => ({
      when: { user, tool_count: first + index },
      reply: { calls: [call], ...(delay_s ? { delay_s } : {}) },
    })),
    { when: { user, tool_count: first + calls.length }, reply: { text } },
  ];
}

const measured = (n: number, outcome: 'ok', result: string, length: number) => ({
  from_calls: [run(n)],
  result,
  measurements: [
    {
      metric: 'ten_cycle_time',
      source: { call: run(n), field: 'value.seconds' },
      unit: 's',
      conditions: { arm_m: length },
    },
  ],
  outcome: { call: run(n), field: `value.${outcome}` },
});

/** The study up to its two ideas, each with a method and a result. */
export const OPENING: Call[] = [
  {
    name: 'search_tools',
    arguments: { query: 'select:run_python,export_measurements,publish_dashboard_report' },
  },
  entry('question', { statement: 'What sets the period of the pendulum?' }), // 0
  entry(
    'hypothesis',
    { claim: 'The weight sets the period', refuting_prediction: 'No change with weight' },
    { question: id(0) },
  ), // 1
  entry(
    'hypothesis',
    {
      claim: 'The arm length sets the period',
      refuting_prediction: 'No change with length',
      formula: 'ten_cycle_time = 20 * pi * sqrt(arm_m / 9.81)',
    },
    { question: id(0) },
  ), // 2
  entry(
    'check',
    {
      statement: 'Ten cycles take within 0.2 s of 12 s',
      role: 'objective',
      kind: 'target',
      method: 'The timing script; verdict in value.ok',
      basis: "the person's request",
    },
    { serves: id(0) },
  ), // 3
  entry(
    'check',
    {
      statement: 'The timer agrees with a second clock',
      role: 'evidence',
      kind: 'reference',
      method: 'The clock script; verdict in value.ok',
      basis: 'the maker states 0.05 s',
    },
    { serves: id(0) },
  ), // 4
  entry('experiment', { method: 'Change the weight', sample_size: 1 }, { hypothesis: id(1) }), // 5
  entry('experiment', { method: 'Sweep the arm length', sample_size: 3 }, { hypothesis: id(2) }), // 6
  python("{'ok': False, 'seconds': 14.2}"),
  { name: 'link', arguments: { from_id: id(5), relation: 'ran', to_id: run(0) } },
  entry('observation', measured(0, 'ok', '14.2 s with twice the weight', 0.5), {
    experiment: id(5),
    check: id(3),
  }), // 7
];

export const OPENED =
  `The study is open: [the first result](science-entry://${id(0)}/${id(7)}) misses the target.`;

/** What comes while the person watches: the first idea falls, and the second one runs. */
export const LIVE: (Call & { delay_s?: number })[] = [
  {
    name: 'set_status',
    arguments: { entry_id: id(1), status: 'refuted', reason: 'The weight changed nothing' },
    delay_s: 3,
  },
  { ...python("{'ok': True, 'seconds': 11.9}"), delay_s: 6 },
  { name: 'link', arguments: { from_id: id(6), relation: 'ran', to_id: run(1) } },
  entry('observation', measured(1, 'ok', '11.9 s at 0.35 m', 0.35), {
    experiment: id(6),
    check: id(3),
  }), // 8
  entry(
    'evidence',
    { interpretation: 'A longer arm swings slower', strength: 'strong' },
    { observation: id(8), supports: id(2) },
  ), // 9
  entry(
    'conflict',
    { description: 'Two results of the target disagree' },
    { between: [id(7), id(8)] },
  ), // 10
];

/** A check is waived, which asks the person, and the study is concluded. */
export const CLOSING: Call[] = [
  {
    name: 'set_status',
    arguments: { entry_id: id(4), status: 'waived', reason: 'there is no second clock here' },
  },
  {
    name: 'set_status',
    arguments: { entry_id: id(2), status: 'supported', reason: 'The target is met at 0.35 m' },
  },
  {
    name: 'set_status',
    arguments: { entry_id: id(0), status: 'answered', reason: 'The arm length sets it' },
  },
  entry(
    'conclusion',
    {
      answer: 'The arm length sets the period; the weight does not.',
      claims: [{ text: 'At 0.35 m ten cycles take 11.9 s', cites: [id(8)] }],
      confidence: 'high',
      relation: 'answers',
      unvalidated: ['Large swings were not tried'],
    },
    { question: id(0) },
  ), // 11
  { name: 'export_measurements', arguments: { format: 'csv' } },
];

export const CLOSED = `Concluded; the measurements are in {{tool_json:export_measurements:0.output_path}}.`;

/** The view of the study: a table that reads its measurements as they are. */
export const attachView = (study: string, definition: string): Call[] => [
  {
    name: 'publish_dashboard_report',
    arguments: { definition_path: definition },
  },
  entry(
    'view',
    {
      dashboard_id: '{{tool_json:publish_dashboard_report:0.report_id}}',
      title: 'Times by length',
      purpose: 'Every time that was measured',
    },
    { serves: study },
  ),
];

export const dashboardOf = (study: string) => ({
  format: 'clio.dashboard.document.v1',
  title: 'Times by length',
  components: [
    { id: 'root', component: 'Column', children: ['times'] },
    {
      id: 'times',
      component: 'clio.data-table.v1',
      dataUri: `study://${study}/measurements`,
      columns: [
        { key: 'metric', label: 'Metric' },
        { key: 'value', label: 'Seconds' },
        { key: 'condition.arm_m', label: 'Arm' },
      ],
    },
  ],
});

/** The writer of the report reads the study and writes it, with a link to a result. */
export const reportOf = (study: string, result: string): ScriptRule[] => {
  const user = 'Write a standalone Markdown report for study';
  return [
    {
      when: { user, after_tool: 'query_log' },
      reply: {
        calls: [{ name: 'search_tools', arguments: { query: 'select:write_study_report' } }],
      },
    },
    {
      when: { user, after_tool: 'search_tools' },
      reply: {
        calls: [
          {
            name: 'write_study_report',
            arguments: {
              markdown:
                `# What sets the period\n\nThe arm length does, as ` +
                `[the last result](science-entry://${study}/${result}) shows.\n\n` +
                `## What was tried\n\nThe weight changed nothing.\n\n<!-- checks-table -->\n`,
            },
          },
        ],
        delay_s: 6,
      },
    },
    { when: { user, after_tool: 'write_study_report' }, reply: { text: 'Written.' } },
    {
      when: { user, step: 0 },
      reply: { calls: [{ name: 'query_log', arguments: { filter: { study } } }], delay_s: 3 },
    },
  ];
};
