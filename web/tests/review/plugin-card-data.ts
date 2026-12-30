import {
  behaviorQuestionSchema,
  pluginFileChangesSchema,
  pluginQuestionSchema,
  pluginReviewSchema,
  type OpenPluginQuestion,
  type PendingInteraction,
  type PluginFileChanges,
  type PluginReview,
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
    approved_methods: ['POST api.example.org'],
    approved_sign_ins: ['ndp ndp.example.org'],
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
  /** A data function wants more than its card says: another method, or a sign-in. */
  'plugin-view-method': plain(
    'plugin-view-method',
    'plugin_view_host',
    {
      host: 'api.example.org',
      place: 'internet',
      plugin: 'crystals',
      view: 'Structures',
      method: 'POST',
    },
    {
      consent: { scope: 'plugin_host', plugin: 'Crystals', host: 'api.example.org', lasting: true },
    },
  ),
  'plugin-view-sign-in': plain(
    'plugin-view-sign-in',
    'plugin_view_host',
    { host: 'ndp.example.org', place: 'internet', plugin: 'crystals', view: '', sign_in: 'ndp' },
    {
      consent: { scope: 'plugin_host', plugin: 'Crystals', host: 'ndp.example.org', lasting: true },
    },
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

const SOURCE = 'ai.iowarp.clio/source';
const RULE = `    """Asks before a command that deletes files, so that a run is not lost by a slip."""`;
const pluginPy = (confirm: string) => `from clio import On, Plugin, Power, Tab, hook

from .lib import words

LIMITS = {"runs": 50, "seconds": 2.5}


@hook(On.tool_call, title="Ask before deleting files", tools="shell_bash", may=[Power.ask])
def confirm_delete(ev):
${RULE}
    if "rm " in ev.arguments["command"]:
        ${confirm}


class LabSafety(Plugin):
    """Asks before deleting files, and lists the runs of the lab in a tab beside the chat."""

    title = "Lab Safety"
    network = ["log.example.org"]
    tabs = [Tab("runs", title="Runs", page="pages/runs.html")]
    hooks = [confirm_delete]
`;
const BEFORE = 'return hook.ask("This deletes files. Run it?")';
const AFTER =
  'return hook.ask(words.DELETES, options=["Delete", "Keep them"], approves=["Delete"])';
const PAGE = `<!doctype html>
<html>
  <head>
    <title>Runs</title>
    <link rel="stylesheet" href="runs.css" />
  </head>
  <body><ul id="runs"></ul><script type="module" src="runs.js"></script></body>
</html>
`;
const README = `# Lab Safety

Asks before a command that deletes files. See [the page](pages/runs.html).

| Rule | When |
| --- | --- |
| Ask before deleting files | \`rm\` in a command |
`;

/** What `GET /v1/plugins/{name}/review` answers: a packaged plugin with folders of every kind. */
export function pluginReview(): PluginReview {
  return pluginReviewSchema.parse({
    name: 'lab-safety',
    reach: ['files', 'network'],
    files: {
      [`${SOURCE}/README.md`]: README,
      [`${SOURCE}/lib/words.py`]: 'DELETES = "This deletes files. Run it?"\n',
      [`${SOURCE}/pages/runs.css`]: 'li { padding: 4px; }\n',
      [`${SOURCE}/pages/runs.html`]: PAGE,
      [`${SOURCE}/pages/runs.js`]:
        'const runs = await clio.data("runs");\nfor (const run of runs) add(run.title);\n',
      [`${SOURCE}/plugin.py`]: pluginPy(AFTER),
      'plugin.json': '{\n  "name": "lab-safety",\n  "version": "2.0.0"\n}\n',
    },
  });
}

/** What `GET /v1/plugins/mine/changes` answers. */
export function pluginChanges(): PluginFileChanges {
  return pluginFileChangesSchema.parse({
    changed: ['plugin.py'],
    unified: `--- a/plugin.py
+++ b/plugin.py
@@ -1,4 +1,6 @@
 from clio import On, Plugin, Power, Tab, hook
 
+from .lib import words
+
 LIMITS = {"runs": 50, "seconds": 2.5}
 
@@ -10,5 +12,5 @@
     """Asks before a command that deletes files, so that a run is not lost by a slip."""
     if "rm " in ev.arguments["command"]:
-        ${BEFORE}
+        ${AFTER}
 
`,
  });
}
