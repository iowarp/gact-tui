import { scienceLogSchema, type ScienceStudy } from '@clio/core/v3';
import { describe, expect, it } from 'vitest';
import { mergeScienceEntries } from '@/lib/streaming/science-log-updates';

const hex = (n: number) => n.toString(16).padStart(12, '0');
const id = (n: number) => `e_${hex(n)}`;
const call = (n: number) => `call_${hex(n)}`;

const entry = (
  n: number,
  branch: string,
  type: string,
  fields: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) => ({
  id: id(n),
  study: id(1),
  branch,
  session: branch,
  type,
  fields,
  links: [],
  status: '',
  created_at: `2026-10-27T10:${String(n).padStart(2, '0')}:00Z`,
  invocation: call(n),
  ...extra,
});

/** A study: the root asks, two steps test one hypothesis each, and one step forks. */
const study = scienceLogSchema.parse({
  session_id: 'sess_root',
  in_study: true,
  study: id(1),
  root_session_id: 'sess_root',
  branches: [
    { session_id: 'sess_root', title: 'Decay study', agent: 'clio/science', relation: 'root' },
    {
      session_id: 'sess_h1',
      title: 'Linear trial',
      relation: 'step',
      parent_session_id: 'sess_root',
      workflow_step: 'h1',
      handle: 'task_h1',
      task_status: 'completed',
      node_folder: '/work/study/h1',
    },
    {
      session_id: 'sess_h2',
      title: 'Quadratic trial',
      relation: 'step',
      parent_session_id: 'sess_root',
      workflow_step: 'h2',
      handle: 'task_h2',
      task_status: 'running',
    },
    {
      session_id: 'sess_h2f',
      title: 'Cubic trial',
      relation: 'fork',
      parent_session_id: 'sess_root',
      fork_of_session_id: 'sess_h2',
      workflow_step: 'h2~1',
      handle: 'task_h2f',
      task_status: 'running',
      note: 'pursue the cubic law instead',
    },
  ],
  entries: [
    entry(
      1,
      'sess_root',
      'question',
      { statement: 'Which law governs the decay rate?' },
      { status: 'open' },
    ),
    entry(
      2,
      'sess_root',
      'hypothesis',
      { claim: 'The rate is linear in load', refuting_prediction: 'Curvature above 5%' },
      { status: 'supported', links: [{ relation: 'answers', to: id(1) }] },
    ),
    entry(
      3,
      'sess_root',
      'hypothesis',
      { claim: 'The rate is quadratic in load', refuting_prediction: 'A straight fit' },
      { status: 'refuted', links: [{ relation: 'answers', to: id(1) }] },
    ),
    entry(
      4,
      'sess_h1',
      'experiment',
      { method: 'Sweep the load over five levels' },
      {
        links: [{ relation: 'tests', to: id(2) }],
      },
    ),
    entry(
      5,
      'sess_h1',
      'observation',
      {
        from_calls: [`call:sess_h1/${call(40)}`],
        measurements: [{ metric: 'rate', value: 0.42, unit: '1/s' }],
        lineage: [
          {
            call_id: call(40),
            tool: 'run_trial',
            completed_at: '2026-10-27T10:04:30Z',
            result_sha256: 'abcdef0123456789abcdef',
          },
        ],
      },
      { links: [{ relation: 'observes', to: id(4) }] },
    ),
    entry(
      6,
      'sess_h1',
      'evidence',
      { interpretation: 'A straight fit holds', strength: 'strong' },
      {
        links: [
          { relation: 'interprets', to: id(5) },
          { relation: 'supports', to: id(2) },
        ],
      },
    ),
    entry(7, 'sess_h2f', 'observation', {
      measurements: [{ metric: 'rate', value: 0.44, unit: '1/s' }],
      derived_from: id(5),
    }),
    entry(8, 'sess_root', 'conclusion', {
      claims: [{ text: 'The linear law holds', cites: [id(6)] }],
      confidence: 'high',
      caveats: 'Five load levels only',
      relation: 'answers',
    }),
  ],
}) as ScienceStudy;

describe('Science log tab', () => {
  it('merges a live entry into the read and defers one from an unknown branch', () => {
    const live = { ...study.entries[1]!, id: id(9), status: 'open' };
    const merged = mergeScienceEntries(study, [live]);
    expect(merged?.in_study && merged.entries.at(-1)?.id).toBe(id(9));
    expect(mergeScienceEntries(study, [{ ...live, branch: 'sess_new' }])).toBeUndefined();
    expect(mergeScienceEntries({ session_id: 's', in_study: false }, [live])).toBeUndefined();
  });
});
