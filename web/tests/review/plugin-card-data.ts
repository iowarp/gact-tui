import {
  behaviorQuestionSchema,
  pluginQuestionSchema,
  type OpenPluginQuestion,
  type PendingInteraction,
} from '@clio/core/v3';
import behaviorAsks from '../../../packages/core/src/v3/fixtures/hook-question/card.json';
import changingCard from '../../../packages/core/src/v3/fixtures/plugin-card/changing_hook.json';
import changing from '../../../packages/core/src/v3/fixtures/plugin-card/changing_hook_difference.json';
import flow from '../../../packages/core/src/v3/fixtures/plugin-card/question_marketplace_flow.json';
import change from '../../../packages/core/src/v3/fixtures/plugin-card/question_change.json';
import newTab from '../../../packages/core/src/v3/fixtures/plugin-card/question_new_tab.json';
import project from '../../../packages/core/src/v3/fixtures/plugin-card/question_project.json';
import signIns from '../../../packages/core/src/v3/fixtures/plugin-card/sign_ins.json';
import viewer from '../../../packages/core/src/v3/fixtures/plugin-card/viewer_and_runtime.json';

/**
 * Every state of a plugin's card, from the golden files clio-agent writes, so what is looked
 * at here is what the service sends.
 */
const row = (id: string, input: unknown, hook?: unknown): PendingInteraction =>
  ({
    id: `permission:${id}`,
    kind: 'permission',
    owner_session_id: 'sess_root',
    attended_session_id: 'sess_root',
    status: 'pending',
    title: 'Permission required',
    requires_human_response: true,
    source: { protocol: 'native', tool_name: hook ? 'shell_bash' : 'plugin_question' },
    created_at: '2026-12-30T12:00:00Z',
    actions: ['allow', 'deny'],
    payload: {
      permission_id: id,
      tool_call: { tool_name: hook ? 'shell_bash' : 'plugin_question', input },
      ...(hook ? { hook: behaviorQuestionSchema.parse(hook) } : {}),
    },
  }) as PendingInteraction;

const finding = (at: number) =>
  `- **Reads:** the plugin's own "note" records and nothing else (\`plugin.py\` line ${at}).`;
const LONG_REVIEW = [
  '## What the plugin does',
  'It adds a "Runs" tab beside the chat and a tool that counts runs. The tab reads the list back, the oldest first, and shows each as a row (`runs.js` lines 14-21).',
  '## Does the code match the card, and nothing more?',
  'I found nothing beyond the card.',
  ...Array.from({ length: 18 }, (_, index) => finding(index + 4)),
  '## What I could not tell',
  'Nothing is fetched or built while it runs.',
].join('\n\n');

