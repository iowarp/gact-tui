/**
 * Synthetic Code-surface review data shaped like the live GACT stream: fx `code.tool.update`
 * frames carrying backend-authored `ToolInvocation` / `ToolPresentation`, relay permission rows
 * with their `approval.*` stream projections, and git diffs. Large on purpose, so the thread
 * and the inspector are reviewed at scale.
 */

export const REPO_ROOT = '/workspace/station-pipeline';
export const BASE_COMMIT = '6f612c25b654b72fc3f78a3412d220524cb00594';

const pad = (n) => String(n).padStart(3, '0');

/** One synthetic Python module of `lines` lines; `variant` changes every seventh line. */
export function moduleSource(name, lines, variant = 0) {
  return Array.from({ length: lines }, (_, i) =>
    i % 7 === 3 && variant
      ? `    value_${pad(i)} = normalise(row["${name}_${i}"], scale=${variant})`
      : `    value_${pad(i)} = row["${name}_${i}"]`,
  ).join('\n');
}

/** A unified git diff of the whole file between two variants, as `git diff` prints it. */
function fileDiff(path, before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  const body = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i] === b[i]) body.push(` ${a[i]}`);
    else {
      if (a[i] !== undefined) body.push(`-${a[i]}`);
      if (b[i] !== undefined) body.push(`+${b[i]}`);
    }
  }
  return [
    `diff --git a/${path} b/${path}`,
    'index f905fb9..717f7ed 100644',
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${a.length} +1,${b.length} @@`,
    ...body,
  ].join('\n');
}

function changed(path, insertions, deletions, status = 'M') {
  return {
    path,
    status,
    staged: false,
    unstaged: status !== '??',
    untracked: status === '??',
    insertions,
    deletions,
  };
}

/** The review worktree: one 420-line change, several small ones and an untracked file. */
export function reviewChanges() {
  const files = [];
  const diffs = new Map();
  const add = (path, lines, variant) => {
    const before = moduleSource(path.replace(/\W/gu, '_'), lines);
    const after = moduleSource(path.replace(/\W/gu, '_'), lines, variant);
    const diff = fileDiff(path, before, after);
    const count = diff
      .split('\n')
      .filter((line) => line.startsWith('-') && !line.startsWith('---')).length;
    files.push(changed(path, count, count));
    diffs.set(path, diff);
  };
  add('src/pipeline/normalise.py', 420, 2);
  for (const [index, name] of ['ingest', 'calibrate', 'quality', 'export', 'report'].entries())
    add(`src/pipeline/${name}.py`, 30 + index * 12, index + 3);
  add('tests/test_normalise_with_a_deliberately_long_name_for_wrapping_checks.py', 24, 4);
  files.push(changed('notes/scratch.txt', 0, 0, '??'));
  return { files, diffs };
}

/** The live fixture turn's single change, applied after its edit settles. */
export function turnChange() {
  const before = 'def add(a, b):\n    return a - b\n\n\ndef mul(a, b):\n    return a * b';
  const after = before.replace('a - b', 'a + b');
  return { file: changed('calc.py', 1, 1), diff: fileDiff('calc.py', before, after) };
}

/** Build a backend-shaped `ToolInvocation` with standard `ToolPresentation` for fixtures. */
export function fixtureTool(
  sessionId,
  id,
  {
    name,
    state,
    input = {},
    action,
    subject,
    summary = '',
    status,
    diagnostic,
    blocks = [],
    error,
    duration_ms,
  },
) {
  return {
    id,
    session_id: sessionId,
    name,
    state,
    input,
    ...(state === 'pending' || state === 'running'
      ? { started_at: new Date().toISOString() }
      : {
          started_at: '2026-12-02T13:51:30.000000+00:00',
          completed_at: '2026-12-02T13:51:32.000000+00:00',
        }),
    ...(duration_ms !== undefined ? { duration_ms } : {}),
    ...(error ? { error } : {}),
    presentation: {
      action,
      ...(subject ? { subject } : {}),
      summary,
      ...(status ? { status } : {}),
      ...(diagnostic ? { diagnostic } : {}),
      blocks,
    },
  };
}

const fileLink = (path) => ({
  id: 'file-link',
  type: 'link',
  target: 'file',
  uri: path,
  label: path.split('/').at(-1),
});
const toolEv = (id, fields, tool) => [
  'code.tool.update',
  { toolCallId: id, ...fields, ...(tool ? { tool } : {}) },
];
const delta = (type, value) => [type, { text: value }];

/** The v3 stream's `approval.upserted` projection of a relay permission row. */
export function approvalUpserted(row) {
  return {
    id: row.id,
    session_id: row.session_id,
    tool_name: row.tool_call.tool_name,
    input: row.tool_call.input,
    summary: row.summary ?? 'Protected action requires approval',
    status: 'pending',
    created_at: row.created_at,
    invocation_id: row.tool_call.input.tool_call_id,
  };
}

/** The v3 stream's `approval.resolved` projection. */
export function approvalResolved(id, action) {
  return {
    id,
    action,
    status: action.startsWith('allow') ? 'approved' : 'denied',
    resolved_at: new Date().toISOString(),
  };
}

/** A relay permission row, as `GET /v1/permissions` returns it. */
export function permissionRow(sessionId, id, toolCallId, kind, title, extra = {}) {
  return {
    id,
    session_id: sessionId,
    status: 'pending',
    created_at: '2026-12-02T13:51:30.000000+00:00',
    tool_call: {
      tool_name: `acp:${kind}`,
      input: {
        tool_call_id: toolCallId,
        title,
        kind,
        locations: extra.path ? [extra.path] : [],
        total_locations: extra.path ? 1 : 0,
        input_excerpt: JSON.stringify(
          extra.input ?? (extra.path ? { path: extra.path } : { action: 'run', command: title }),
        ),
      },
    },
    summary: `${title} call: acp:${kind}`,
  };
}

const longOutput = Array.from(
  { length: 160 },
  (_, i) => `tests/test_${pad(i)}.py::test_station_${pad(i)} ${i % 23 === 5 ? 'FAILED' : 'PASSED'}`,
).join('\n');

const searchHits = Array.from(
  { length: 60 },
  (_, i) => `src/pipeline/module_${pad(i)}.py:${i * 3 + 12}:    value = normalise(row, scale=${i})`,
).join('\n');

const readBody = moduleSource('norm', 80);

export function reviewThread(sessionId) {
  const edited = reviewChanges().diffs.get('src/pipeline/normalise.py') ?? '';
  const permissions = [
    {
      ...permissionRow(sessionId, 'perm_review_run', 'call_run', 'execute', 'pytest -q'),
      status: 'resolved',
      action: 'allow',
    },
    {
      ...permissionRow(sessionId, 'perm_review_edit', 'call_edit', 'edit', 'Edit normalise.py', {
        path: 'src/pipeline/normalise.py',
      }),
      status: 'resolved',
      action: 'allow_session',
    },
    {
      ...permissionRow(sessionId, 'perm_review_rm', 'call_rm', 'execute', 'rm -rf build/'),
      status: 'resolved',
      action: 'deny',
    },
    permissionRow(sessionId, 'perm_review_pending', 'call_pending', 'edit', 'Edit export.py', {
      path: 'src/pipeline/export.py',
    }),
  ];
  const requested = (index) => ['approval.upserted', approvalUpserted(permissions[index])];
  const resolved = (index) => [
    'approval.resolved',
    approvalResolved(permissions[index].id, permissions[index].action),
  ];
  const t = (id, spec) => fixtureTool(sessionId, id, spec);
  const runBytes = Buffer.byteLength(longOutput);
  const events = [
    ['code.turn.started', { turn_id: 'msg_review_1' }],
    delta('code.thought.delta', 'The normaliser scales twice. Find every call site first.'),
    delta('code.message.delta', 'I will find where the scale is applied, then run the suite.'),
    toolEv(
      'call_search',
      { name: 'grep', kind: 'search', status: 'completed' },
      t('call_search', {
        name: 'grep',
        state: 'succeeded',
        input: { pattern: 'normalise(', path: 'src' },
        action: 'Search text',
        subject: 'query',
        blocks: [
          { id: 'query', type: 'text', text: 'normalise(' },
          { id: 'matches', type: 'code', text: searchHits },
        ],
      }),
    ),
    toolEv(
      'call_read',
      { name: 'read_file', kind: 'read', status: 'completed' },
      t('call_read', {
        name: 'read_file',
        state: 'succeeded',
        input: { path: 'src/pipeline/normalise.py' },
        action: 'Read',
        subject: 'file-link',
        blocks: [
          fileLink('src/pipeline/normalise.py'),
          { id: 'file', type: 'code', text: readBody, start_line: 1, language: 'python' },
        ],
      }),
    ),
    toolEv(
      'call_run',
      { name: 'shell', kind: 'execute', status: 'pending' },
      t('call_run', {
        name: 'shell',
        state: 'pending',
        input: { command: 'pytest -q' },
        action: 'Run',
        subject: 'command',
        blocks: [
          { id: 'command', type: 'text', text: 'pytest -q', label: 'pytest -q' },
          { id: 'terminal', type: 'terminal', command: 'pytest -q', path: '', text: '' },
        ],
      }),
    ),
    requested(0),
    resolved(0),
    toolEv(
      'call_run',
      { status: 'completed' },
      t('call_run', {
        name: 'shell',
        state: 'succeeded',
        input: { command: 'pytest -q', cwd: REPO_ROOT },
        action: 'Run',
        subject: 'command',
        status: 'failed',
        summary: `${runBytes} of ${runBytes * 6 + 412} bytes shown`,
        duration_ms: 1840,
        blocks: [
          { id: 'command', type: 'text', text: 'pytest -q', label: 'pytest -q' },
          {
            id: 'terminal',
            type: 'terminal',
            command: 'pytest -q',
            path: '',
            text: longOutput,
            exit_code: 1,
            timed_out: false,
          },
          { id: 'permission-decision', type: 'text', label: 'Decision', text: 'Allowed once' },
        ],
      }),
    ),
    toolEv(
      'call_edit',
      { name: 'edit_file', kind: 'edit', status: 'pending' },
      t('call_edit', {
        name: 'edit_file',
        state: 'pending',
        input: { path: 'src/pipeline/normalise.py' },
        action: 'Edit',
        subject: 'file-link',
        blocks: [fileLink('src/pipeline/normalise.py')],
      }),
    ),
    requested(1),
    resolved(1),
    toolEv(
      'call_edit',
      { status: 'completed' },
      t('call_edit', {
        name: 'edit_file',
        state: 'succeeded',
        input: { path: 'src/pipeline/normalise.py' },
        action: 'Edit',
        subject: 'file-link',
        blocks: [
          fileLink('src/pipeline/normalise.py'),
          { id: 'diff', type: 'diff', text: edited, path: 'src/pipeline/normalise.py' },
          {
            id: 'permission-decision',
            type: 'text',
            label: 'Decision',
            text: 'Allowed for this thread',
          },
        ],
      }),
    ),
    toolEv(
      'call_rm',
      { name: 'shell', kind: 'execute', status: 'pending' },
      t('call_rm', {
        name: 'shell',
        state: 'pending',
        input: { command: 'rm -rf build/' },
        action: 'Run',
        subject: 'command',
        blocks: [
          { id: 'command', type: 'text', text: 'rm -rf build/', label: 'rm -rf build/' },
          { id: 'terminal', type: 'terminal', command: 'rm -rf build/', path: '', text: '' },
        ],
      }),
    ),
    requested(2),
    resolved(2),
    toolEv(
      'call_rm',
      { status: 'failed' },
      t('call_rm', {
        name: 'shell',
        state: 'denied',
        input: { command: 'rm -rf build/' },
        action: 'Run',
        subject: 'command',
        error: 'Permission denied by the user.',
        blocks: [
          { id: 'command', type: 'text', text: 'rm -rf build/', label: 'rm -rf build/' },
          { id: 'terminal', type: 'terminal', command: 'rm -rf build/', path: '', text: '' },
        ],
      }),
    ),
    toolEv(
      'call_glob',
      { name: 'glob_files', kind: 'search', status: 'completed' },
      t('call_glob', {
        name: 'glob_files',
        state: 'succeeded',
        input: { glob: 'tests/**/test_*.py' },
        action: 'Find files',
        subject: 'query',
        blocks: [
          { id: 'query', type: 'text', text: 'tests/**/test_*.py' },
          { id: 'matches', type: 'code', text: 'No files matched.' },
        ],
      }),
    ),
    toolEv('call_internal', { internal: true }),
    delta(
      'code.message.delta',
      '\n\nThe double scale is gone. One test file still fails on fixtures.',
    ),
    ['code.turn.completed', { turn_id: 'msg_review_1', stop_reason: 'end_turn', error: null }],
    ['code.turn.started', { turn_id: 'msg_review_2' }],
    delta('code.message.delta', 'Running the slow integration suite.'),
    toolEv(
      'call_slow',
      { name: 'shell', kind: 'execute', status: 'cancelled' },
      t('call_slow', {
        name: 'shell',
        state: 'cancelled',
        input: { command: 'pytest -m slow --maxfail=1' },
        action: 'Run',
        subject: 'command',
        blocks: [
          {
            id: 'command',
            type: 'text',
            text: 'pytest -m slow --maxfail=1',
            label: 'pytest -m slow --maxfail=1',
          },
          {
            id: 'terminal',
            type: 'terminal',
            command: 'pytest -m slow --maxfail=1',
            path: '',
            text: '',
          },
        ],
      }),
    ),
    ['code.turn.steered', { text: 'Skip the network tests.', delivery: 'session/prompt' }],
    ['code.turn.cancelled', { turn_id: 'msg_review_2' }],
    ['code.turn.started', { turn_id: 'msg_review_3' }],
    toolEv(
      'call_lost',
      { name: 'shell', kind: 'execute', status: 'failed' },
      t('call_lost', {
        name: 'shell',
        state: 'failed',
        input: { command: 'make docs' },
        action: 'Run',
        subject: 'command',
        status: 'interrupted',
        diagnostic: 'The turn ended before this call reported a result.',
        blocks: [
          { id: 'command', type: 'text', text: 'make docs', label: 'make docs' },
          { id: 'terminal', type: 'terminal', command: 'make docs', path: '', text: '' },
          {
            id: 'interrupted',
            type: 'text',
            severity: 'warning',
            text: 'The turn ended before this call reported a result.',
          },
        ],
      }),
    ),
    [
      'code.turn.completed',
      {
        turn_id: 'msg_review_3',
        stop_reason: 'error',
        error: 'The engine exited unexpectedly (code 137).',
      },
    ],
    ['code.turn.started', { turn_id: 'msg_review_4' }],
    delta('code.message.delta', 'Next I will update the export module to the new scale.'),
    toolEv(
      'call_pending',
      { name: 'edit_file', kind: 'edit', status: 'pending' },
      t('call_pending', {
        name: 'edit_file',
        state: 'pending',
        input: { path: 'src/pipeline/export.py', old_string: 'scale=1', new_string: 'scale=2' },
        action: 'Edit',
        subject: 'file-link',
        blocks: [
          fileLink('src/pipeline/export.py'),
          {
            id: 'diff',
            type: 'diff',
            text: '@@ -1,1 +1,1 @@\n-scale=1\n+scale=2',
            path: 'src/pipeline/export.py',
          },
        ],
      }),
    ),
    requested(3),
  ];
  return { events, permissions, editedDiff: edited };
}

export const STREAM_DONE_SENTINEL = 'STREAM_DONE_SENTINEL_3K';

function chunkDeltas(text, size = 10) {
  const parts = [];
  for (let i = 0; i < text.length; i += size) parts.push(text.slice(i, i + size));
  return parts;
}

const makeCodeFence = (lang, name, lines, variant) =>
  `\`\`\`${lang}\n${lang === 'typescript' ? `export function ${name}(rows: Record<string, number>[]) {\n` : `def ${name}(rows):\n`}${moduleSource(name, lines, variant)}\n${lang === 'typescript' ? '  return rows.length;\n}' : '    return rows'}\n\`\`\``;

/** Build `turns` prior user/assistant turns (2 * turns messages) with persisted timelines. */
export function streamingThreadHistory(sessionId, turns = 40) {
  const baseEpoch = Date.parse('2026-12-02T12:00:00.000Z');
  const iso = (seconds) => new Date(baseEpoch + seconds * 1000).toISOString();
  const messages = [];
  for (let i = 0; i < turns; i += 1) {
    const n = i + 1;
    const turnId = `msg_hist_${pad(n)}`;
    const file = `src/pipeline/stage_${pad(n % 12)}.py`;
    const callId = `call_hist_${pad(n)}`;
    const thought = `Checking stage ${n % 12} calibration bounds and residual drift for batch ${n}.`;
    const prose =
      `Reviewed \`${file}\` for batch ${n}: vertical residuals stay within **${(0.12 + (n % 9) * 0.03).toFixed(2)} mm** ` +
      `across ${18 + (n % 7)} stations with matching quality masks.` +
      (n % 3 === 0 ? `\n\n${makeCodeFence('python', `verify_batch_${n}`, 6, n % 2)}` : '');
    messages.push(
      {
        id: turnId,
        session_id: sessionId,
        turn_id: turnId,
        role: 'user',
        created_at: iso(i * 90),
        blocks: [{ id: `${turnId}:text`, type: 'text', text: `Step ${n}: inspect \`${file}\` for batch ${n}.` }],
      },
      {
        id: `${turnId}_asst`,
        session_id: sessionId,
        turn_id: turnId,
        role: 'assistant',
        created_at: iso(i * 90 + 12),
        completed_at: iso(i * 90 + 45),
        stop_reason: 'end_turn',
        blocks: [{ id: `${turnId}_asst:text`, type: 'text', text: prose }],
        metadata: {
          code_timeline: [
            ...chunkDeltas(thought, 24).map((text) => ({ type: 'code.thought.delta', payload: { text } })),
            {
              type: 'code.tool.update',
              payload: {
                toolCallId: callId,
                name: 'read_file',
                kind: 'read',
                status: 'completed',
                tool: fixtureTool(sessionId, callId, {
                  name: 'read_file',
                  state: 'succeeded',
                  input: { path: file },
                  action: 'Read',
                  subject: 'file-link',
                  duration_ms: 42 + (n % 25),
                  blocks: [fileLink(file), { id: 'file', type: 'code', text: moduleSource(`stage_${n % 12}`, 16, n % 2), start_line: 1, language: 'python' }],
                }),
              },
            },
            ...chunkDeltas(prose, 28).map((text) => ({ type: 'code.message.delta', payload: { text } })),
            { type: 'code.turn.completed', payload: { turn_id: turnId, stop_reason: 'end_turn', error: null } },
          ],
        },
      },
    );
  }
  return messages;
}

/** One realistic fast-streaming turn (~3k tokens, ~1,200 deltas) mixing thoughts, prose, fenced code, and 3 tools. */
export function fastStreamTurnEvents(sessionId, turnId) {
  const events = [['code.turn.started', { turn_id: turnId }]];
  const pushDeltas = (type, text) => {
    for (const part of chunkDeltas(text, 10)) events.push(delta(type, part));
  };
  const pushTool = (suffix, name, kind, action, subject, input, doneBlocks, duration_ms) => {
    const id = `${turnId}_${suffix}`;
    const startBlocks = doneBlocks.slice(0, 1);
    events.push(
      toolEv(id, { name, kind, status: 'in_progress' }, fixtureTool(sessionId, id, { name, state: 'running', input, action, subject, blocks: startBlocks })),
      toolEv(id, { name, kind, status: 'completed' }, fixtureTool(sessionId, id, { name, state: 'succeeded', input, action, subject, duration_ms, blocks: doneBlocks })),
    );
  };
  const stageMatrix = Array.from(
    { length: 34 },
    (_, i) =>
      `- **Stage ${pad(i + 1)}** (\`src/pipeline/stage_${pad(i % 12)}.py\`): verified single-pass scaling across ${24 + i * 3} station windows; mean residual ${(0.08 + i * 0.007).toFixed(3)} mm, max drift ${(0.19 + (i % 5) * 0.02).toFixed(3)} mm, provenance intact.`,
  ).join('\n');

  pushDeltas('code.thought.delta', 'Tracing double-scaling regression across ingest, normalise, and export. Read normalise.py, patch single-pass calibration, and verify stream coalescing.');
  pushDeltas('code.message.delta', '### Root cause analysis\n\nThe station pipeline applies `reference_scale` twice across `ingest.load_batch` and `normalise.calibrate_series`, doubling RMS residuals on every seventh row.\n\n');
  pushTool('read', 'read_file', 'read', 'Read', 'file-link', { path: 'src/pipeline/normalise.py' }, [fileLink('src/pipeline/normalise.py'), { id: 'file', type: 'code', text: readBody, start_line: 1, language: 'python' }], 34);
  pushDeltas('code.message.delta', `### Calibration module update\n\nSingle-pass scaling keeps units consistent across all 12 stages and rejects gaps above 300 seconds:\n\n${makeCodeFence('python', 'calibrate_series', 36, 2)}\n\n1. Non-finite reference scales raise \`ValueError\` immediately.\n2. Flagged quality rows skip gap evaluation.\n3. Residual aggregation streams without intermediate copies.\n\n`);
  pushTool('edit', 'edit_file', 'edit', 'Edit', 'file-link', { path: 'src/pipeline/normalise.py' }, [fileLink('src/pipeline/normalise.py'), { id: 'diff', type: 'diff', text: '@@ -12,2 +12,2 @@\n-    return row["value"] * scale * scale\n+    return (row["value"] / row["scale"]) * reference_scale', path: 'src/pipeline/normalise.py' }], 58);
  pushDeltas('code.thought.delta', 'Verify display-frame stream coalescing and identity preservation across historical blocks.');
  pushDeltas('code.message.delta', `### Stream coalescing and structural sharing\n\nCoalescing SSE frames per display frame with copy-on-write state preserves object identity for prior turns:\n\n${makeCodeFence('typescript', 'coalesceDisplayFrames', 34, 3)}\n\n### Stage-by-stage verification matrix\n\n${stageMatrix}\n\n### Regression test coverage\n\n${makeCodeFence('python', 'test_single_pass_calibration', 26, 4)}\n\n`);
  pushTool('run', 'shell', 'execute', 'Run', 'command', { command: 'pytest -q tests/test_normalise.py', cwd: REPO_ROOT }, [{ id: 'command', type: 'text', text: 'pytest -q tests/test_normalise.py', label: 'pytest -q tests/test_normalise.py' }, { id: 'terminal', type: 'terminal', command: 'pytest -q tests/test_normalise.py', path: '', text: '48 passed in 0.49s', exit_code: 0, timed_out: false }], 486);
  pushDeltas('code.message.delta', `### Final summary\n\nAll 48 calibration tests pass in 0.49 s across all 40 prior turns. Completion marker: ${STREAM_DONE_SENTINEL}.\n`);
  events.push(['code.turn.completed', { turn_id: turnId, stop_reason: 'end_turn', error: null }]);
  return events;
}

