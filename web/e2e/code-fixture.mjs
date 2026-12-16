/**
 * Test-only Code surface: every `/v1/code` route the browser calls, the code sessions'
 * transcript, event stream and relay permissions, and a WebSocket shell on
 * `clio.terminal.v1`. Unknown ids answer the way GACT does (typed 404 or 409).
 */
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import {
  BASE_COMMIT,
  REPO_ROOT,
  approvalResolved,
  approvalUpserted,
  fastStreamTurnEvents,
  fixtureTool,
  permissionRow,
  reviewChanges,
  reviewThread,
  streamingThreadHistory,
  turnChange,
} from './code-fixture-data.mjs';

const REVIEW = 'sess_code_review';
const LIVE = 'sess_code_live';
const STREAM = 'sess_code_stream';
const LEASED = 'sess_code_terminal';
const FAST_STREAM_DELTAS_PER_SEC = 400;
const TERMINAL_PROTOCOL = 'clio.terminal.v1';
/** Files main changed after the review thread branched; landing commits that touch them conflicts. */
const BASE_MOVED_PATHS = ['src/pipeline/normalise.py'];
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

const engines = [
  {
    id: 'fx',
    name: 'fx',
    command: 'fx',
    args: ['acp'],
    auth_mode: 'proxy',
    supports_steer: true,
    supports_load: true,
    available: true,
    resolved_binary: '/usr/local/bin/fx',
    unavailable_reason: '',
    auth_state: 'via_clio_proxy',
    auth_detail: "CLIO's model proxy supplies the session's provider login",
  },
];

const now = () => new Date().toISOString();
const terminalLease = () => ({ lease_id: 'ilease_fixture', who: 'cli', since: now(), pid: 2401 });

function errorBody(code, message, details = {}, recoverable = true) {
  return { error: { error: code, message, details, recoverable } };
}

function sessionRecord(id, title, workspaceId, branch) {
  return {
    id,
    workspace_id: workspaceId,
    title,
    status: 'idle',
    created_at: '2026-12-02T13:51:17.000000+00:00',
    updated_at: '2026-12-02T13:52:30.000000+00:00',
    last_interaction_at: '2026-12-02T13:52:21.000000+00:00',
    message_count: 0,
    parent_session_id: '',
    model: { provider_id: 'codex', model_id: 'gpt-5.6-luna', variant: '' },
    agent: { id: 'standard', mode: '' },
    tokens_input: 38466,
    tokens_output: 273,
    mode: 'edit',
    approval_mode: 'ask',
    metadata: {
      session_kind: 'code',
      code: {
        repo_root: REPO_ROOT,
        worktree_path: `${REPO_ROOT}/.clio/worktrees/${branch}`,
        branch: `clio/${branch}`,
        base_commit: BASE_COMMIT,
        owns_worktree: true,
        engine_id: 'fx',
        auth_mode: 'proxy',
        acp_session_id: `acp_${branch}`,
      },
    },
    archived: false,
    session_kind: 'code',
  };
}

/** One code thread: its record, event log, open streams, permissions, worktree and shell. */
function thread(
  record,
  events = [],
  permissions = [],
  changes = { files: [], diffs: new Map() },
  messages = [],
) {
  return {
    record,
    messages,
    log: events.map(([type, payload], index) => ({
      id: index + 1,
      type,
      payload,
      occurred_at: now(),
    })),
    clients: new Set(),
    permissions,
    files: changes.files,
    diffs: changes.diffs,
    commits: [],
    timers: [],
    running: false,
    terminalOpen: false,
  };
}

/** Encode one server WebSocket frame (unmasked, single fragment). */
function wsFrame(opcode, payload) {
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  const head =
    data.length < 126
      ? Buffer.from([0x80 | opcode, data.length])
      : data.length < 65536
        ? Buffer.from([0x80 | opcode, 126, data.length >> 8, data.length & 0xff])
        : Buffer.concat([
            Buffer.from([0x80 | opcode, 127]),
            Buffer.alloc(4),
            Buffer.from([0, 0, 0, 0]),
          ]);
  if (data.length >= 65536) head.writeUInt32BE(data.length, 6);
  return Buffer.concat([head, data]);
}