const calm = { problem: null, review: null };
const questions = {
  /** A tab CLIO wrote, on a computer that cannot confine it, with a secret to give. */
  'plugin-new': { ...newTab, containment: 'contained' },
  /** The same in an engine that lets a bare connection out. */
  'plugin-requests-only': { ...newTab, containment: 'requests_only' },
  /** One the service holds to its card. */
  'plugin-confined': {
    ...newTab,
    question_id: 'plugq_confined',
    can_confine: true,
    has_page: false,
    sign_in_states: [],
    sign_ins: [],
    card: changingCard,
    title: 'Lab Safety',
    plugin: 'lab-safety',
  },
  'plugin-sign-ins': {
    ...newTab,
    plugin: 'ndp-viewer',
    can_confine: true,
    containment: 'contained',
    card: signIns,
    sign_in_states: [
      {
        name: 'ndp',
        title: '',
        description: '',
        connection: 'ndp',
        connection_title: 'National Data Platform',
        hosts: ['catalog.example.org', 'files.example.org'],
        views: true,
        state: 'needs_sign_in',
      },
      {
        name: 'tracker',
        title: 'Tracker API key',
        description: 'Under Profile, API keys, on tracker.example.org',
        connection: null,
        connection_title: '',
        hosts: ['tracker.example.org'],
        views: true,
        state: 'needs_secret',
      },
    ],
  },
  'plugin-everything': {
    ...newTab,
    plugin: 'crystals',
    can_confine: true,
    containment: 'contained',
    sign_in_states: [],
    card: viewer,
    packages: [
      { name: 'pymatgen', version: '2026.1.4' },
      { name: 'numpy', version: '2.4.0' },
    ],
    packages_bytes: 81_000_000,
    approved_hosts: ['mirror.example.org'],
  },
  'plugin-change': { ...change, ...calm },
  'plugin-change-wide': { ...change, ...calm, approved_hosts: [], difference: changing },
  'plugin-code-only': {
    ...change,
    ...calm,
    approved_hosts: [],
    difference: { ...change.difference, added: [], removed: [], changed: [] },
  },
  'plugin-problem': change,
  'plugin-lock-outdated': {
    ...change,
    review: null,
    problem: {
      code: 'package_lock_outdated',
      message: 'pymatgen was chosen for Python 3.13.',
    },
  },
  'plugin-reviewing': {
    ...newTab,
    containment: 'contained',
    review: {
      state: 'running',
      model: '',
      started_at: new Date(Date.now() - 12_000).toISOString(),
      text: '',
      error: '',
    },
  },
  /** A long review, still arriving. */
  'plugin-review-arriving': {
    ...newTab,
    containment: 'contained',
    review: {
      state: 'running',
      model: 'claude_code/claude-sonnet-5-5',
      started_at: new Date(Date.now() - 95_000).toISOString(),
      text: LONG_REVIEW.slice(0, 700),
      error: '',
    },
  },
  'plugin-reviewed': {
    ...newTab,
    can_confine: true,
    containment: 'contained',
    answers: change.answers,
    review: {
      state: 'done',
      model: 'claude_code/claude-sonnet-5-5',
      started_at: '2026-12-30T12:00:00Z',
      text: LONG_REVIEW,
      error: '',
    },
  },
  'plugin-flow': flow,
  'plugin-project': project,
  'plugin-foreign': { ...project, card: null, text: [], review_url: '/v1/plugins/bench/review' },
  'plugin-unreadable': { ...project, answers: 'none' },
};
type State = keyof typeof questions;

export const PLUGIN_QUESTIONS = Object.fromEntries(
  Object.entries(questions).map(([state, question]) => [
    state,
    row(state, { ...question, question_id: state }),
  ]),
) as Record<State, PendingInteraction>;

/** What `GET /v1/plugins/questions/{id}` answers in the review. */
export function openQuestion(id: string): OpenPluginQuestion {
  const question = pluginQuestionSchema.parse({ ...questions[id as State], question_id: id });
  return { permission_id: id, session_id: 'sess_root', question };
}

const call = { command: 'rm run_04/raw.h5' };
const [asked] = behaviorAsks.questions;
const plain = (id: string, tool: string, input: unknown, more: object): PendingInteraction => {
  const asked = row(id, input);
  return {
    ...asked,
    source: { protocol: 'native', tool_name: tool },
    payload: { ...asked.payload, tool_call: { tool_name: tool, input }, ...more },
  };
};
export const BEHAVIOR_QUESTIONS = {
  'plugin-own-access': plain(
    'plugin-own-access',
    'plugin_own_access',
    { plugin: 'run-board' },
    { consent: { scope: 'plugin_own_access', plugin: 'Run board', lasting: true } },
  ),
  'plugin-unconfined-tool': plain(
    'plugin-unconfined-tool',
    'list_runs',
    { since: '2026-12-01' },
    { reason: 'plugin_unconfined' },
  ),
  'behavior-options': row('behavior-options', call, behaviorAsks),
  'behavior-plain': row('behavior-plain', call, {
    ids: behaviorAsks.ids,
    questions: [{ ...asked!, options: ['Yes', 'No'], approves: ['Yes'] }],
  }),
  'behavior-two': row('behavior-two', call, {
    ids: ['a', 'b'],
    questions: [
      asked,
      {
        hook: 'quota.over_budget',
        plugin: 'quota',
        title: '',
        question: 'This passes the budget of the day. Go on?',
        options: ['Yes', 'No'],
        approves: ['Yes'],
      },
    ],
    changed: false,
    answered: true,
    result: 'Nothing was deleted.',
    changed_by: [{ hook: 'dry.run', plugin: 'dry-run', title: 'Only pretend', did: 'answer' }],
  }),
};
