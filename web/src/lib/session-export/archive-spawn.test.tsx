import { describe, expect, it } from 'vitest';
import type { ArchiveTranscriptView } from './archive-conversation';
import {
  archiveFinalAnswer,
  archiveSessionOrder,
  archiveSpawnCalls,
} from './archive-orchestration-model';

const at = (second: number) => `2026-10-27T09:46:${String(second).padStart(2, '0')}Z`;

/** A link presented by a spawn call, as the service records one. */
function subjectBlock(type: 'link' | 'text', label: string, uri = '') {
  return {
    id: 'task-0-identity',
    type,
    label,
    target: type === 'link' ? 'session' : undefined,
    uri,
  };
}

function view(
  sessionId: string,
  tools: unknown[],
  answer: string,
  interactions: unknown[] = [],
): ArchiveTranscriptView {
  return {
    messages: [
      {
        id: `m_${sessionId}`,
        session_id: sessionId,
        role: 'assistant',
        created_at: at(0),
        blocks: [
          ...tools.map((tool) => ({
            id: `b_${(tool as { id: string }).id}`,
            type: 'tool',
            tool_id: (tool as { id: string }).id,
          })),
          { id: `a_${sessionId}`, type: 'text', text: answer, channel: 'answer' },
        ],
      },
    ],
    tools,
    tasks: [],
    subagents: [],
    artifacts: [],
    surfaces: [],
    interactions,
  };
}

/** Root delegates level 1 on a named model; level 1 forks itself and spawns an explore child. */
const spawnLevel1 = {
  id: 'call_spawn',
  session_id: 'sess_root',
  name: 'spawn_agent_task',
  state: 'succeeded',
  input: { agent: '', task: 'You are level 1.', model: 'local/model-b' },
  output: {
    accepted: true,
    assignment: 'You are level 1.',
    handle: 'task_l1',
    model: {
      asked: 'local/model-b',
      ran: { provider_id: 'local', model_id: 'model-b' },
      source: 'explicit',
    },
    session_id: 'sess_l1',
  },
  presentation: {
    subject: 'task-0-identity',
    summary: '1 task',
    blocks: [subjectBlock('link', 'Subagent', 'sess_l1')],
  },
  started_at: at(1),
  completed_at: at(2),
};
const forkCall = {
  id: 'call_fork',
  session_id: 'sess_l1',
  name: 'fork',
  state: 'succeeded',
  input: { note: 'Reply with the words fork of level 1.' },
  output: {
    fork_of: 'task_l1',
    forked: true,
    handle: 'task_fork',
    label: 'level 1~1',
    note: 'Reply with the words fork of level 1.',
    session_id: 'sess_fork',
  },
  presentation: {
    subject: 'task-0-identity',
    summary: '1 task',
    blocks: [subjectBlock('text', 'level 1~1')],
  },
  started_at: at(10),
  completed_at: at(15),
};
const exploreCall = {
  id: 'call_explore',
  session_id: 'sess_l1',
  name: 'spawn_agents_parallel',
  state: 'succeeded',
  input: { spawns: [{ agent: 'explore', task: 'List the workspace root.' }] },
  output: {
    spawned: [
      {
        accepted: true,
        handle: 'task_explore',
        session_id: 'sess_explore',
        model: { ran: { provider_id: 'local', model_id: 'model-b' }, source: 'inherited' },
      },
    ],
  },
  presentation: {
    subject: 'task-0-identity',
    summary: '1 task',
    blocks: [subjectBlock('link', 'Subagent', 'sess_explore')],
  },
  started_at: at(11),
  completed_at: at(12),
};
/** The fork's approval: it names the asking tool, not its call. */
const forkQuestion = {
  id: 'question:task_q',
  kind: 'question',
  owner_session_id: 'sess_l1',
  attended_session_id: 'sess_root',
  task_id: 'task_q',
  status: 'answered',
  title: 'Question',
  prompt: "Fork 'level 1' as 'level 1~1'? Allow?",
  answered_by: 'human',
  source: { protocol: 'native', tool_name: 'fork' },
  created_at: at(12),
  revision: at(13),
  payload: {
    question_id: 'task_q',
    question_kind: 'choice',
    options: [
      { label: 'Yes', value: 'yes', description: '' },
      { label: 'No', value: 'no', description: '' },
    ],
    allow_freeform: false,
    answer: 'yes',
    selected_options: ['yes'],
  },
  requires_human_response: false,
  actions: [],
};

const views: Record<string, ArchiveTranscriptView> = {
  sess_root: view('sess_root', [spawnLevel1], 'The chain completed.'),
  sess_l1: view('sess_l1', [forkCall, exploreCall], 'Level 1 is done.', [forkQuestion]),
  // The fork's copy of its caller repeats the fork call without its result.
  sess_fork: view(
    'sess_fork',
    [{ ...forkCall, session_id: 'sess_fork', output: '' }],
    'fork of level 1',
  ),
  sess_explore: view('sess_explore', [], 'readme.txt'),
};

describe('exported subagent tree without subagent records', () => {
  it('finds each child from the call that started it, a fork where it was made', () => {
    const calls = archiveSpawnCalls(views);
    expect(calls.get('sess_l1')).toMatchObject({
      sessionId: 'sess_root',
      callId: 'call_spawn',
      messageId: 'm_sess_root',
      forked: false,
      assignment: 'You are level 1.',
      model: { source: 'explicit' },
    });
    expect(calls.get('sess_fork')).toMatchObject({
      sessionId: 'sess_l1',
      callId: 'call_fork',
      forked: true,
      assignment: 'Reply with the words fork of level 1.',
    });
    expect(calls.get('sess_explore')).toMatchObject({
      sessionId: 'sess_l1',
      agent: 'explore',
      assignment: 'List the workspace root.',
      model: { source: 'inherited' },
    });
    expect(archiveFinalAnswer(views.sess_fork)).toBe('fork of level 1');
    // A flow's run is a child too: its call names the session the flow runs in.
    const flow = archiveSpawnCalls({
      sess_root: view(
        'sess_root',
        [
          {
            id: 'call_flow',
            session_id: 'sess_root',
            name: 'run_flow',
            state: 'succeeded',
            input: { flow: 'council', input: 'Is a hot dog a sandwich?' },
            output: {
              assignment: 'Is a hot dog a sandwich?',
              handle: 'task_c',
              session_id: 'sess_c',
            },
          },
        ],
        'Done.',
      ),
    });
    expect(flow.get('sess_c')).toMatchObject({
      callId: 'call_flow',
      assignment: 'Is a hot dog a sandwich?',
    });
  });

  it('reads each child after the session that started it, siblings in the order they started', () => {
    const row = (id: string, parent?: string, created_at = at(0)) => ({
      session: { id, created_at },
      relationship: parent ? { session_id: id, parent_session_id: parent } : undefined,
    });
    // The service files the fork under whoever waits on it; its call is in level 1.
    const order = archiveSessionOrder(
      [
        row('sess_root'),
        row('sess_explore', 'sess_l1'),
        row('sess_fork', 'sess_root'),
        row('sess_l1', 'sess_root'),
      ],
      archiveSpawnCalls(views),
    );
    expect(order.map((r) => r.session.id)).toEqual([
      'sess_root',
      'sess_l1',
      'sess_fork',
      'sess_explore',
    ]);
  });
});