/** Decode the complete masked client frames at the front of `buffer`. */
function wsReadFrames(buffer) {
  const frames = [];
  let offset = 0;
  while (buffer.length - offset >= 2) {
    const opcode = buffer[offset] & 0x0f;
    let length = buffer[offset + 1] & 0x7f;
    let cursor = offset + 2;
    if (length === 126) {
      if (buffer.length < cursor + 2) break;
      length = buffer.readUInt16BE(cursor);
      cursor += 2;
    } else if (length === 127) {
      if (buffer.length < cursor + 8) break;
      length = buffer.readUInt32BE(cursor + 4);
      cursor += 8;
    }
    if (buffer.length < cursor + 4 + length) break;
    const mask = buffer.subarray(cursor, cursor + 4);
    const data = Buffer.from(buffer.subarray(cursor + 4, cursor + 4 + length));
    for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
    frames.push({ opcode, data });
    offset = cursor + 4 + length;
  }
  return { frames, rest: buffer.subarray(offset) };
}

export function createCodeFixture({
  sendJson,
  readJson,
  commonHeaders,
  workspaceId,
  agentSessionId,
}) {
  let threads = new Map();
  let created = 0;

  function seed() {
    for (const entry of threads.values()) entry.timers.forEach(clearTimeout);
    const review = reviewThread(REVIEW);
    const streamRecord = sessionRecord(STREAM, 'Fast streaming benchmark', workspaceId, 'code-stream');
    streamRecord.approval_mode = 'bypass';
    const streamHistory = streamingThreadHistory(STREAM, 40);
    streamRecord.message_count = streamHistory.length;
    const leased = sessionRecord(LEASED, 'Check calibration bounds', workspaceId, 'calibration');
    leased.metadata.code.interactive_lease = terminalLease();
    const history = streamingThreadHistory(LEASED, 2);
    leased.message_count = history.length;
    threads = new Map([
      [
        REVIEW,
        thread(
          sessionRecord(REVIEW, 'Normalise station scale', workspaceId, 'code-review'),
          review.events,
          review.permissions,
          reviewChanges(),
        ),
      ],
      [LIVE, thread(sessionRecord(LIVE, 'Fix add', workspaceId, 'code-live'))],
      [STREAM, thread(streamRecord, [], [], { files: [], diffs: new Map() }, streamHistory)],
      [LEASED, thread(leased, [], [], reviewChanges(), history)],
    ]);
    threads.get(REVIEW).running = true;
    threads.get(REVIEW).record.status = 'running';
    created = 0;
  }
  seed();

  function emit(entry, type, payload) {
    const event = { id: entry.log.length + 1, type, payload, occurred_at: now() };
    entry.log.push(event);
    for (const client of entry.clients) writeEvent(client, event);
  }

  function writeEvent(response, event) {
    const data = { type: event.type, occurred_at: event.occurred_at, payload: event.payload };
    response.write(`id: ${event.id}\nevent: ${event.type}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  function later(entry, ms, work) {
    entry.timers.push(setTimeout(work, ms));
  }

  function runFastStreamTurn(entry, turn) {
    const sid = entry.record.id;
    const planned = fastStreamTurnEvents(sid, turn);
    entry.running = true;
    entry.record.status = 'running';
    let index = 0;
    const startedAt = performance.now();
    const tick = () => {
      const target = Math.min(
        planned.length,
        Math.max(index + 1, Math.floor(((performance.now() - startedAt) * FAST_STREAM_DELTAS_PER_SEC) / 1000) + 1),
      );
      while (index < target) {
        const [type, payload] = planned[index];
        index += 1;
        if (type === 'code.turn.completed') {
          finishTurn(entry, turn, payload.stop_reason ?? 'end_turn');
          return;
        }
        emit(entry, type, payload);
      }
      if (index < planned.length) {
        later(entry, 2, tick);
      }
    };
    tick();
  }

  /**
   * A scripted turn: a command that waits for approval, an edit, streamed prose and the
   * session's own engine, model and approval mode, so a config change shows on the next turn.
   */
  function runTurn(entry, prompt) {
    const sid = entry.record.id;
    const turn = `msg_turn_${entry.log.length}`;
    if (sid === STREAM) {
      runFastStreamTurn(entry, turn);
      return;
    }
    const call = `call_${entry.log.length}`;
    const { model, approval_mode: approval } = entry.record;
    entry.running = true;
    entry.record.status = 'running';
    emit(entry, 'code.turn.started', { turn_id: turn });
    emit(entry, 'code.notice', {
      severity: 'info',
      title: '[context] skill descriptions shortened: 14; source=compiled default',
    });
    later(entry, 150, () => {
      emit(entry, 'code.message.delta', {
        text: `Working on "${prompt}" with ${model.provider_id}/${model.model_id} (${entry.record.metadata.code.engine_id}, approval ${approval}).`,
      });
      emit(entry, 'code.tool.update', {
        toolCallId: call,
        name: 'shell',
        kind: 'execute',
        status: 'pending',
        tool: fixtureTool(sid, call, {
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
      });
      const row = permissionRow(sid, `perm_${call}`, call, 'execute', 'pytest -q');
      if (approval === 'bypass' || approval === 'auto-edits') {
        continueTurn(entry, turn, call, 'allow');
        return;
      }
      entry.permissions.push(row);
      entry.pending = { turn, call, id: row.id };
      emit(entry, 'approval.upserted', approvalUpserted(row));
    });
  }

  function continueTurn(entry, turn, call, action) {
    const sid = entry.record.id;
    if (action === 'deny') {
      emit(entry, 'code.tool.update', {
        toolCallId: call,
        status: 'failed',
        tool: fixtureTool(sid, call, {
          name: 'shell',
          state: 'denied',
          input: { command: 'pytest -q' },
          action: 'Run',
          subject: 'command',
          error: 'Permission denied by the user.',
          blocks: [
            { id: 'command', type: 'text', text: 'pytest -q', label: 'pytest -q' },
            { id: 'terminal', type: 'terminal', command: 'pytest -q', path: '', text: '' },
          ],
        }),
      });
    } else {
      const output = '3 passed in 0.41s';
      const decision =
        action === 'allow_session'
          ? 'Allowed for this thread'
          : action === 'allow_workspace'
            ? 'Allowed for this workspace'
            : 'Allowed once';
      emit(entry, 'code.tool.update', {
        toolCallId: call,
        status: 'in_progress',
        tool: fixtureTool(sid, call, {
          name: 'shell',
          state: 'running',
          input: { command: 'pytest -q' },
          action: 'Run',
          subject: 'command',
          blocks: [
            { id: 'command', type: 'text', text: 'pytest -q', label: 'pytest -q' },
            { id: 'terminal', type: 'terminal', command: 'pytest -q', path: '', text: '' },
          ],
        }),
      });
      later(entry, 400, () =>
        emit(entry, 'code.tool.update', {
          toolCallId: call,
          status: 'completed',
          tool: fixtureTool(sid, call, {
            name: 'shell',
            state: 'succeeded',
            input: { command: 'pytest -q', cwd: entry.record.metadata.code.worktree_path },
            action: 'Run',
            subject: 'command',
            duration_ms: 412,
            blocks: [
              { id: 'command', type: 'text', text: 'pytest -q', label: 'pytest -q' },
              {
                id: 'terminal',
                type: 'terminal',
                command: 'pytest -q',
                path: '',
                text: output,
                exit_code: 0,
                timed_out: false,
              },
              { id: 'permission-decision', type: 'text', label: 'Decision', text: decision },
            ],
          }),
        }),
      );
    }
    const edit = `${call}_edit`;
    later(entry, 700, () => {
      const change = turnChange();
      entry.files = [change.file, ...entry.files.filter((file) => file.path !== 'calc.py')];
      entry.diffs.set('calc.py', change.diff);
      emit(entry, 'code.tool.update', {
        toolCallId: edit,
        name: 'edit_file',
        kind: 'edit',
        status: 'completed',
        tool: fixtureTool(sid, edit, {
          name: 'edit_file',
          state: 'succeeded',
          input: {
            path: 'calc.py',
            old_string: '    return a - b',
            new_string: '    return a + b',
          },
          action: 'Edit',
          subject: 'file-link',
          blocks: [
            { id: 'file-link', type: 'link', target: 'file', uri: 'calc.py', label: 'calc.py' },
            {
              id: 'diff',
              type: 'diff',
              text: '@@ -2,1 +2,1 @@\n-    return a - b\n+    return a + b',
              path: 'calc.py',
            },
          ],
        }),
      });
    });
    const words = 'The add function now returns the sum and the suite passes.'.split(' ');
    words.forEach((word, index) =>
      later(entry, 1500 + index * 350, () =>
        emit(entry, 'code.message.delta', { text: ` ${word}` }),
      ),
    );
    later(entry, 1600 + words.length * 350, () => finishTurn(entry, turn, 'end_turn'));
  }

  function finishTurn(entry, turn, stopReason) {
    entry.running = false;
    entry.record.status = 'idle';
    entry.record.message_count += 2;
    emit(entry, 'code.turn.completed', { turn_id: turn, stop_reason: stopReason, error: null });
  }

  /** The branch against its base, as GACT lists it: worktree changes, then committed ones. */
  function branchFiles(entry) {
    const open = new Set(entry.files.map((file) => file.path));
    const committed = entry.commits
      .flatMap((commit) => commit.changes)
      .filter(
        (file, index, all) =>
          !open.has(file.path) && all.findIndex((other) => other.path === file.path) === index,
      );
    return [...entry.files, ...committed];
  }

  function diffFor(entry, path) {
    const files = branchFiles(entry);
    const paths = path ? [path] : files.map((file) => file.path);
    const text = paths
      .map((name) => entry.diffs.get(name) ?? '')
      .filter(Boolean)
      .join('\n');
    return {
      worktree_path: entry.record.metadata.code.worktree_path,
      base_ref: BASE_COMMIT,
      diff_text: text,
      truncated: false,
      total_bytes: Buffer.byteLength(text),
      files: path ? files.filter((file) => file.path === path) : files,
    };
  }

  /** Resolve the id to a code thread, answering GACT's typed error when it is not one. */
  function codeThread(response, sid) {
    const entry = threads.get(sid);
    if (entry) return entry;
    if (sid === agentSessionId) {
      sendJson(
        response,
        errorBody('not_a_code_session', `session ${sid} is not a code session`, {
          session_id: sid,
          session_kind: 'agent',
        }),
        409,
      );
    } else {
      sendJson(
        response,
        errorBody('not_found', `session not found: ${sid}`, { session_id: sid }, false),
        404,
      );
    }
    return null;
  }

  async function handleSession(request, response, url, entry, rest) {
    const sid = entry.record.id;
    const code = entry.record.metadata.code;
    const method = request.method;
    if (rest === '/interactive' && method === 'DELETE') {
      const lease = code.interactive_lease;
      delete code.interactive_lease;
      if (lease) emit(entry, 'code.interactive.closed', { lease_id: lease.lease_id });
      sendJson(response, { session_id: sid, closed: Boolean(lease), lease_id: lease?.lease_id });
      return;
    }
    if (
      code.interactive_lease &&
      method !== 'GET' &&
      (['', '/turns', '/steer', '/rewind', '/config', '/interactive'].includes(rest) ||
        ['/git/land', '/git/revert', '/git/commit'].includes(rest))
    ) {
      sendJson(response, errorBody('code_interactive_open', 'Interactive lease active'), 409);
      return;
    }
    if (rest === '/interactive' && method === 'POST') {
      const lease = terminalLease();
      code.interactive_lease = lease;
      emit(entry, 'code.interactive.opened', lease);
      sendJson(response, { session_id: sid, ...lease });
      return;
    }
    if (rest === '' && method === 'DELETE') {
      if (entry.running) {
        sendJson(
          response,
          errorBody('session_active', 'Stop the running turn before deleting the thread'),
          409,
        );
        return;
      }
      const remove = url.searchParams.get('remove_worktree') !== 'false';
      const dropBranch = url.searchParams.get('delete_branch') !== 'false';
      const lost = entry.files.length || (dropBranch && entry.commits.length);
      const unlanded = remove && url.searchParams.get('discard') !== 'true' && lost;
      if (unlanded) {
        const commits = entry.commits.map(({ sha, subject, files }) => ({ sha, subject, files }));
        const details = {
          uncommitted: entry.files.map((file) => file.path),
          commits,
          branch: code.branch,
        };
        sendJson(
          response,
          errorBody('unlanded_work', 'the thread has work that exists nowhere else', details),
          409,
        );
        return;
      }
      entry.timers.forEach(clearTimeout);
      threads.delete(sid);
      const kept = remove ? null : 'the request kept the worktree';
      sendJson(response, {
        session_id: sid,
        deleted: true,
        worktree_removed: remove,
        branch_deleted: dropBranch,
        kept_reason: kept,
      });
      return;
    }
    if (rest === '/turns' && method === 'POST') {
      const body = await readJson(request);
      if (entry.running) {
        sendJson(
          response,
          errorBody('turn_active', 'a turn is already running', { session_id: sid }),
          409,
        );
        return;
      }
      runTurn(entry, String(body.prompt ?? ''));
      sendJson(response, { accepted: true, session_id: sid }, 202);
      return;
    }
    if (rest === '/references' && method === 'GET') {
      const needle = (url.searchParams.get('q') ?? '').toLowerCase();
      const paths = ['calc.py', 'src/pipeline/normalise.py', 'README.md'];
      const references = paths
        .filter((path) => path.toLowerCase().includes(needle))
        .map((path) => ({
          kind: 'workspace_file',
          id: path,
          label: path.split('/').pop(),
          detail: path,
          media_type: 'text/plain',
          revision: 'fixture',
          navigation: { code_session_id: sid, path },
        }));
      sendJson(response, { references, degradations: [] });
      return;
    }
    if (rest === '/live' && method === 'GET') {
      // The fixture keeps no transcript: the stream replays every event, the open turn's too.
      sendJson(response, { turn_id: null, timeline: [], cursor: '' });
      return;
    }
    if (rest === '/steer' && method === 'POST') {
      const body = await readJson(request);
      if (!entry.running) {
        sendJson(
          response,
          errorBody('steer_rejected', 'no turn is running', { session_id: sid, delivery: 'none' }),
          409,
        );
        return;
      }
      emit(entry, 'code.turn.steered', {
        text: String(body.text ?? ''),
        delivery: 'session/prompt',
      });
      sendJson(response, { accepted: true, delivery: 'session/prompt', detail: '' });
      return;
    }
    if (rest === '/cancel' && method === 'POST') {
      const cancelled = entry.running;
      entry.timers.forEach(clearTimeout);
      entry.timers = [];
      if (cancelled) {
        entry.running = false;
        entry.record.status = 'idle';
        // As the gate does: the waiting row resolves as a system deny, then the relay says why.
        const row = entry.permissions.find((candidate) => candidate.id === entry.pending?.id);
        if (row) {
          Object.assign(row, {
            status: 'resolved',
            action: 'deny',
            reason: 'permission_request_cancelled',
            grantor: 'system',
          });
          emit(entry, 'approval.resolved', approvalResolved(row.id, 'deny'));
          emit(entry, 'code.permission.cancelled', {
            permission_id: row.id,
            tool_call_id: entry.pending.call,
            title: 'pytest -q',
            reason: 'turn_cancelled',
          });
        }
        entry.pending = undefined;
        emit(entry, 'code.turn.cancelled', { turn_id: 'current' });
      }
      sendJson(response, { session_id: sid, cancelled });
      return;
    }
    if (rest === '/config' && method === 'PATCH') {
      const body = await readJson(request);
      if (body.engine_id) code.engine_id = body.engine_id;
      if (body.auth_mode) code.auth_mode = body.auth_mode;
      if (body.provider_id || body.model_id)
        entry.record.model = {
          ...entry.record.model,
          ...(body.provider_id ? { provider_id: body.provider_id } : {}),
          ...(body.model_id ? { model_id: body.model_id } : {}),
        };
      if (body.approval_mode) entry.record.approval_mode = body.approval_mode;
      if (body.mode) entry.record.mode = body.mode;
      entry.record.updated_at = now();
      sendJson(response, { session: entry.record, config: code });
      return;
    }
    if (rest === '/handoff' && method === 'POST') {
      sendJson(response, { session_id: agentSessionId, workspace_id: workspaceId });
      return;
    }
    if (rest === '/git/status' && method === 'GET') {
      sendJson(response, {
        worktree_path: code.worktree_path,
        head_commit: entry.commits.at(-1)?.sha ?? BASE_COMMIT,
        branch: code.branch,
        base_commit: BASE_COMMIT,
        dirty: entry.files.length > 0,
        files: branchFiles(entry),
      });
      return;
    }
    if (rest === '/git/diff' && method === 'GET') {
      sendJson(response, diffFor(entry, url.searchParams.get('path')));
      return;
    }
    if (rest === '/git/revert' && method === 'POST') {
      const body = await readJson(request);
      const paths = Array.isArray(body.paths) ? body.paths : entry.files.map((file) => file.path);
      entry.files = entry.files.filter((file) => !paths.includes(file.path));
      sendJson(response, { reverted_files: paths });
      return;
    }
    if (rest === '/git/commit' && method === 'POST') {
      const body = await readJson(request);
      if (!entry.files.length) {
        sendJson(
          response,
          errorBody('nothing_to_commit', 'the worktree has no changes to commit', {
            worktree_path: code.worktree_path,
          }),
          409,
        );
        return;
      }
      const files = entry.files.map((file) => file.path);
      const changes = entry.files.map((file) => ({
        ...file,
        status: 'M',
        staged: false,
        unstaged: false,
        untracked: false,
      }));
      const sha = `9c1e4b7f3a2d${String(entry.commits.length).padStart(28, '0')}`;
      const message = String(body.message ?? '');
      entry.files = [];
      entry.commits.push({ sha, subject: message.split('\n')[0], files, changes });
      sendJson(response, {
        worktree_path: code.worktree_path,
        commit_sha: sha,
        branch: code.branch,
        message,
        files_changed: files,
      });
      return;
    }
    if (rest === '/git/land' && method === 'POST') {
      await readJson(request);
      // Base moved under files the review thread also changed, so landing it conflicts.
      const conflicts = entry.commits
        .flatMap((commit) => commit.files)
        .filter((path) => BASE_MOVED_PATHS.includes(path));
      const commits = entry.commits.map(({ sha, subject }) => ({ sha, subject }));
      const outcome = conflicts.length ? 'conflicts' : commits.length ? 'squashed' : 'up_to_date';
      const landed = outcome === 'squashed';
      const after = landed ? commits[commits.length - 1].sha : BASE_COMMIT;
      if (landed) entry.commits = [];
      sendJson(response, {
        worktree_path: code.worktree_path,
        branch: code.branch,
        base_branch: 'main',
        outcome,
        landed,
        base_before: BASE_COMMIT,
        base_after: after,
        commits: landed ? commits : [],
        conflicts,
        messages: [],
        updated_checkout: '',
      });
      return;
    }
    if (rest === '/git/push' && method === 'POST') {
      const body = await readJson(request);
      const remote = String(body.remote ?? 'origin');
      sendJson(
        response,
        errorBody('unknown_remote', `remote not configured: ${remote}`, {
          remote,
          available_remotes: [],
        }),
        400,
      );
      return;
    }
    if (rest === '/git/pr' && method === 'POST') {
      sendJson(
        response,
        errorBody(
          'pr_create_failed',
          'gh pr create failed',
          { returncode: 4, stderr: 'To get started with GitHub CLI, please run:  gh auth login' },
          false,
        ),
        500,
      );
      return;
    }
    if (rest === '/terminal' && method === 'GET') {
      if (!entry.terminalOpen) {
        sendJson(
          response,
          errorBody('terminal_not_open', 'no terminal is open', { session_id: sid }),
          404,
        );
        return;
      }
      sendJson(response, terminalInfo(entry, 80, 24));
      return;
    }
    if (rest === '/terminal' && method === 'DELETE') {
      const closed = entry.terminalOpen;
      entry.terminalOpen = false;
      sendJson(response, { session_id: sid, closed });
      return;
    }
    sendJson(response, errorBody('not_found', `no route ${method} ${url.pathname}`), 404);
  }

  function terminalInfo(entry, cols, rows) {
    return {
      session_id: entry.record.id,
      cwd: entry.record.metadata.code.worktree_path,
      shell: '/bin/bash',
      pid: 4242,
      cols,
      rows,
      running: true,
      exit_code: null,
      confined: true,
      sandbox_mechanism: 'landlock',
      sandbox_reason: '',
      started_at: Math.floor(Date.now() / 1000),
    };
  }

  function projectPermission(row) {
    const inp = row.tool_call?.input ?? {};
    const paths = Array.isArray(inp.locations) ? inp.locations.map(String) : [];
    const status =
      row.status === 'pending'
        ? 'pending'
        : row.reason === 'permission_request_cancelled'
          ? 'cancelled'
          : row.action === 'deny'
            ? 'denied'
            : 'answered';
    let parsedInput = inp;
    if (typeof inp.input_excerpt === 'string') {
      try {
        parsedInput = JSON.parse(inp.input_excerpt);
      } catch {
        parsedInput = { input_excerpt: inp.input_excerpt };
      }
    }
    return {
      id: `permission:${row.id}`,
      kind: 'permission',
      owner_session_id: row.session_id,
      attended_session_id: row.session_id,
      status,
      title:
        inp.kind === 'execute'
          ? 'Run a command'
          : inp.kind === 'edit' && paths[0]
            ? `Change ${paths[0]}`
            : inp.title || row.summary,
      requires_human_response: status === 'pending',
      source: {
        protocol: 'native',
        tool_name: row.tool_call?.tool_name ?? '',
        invocation_id: inp.tool_call_id ?? '',
      },
      created_at: row.created_at,
      payload: {
        permission_id: row.id,
        ...(row.action ? { code_action: row.action } : {}),
        tool_call: { tool_name: row.tool_call?.tool_name ?? '', input: parsedInput },
        ...(paths.length
          ? {
              access: {
                folders: [],
                computer: '',
                workspace_id: '',
                operation: '',
                command: '',
                paths,
                cwd: '',
                reason: '',
                access: 'read_write',
                scope: 'workspace',
              },
            }
          : {}),
      },
      actions: status === 'pending' ? ['allow', 'allow_session', 'allow_workspace', 'deny'] : [],
    };
  }

  function resolveRow(entry, row, action) {
    row.status = 'resolved';
    row.action = action;
    emit(entry, 'approval.resolved', approvalResolved(row.id, action));
    if (entry.pending?.id === row.id) {
      const { turn, call } = entry.pending;
      entry.pending = undefined;
      continueTurn(entry, turn, call, action);
    }
  }

  function stream(request, response, entry) {
    response.socket?.setNoDelay(true);
    response.writeHead(200, commonHeaders('text/event-stream'));
    const after = Number(request.headers['last-event-id'] ?? 0) || 0;
    for (const event of entry.log) if (event.id > after) writeEvent(response, event);
    entry.clients.add(response);
    const keepAlive = setInterval(() => response.write(': fixture keep-alive\n\n'), 1000);
    request.on('close', () => {
      clearInterval(keepAlive);
      entry.clients.delete(response);
    });
  }

  return {
    reset: seed,
    sessions: () =>
      [...threads.values()].map(({ record }) => ({
        ...record,
        state: record.status === 'running' ? 'running' : 'completed',
      })),
    async handle(request, response, url) {
      const path = url.pathname;
      const method = request.method;
      if (path === '/v1/code/engines' && method === 'GET') {
        sendJson(response, { engines });
        return true;
      }
      if (path === '/v1/code/schedules' && method === 'GET') {
        sendJson(response, { schedules: [], cron_timezone: 'UTC' });
        return true;
      }
      if (path === '/v1/code/sessions' && method === 'GET') {
        const repo = url.searchParams.get('repo_root');
        const sessions = [...threads.values()]
          .map((entry) => entry.record)
          .filter((record) => !repo || record.metadata.code.repo_root === repo);
        const byRepo = {};
        for (const record of sessions) (byRepo[record.metadata.code.repo_root] ??= []).push(record);
        sendJson(response, { sessions, by_repo: byRepo });
        return true;
      }
      if (
        (path === '/v1/code/sessions' || path === '/v1/code/sessions/handoff') &&
        method === 'POST'
      ) {
        const body = await readJson(request);
        created += 1;
        const id = `sess_code_new_${created}`;
        const record = sessionRecord(
          id,
          String(body.title || 'New thread'),
          workspaceId,
          `code-new-${created}`,
        );
        if (body.repo_path) record.metadata.code.repo_root = body.repo_path;
        if (body.branch_name) record.metadata.code.branch = String(body.branch_name);
        if (body.engine_id) record.metadata.code.engine_id = body.engine_id;
        if (body.approval_mode) record.approval_mode = body.approval_mode;
        if (body.model?.model_id) record.model = { ...record.model, ...body.model };
        threads.set(id, thread(record));
        sendJson(
          response,
          path.endsWith('/handoff') ? { session_id: id, workspace_id: workspaceId } : record,
        );
        return true;
      }
      if (path === '/v1/code/repos/inspect' && method === 'GET') {
        const repo = url.searchParams.get('path') || REPO_ROOT;
        sendJson(response, {
          repo_root: repo,
          head_commit: BASE_COMMIT,
          branch: 'main',
          dirty: false,
          branches: ['main', 'clio/code-review'],
          worktrees: [
            { path: repo, head: BASE_COMMIT, branch: 'main', bare: false, detached: false },
          ],
        });
        return true;
      }
      const wsRefs = /^\/v1\/workspaces\/([^/]+)\/references$/u.exec(path);
      const wsId = wsRefs && decodeURIComponent(wsRefs[1]);
      if (wsId?.startsWith('code:') && method === 'GET') {
        const kinds = url.searchParams.getAll('kinds').flatMap((v) => v.split(',')).filter(Boolean);
        if (kinds.length && !kinds.includes('workspace_file')) {
          sendJson(response, { references: [], degradations: [] });
          return true;
        }
        const entry = codeThread(response, wsId.slice('code:'.length));
        if (entry) await handleSession(request, response, url, entry, '/references');
        return true;
      }
      const scoped = /^\/v1\/code\/sessions\/([^/]+)(\/.*)?$/u.exec(path);
      if (scoped) {
        const entry = codeThread(response, decodeURIComponent(scoped[1]));
        if (entry) await handleSession(request, response, url, entry, scoped[2] ?? '');
        return true;
      }
      const terminal = /^\/v1\/sessions\/([^/]+)\/terminal$/u.exec(path);
      const terminalOwner = terminal && threads.get(decodeURIComponent(terminal[1]));
      if (terminalOwner) {
        await handleSession(request, response, url, terminalOwner, '/terminal');
        return true;
      }
      const session =
        /^\/v1\/sessions\/([^/]+)\/(messages|events|interactions|queued-messages)$/u.exec(path);
      const owned = session && threads.get(decodeURIComponent(session[1]));
      if (owned && method === 'GET') {
        if (session[2] === 'events') stream(request, response, owned);
        else if (session[2] === 'interactions')
          sendJson(response, { interactions: owned.permissions.map(projectPermission) });
        else if (session[2] === 'queued-messages') sendJson(response, { queued_messages: [] });
        else sendJson(response, { messages: owned.messages, next_cursor: null });
        return true;
      }
      const respond = /^\/v1\/sessions\/([^/]+)\/interactions\/([^/]+)\/respond$/u.exec(path);
      if (respond && method === 'POST') {
        const entry = threads.get(decodeURIComponent(respond[1]));
        if (!entry) return false;
        const pid = decodeURIComponent(respond[2]).replace(/^permission:/u, '');
        const row = entry.permissions.find((c) => c.id === pid);
        if (!row) return false;
        const action = String((await readJson(request)).action ?? 'allow');
        resolveRow(entry, row, action);
        sendJson(response, { interaction: projectPermission(row) });
        return true;
      }
      if (path === '/v1/permissions' && method === 'GET') {
        const entry = threads.get(url.searchParams.get('session_id') ?? '');
        if (!entry) return false;
        const status = url.searchParams.get('status') ?? '';
        sendJson(response, {
          permissions: entry.permissions.filter(
            (row) => !status || status === 'all' || row.status === status,
          ),
        });
        return true;
      }
      const permission = /^\/v1\/permissions\/([^/]+)$/u.exec(path);
      if (permission && method === 'POST') {
        const id = decodeURIComponent(permission[1]);
        const entry = [...threads.values()].find((candidate) =>
          candidate.permissions.some((row) => row.id === id),
        );
        if (!entry) return false;
        const action = String((await readJson(request)).action ?? 'allow');
        const row = entry.permissions.find((candidate) => candidate.id === id);
        resolveRow(entry, row, action);
        sendJson(response, { id, status: 'resolved', action });
        return true;
      }
      return false;
    },
    /** `upgrade` handler for the terminal stream; returns false for any other socket. */
    upgrade(request, socket) {
      const url = new URL(request.url ?? '/', 'http://fixture');
      const match = /^\/v1\/sessions\/([^/]+)\/terminal\/stream$/u.exec(url.pathname);
      if (!match) return false;
      const entry = threads.get(decodeURIComponent(match[1]));
      const offered = String(request.headers['sec-websocket-protocol'] ?? '')
        .split(',')
        .map((value) => value.trim());
      const accept = createHash('sha1')
        .update(`${request.headers['sec-websocket-key']}${WS_GUID}`)
        .digest('base64');
      socket.write(
        [
          'HTTP/1.1 101 Switching Protocols',
          'Upgrade: websocket',
          'Connection: Upgrade',
          `Sec-WebSocket-Accept: ${accept}`,
          ...(offered.includes(TERMINAL_PROTOCOL)
            ? [`Sec-WebSocket-Protocol: ${TERMINAL_PROTOCOL}`]
            : []),
          '',
          '',
        ].join('\r\n'),
      );
      const close = (code) => {
        socket.end(wsFrame(0x8, Buffer.from([code >> 8, code & 0xff])));
      };
      if (!entry) {
        close(4404);
        return true;
      }
      entry.terminalOpen = true;
      const cols = Number(url.searchParams.get('cols')) || 80;
      const rows = Number(url.searchParams.get('rows')) || 24;
      const prompt = '\x1b[32mfixture\x1b[0m:\x1b[34mstation-pipeline\x1b[0m$ ';
      socket.write(
        wsFrame(0x1, JSON.stringify({ type: 'ready', ...terminalInfo(entry, cols, rows) })),
      );
      socket.write(
        wsFrame(0x2, `Fixture shell in ${entry.record.metadata.code.worktree_path}\r\n${prompt}`),
      );
      let pending = Buffer.alloc(0);
      let line = '';
      socket.on('data', (chunk) => {
        const { frames, rest } = wsReadFrames(Buffer.concat([pending, chunk]));
        pending = rest;
        for (const frame of frames) {
          if (frame.opcode === 0x8) {
            close(1000);
            return;
          }
          if (frame.opcode !== 0x1) continue;
          const message = JSON.parse(frame.data.toString('utf8'));
          if (message.type !== 'input') continue;
          for (const char of String(message.data)) {
            if (char !== '\r') {
              line += char;
              socket.write(wsFrame(0x2, char));
              continue;
            }
            const command = line.trim();
            line = '';
            if (command === 'exit') {
              entry.terminalOpen = false;
              socket.write(wsFrame(0x1, JSON.stringify({ type: 'exit', exit_code: 0 })));
              close(1000);
              return;
            }
            const output =
              command === 'git status --short'
                ? entry.files.map((file) => `${file.status.padStart(2)} ${file.path}`).join('\r\n')
                : command
                  ? `ran: ${command}`
                  : '';
            socket.write(wsFrame(0x2, `\r\n${output ? `${output}\r\n` : ''}${prompt}`));
          }
        }
      });
      socket.on('error', () => socket.destroy());
      return true;
    },
  };
}
