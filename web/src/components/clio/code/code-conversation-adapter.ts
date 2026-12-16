import {
  messageSchema,
  operationalRunStateSchema,
  type CompactionTrigger,
  type ContextSnapshot,
  type Message,
  type MessageBlock,
  type PendingCompaction,
  type PendingInteraction,
  type SubagentRun,
  type ToolInvocation,
} from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import type { CodeCheckpoint } from '../message-history-actions';
import {
  parseCodeContext,
  parseEngineCommands,
  record,
  str,
  type CodeEngineCommand,
} from './code-engine';

export type CodeAttachment = Extract<MessageBlock, { type: 'resource' }>;
export type EngineHook = { event: string; step: number; timestamp: number } | { reason: string };
export type EngineHooks = readonly EngineHook[];

export interface CodeEventFrame {
  type: string;
  payload: unknown;
  at: string;
}

export interface CodeConversationState {
  sessionId: string;
  messages: Message[];
  tools: Record<string, ToolInvocation>;
  subagents: Record<string, SubagentRun>;
  compactions: Record<string, PendingCompaction>;
  checkpoints: Record<string, CodeCheckpoint>;
  hooks: EngineHook[];
  engineCommands?: CodeEngineCommand[];
  context?: ContextSnapshot;
  isRunning: boolean | null;
  activeAssistantId: string | null;
  seq: number;
}

const TERMINAL_SUB = new Set(['completed', 'failed', 'cancelled', 'yielded']);
const EMPTY_HOOKS: EngineHook[] = [];
const EMPTY_COMPACTIONS: PendingCompaction[] = [];
const EMPTY_INTERACTIONS: PendingInteraction[] = [];

export const createCodeConversation = (sessionId: string): CodeConversationState => ({
  sessionId,
  messages: [],
  tools: {},
  subagents: {},
  compactions: {},
  checkpoints: {},
  hooks: EMPTY_HOOKS,
  isRunning: null,
  activeAssistantId: null,
  seq: 0,
});

type CowKey = 'messages' | 'hooks' | 'tools' | 'subagents' | 'compactions' | 'checkpoints';
const own = <K extends CowKey>(s: CodeConversationState, base: CodeConversationState | null, k: K): CodeConversationState[K] =>
  base && s[k] === base[k] ? (s[k] = (Array.isArray(s[k]) ? [...s[k]] : { ...s[k] }) as CodeConversationState[K]) : s[k];

function mutate(base: CodeConversationState, fn: (s: CodeConversationState, base: CodeConversationState) => void) {
  const next: CodeConversationState = { ...base };
  fn(next, base);
  for (const k of Object.keys(next) as (keyof CodeConversationState)[]) if (next[k] !== base[k]) return next;
  return base;
}

const errBlock = (id: string, code: string, message: string): MessageBlock => ({
  id,
  type: 'error',
  code,
  message,
  recoverable: false,
});
const noticeBlock = (id: string, text: string, severity: string, code?: string): MessageBlock => ({
  id,
  type: 'notice',
  source: 'engine',
  text,
  ...(code && { code }),
  metadata: { severity, ...(code && { reason: code }) },
});
const userMsg = (
  sid: string,
  id: string,
  at: string,
  text: string,
  extra: readonly MessageBlock[] = [],
  metadata?: Record<string, unknown>,
): Message => ({
  id,
  session_id: sid,
  turn_id: id,
  role: 'user',
  created_at: at,
  blocks: [...(text ? [{ id: `${id}:text`, type: 'text' as const, text }] : []), ...extra],
  ...(metadata && { metadata }),
});
const receiptMsg = (m: Message): Message => ({
  ...m,
  blocks: [
    noticeBlock(
      `${m.id}:receipt`,
      m.blocks.map((b) => (b.type === 'text' ? b.text : '')).join(''),
      'info',
    ),
  ],
});

function activeIndex(s: CodeConversationState): number {
  if (!s.activeAssistantId) return -1;
  for (let i = s.messages.length - 1; i >= 0; i -= 1) {
    if (s.messages[i]!.id === s.activeAssistantId) return i;
  }
  return -1;
}

function startAssistant(
  s: CodeConversationState,
  base: CodeConversationState | null,
  at: string,
  turnId?: string,
  id = `code_turn_${turnId || ++s.seq}_${at}`,
) {
  const msg: Message = {
    id,
    session_id: s.sessionId,
    turn_id: turnId || id,
    role: 'assistant',
    created_at: at,
    blocks: [],
  };
  own(s, base, 'messages').push(msg);
  s.activeAssistantId = id;
  return msg;
}

function editActive(s: CodeConversationState, base: CodeConversationState | null) {
  const i = activeIndex(s);
  const msg = s.messages[i];
  if (!msg || !base || msg !== base.messages[i]) return msg;
  return (own(s, base, 'messages')[i] = { ...msg, blocks: [...msg.blocks] });
}

const activeMsg = (s: CodeConversationState, base: CodeConversationState | null, at: string) =>
  editActive(s, base) ?? startAssistant(s, base, at);

const stopStreaming = (blocks: MessageBlock[]) =>
  blocks.forEach((b, i) => {
    if ((b.type === 'text' || b.type === 'reasoning') && b.streaming)
      blocks[i] = { ...b, streaming: false };
  });

function closeActive(s: CodeConversationState, base: CodeConversationState | null) {
  const existing = s.messages[activeIndex(s)];
  if (existing?.blocks.some((b) => (b.type === 'text' || b.type === 'reasoning') && b.streaming)) {
    const msg = editActive(s, base);
    if (msg) stopStreaming(msg.blocks);
  }
  s.activeAssistantId = null;
}

function upsert<T extends Message | MessageBlock>(rows: T[], next: NoInfer<T>) {
  const i = rows.findIndex((row) => row.id === next.id);
  if (i < 0) rows.push(next);
  else rows[i] = next;
}

function applyFrame(
  s: CodeConversationState,
  base: CodeConversationState | null,
  type: string,
  payload: unknown,
  at: string,
  replaying: boolean,
) {
  const d = record(payload);
  if (type === 'code.message.delta' || type === 'code.thought.delta') {
    const text = str(d.text);
    if (!text) return;
    const kind = type === 'code.message.delta' ? 'text' : 'reasoning';
    const blocks = activeMsg(s, base, at).blocks;
    const last = blocks.at(-1);
    if (last?.type === kind) {
      const i = activeIndex(s);
      if (base && i >= 0 && base.messages[i]?.blocks.includes(last))
        blocks[blocks.length - 1] = { ...last, text: last.text + text, streaming: !replaying };
      else {
        last.text += text;
        last.streaming = !replaying;
      }
    } else {
      stopStreaming(blocks);
      blocks.push({ id: `${kind}_${++s.seq}`, type: kind, text, streaming: !replaying });
    }
  } else if (type === 'code.tool.update') {
    const id = str(d.toolCallId);
    if (!id) return;
    if (d.internal === true) {
      if (id in s.tools) delete own(s, base, 'tools')[id];
      const existing = s.messages[activeIndex(s)];
      if (existing?.blocks.some((b) => b.type === 'tool' && b.tool_id === id)) {
        const blocks = editActive(s, base)!.blocks;
        const idx = blocks.findIndex((b) => b.type === 'tool' && b.tool_id === id);
        if (idx >= 0) blocks.splice(idx, 1);
      }
      return;
    }
    const tools = own(s, base, 'tools');
    const projected = d.tool && typeof d.tool === 'object' ? (d.tool as ToolInvocation) : null;
    if (projected)
      tools[id] = {
        ...projected,
        session_id: projected.session_id || s.sessionId,
        started_at: projected.started_at || (replaying ? '' : at),
      };
    else {
      const prev = tools[id];
      const name = prev?.name || str(d.name) || str(d.kind) || 'tool';
      const st = str(d.status);
      const state: ToolInvocation['state'] =
        st === 'completed'
          ? 'succeeded'
          : st === 'failed' || st === 'cancelled'
            ? st
            : st === 'in_progress'
              ? 'running'
              : (prev?.state ?? 'pending');
      const raw = record(d.rawInput);
      const input = Object.keys(raw).length ? raw : record(prev?.input);
      const subject = str(input.command) || str(input.path) || prev?.presentation?.subject || '';
      tools[id] = {
        id,
        session_id: s.sessionId,
        name,
        state,
        input,
        started_at: prev?.started_at ?? (replaying ? '' : at),
        presentation: {
          action: prev?.presentation?.action || str(d.title) || name,
          ...(subject && { subject }),
          summary: prev?.presentation?.summary || '',
          blocks: prev?.presentation?.blocks ?? [],
        },
      };
    }
    const cur = s.messages[activeIndex(s)];
    if (!cur?.blocks.some((b) => b.type === 'tool' && b.tool_id === id)) {
      const blocks = activeMsg(s, base, at).blocks;
      stopStreaming(blocks);
      blocks.push({ id: `tool_${id}`, type: 'tool', tool_id: id });
    }
  } else if (type === 'code.engine.hook') {
    if (typeof d.reason === 'string') own(s, base, 'hooks').push({ reason: d.reason });
    else if (typeof d.event === 'string' && typeof d.step === 'number' && typeof d.timestamp === 'number')
      own(s, base, 'hooks').push({ event: d.event, step: d.step, timestamp: d.timestamp });
  } else if (type === 'message.upserted' && record(d.metadata).synthetic === 'command_result') {
    upsert(own(s, base, 'messages'), receiptMsg(messageSchema.parse(d)));
  } else if (type === 'code.permission.resolved') {
    const id = str(d.tool_call_id);
    if (id && d.tool && typeof d.tool === 'object') own(s, base, 'tools')[id] = d.tool as ToolInvocation;
    else if (id && str(d.action) === 'deny' && s.tools[id]) own(s, base, 'tools')[id] = { ...s.tools[id]!, state: 'denied' };
  } else if (type === 'code.engine.commands') s.engineCommands = parseEngineCommands(d);
  else if (type === 'code.context.update') s.context = parseCodeContext(s.sessionId, d, at);
  else if (type === 'code.turn.started') {
    if (!replaying) s.isRunning = true;
    if (s.hooks.length) s.hooks = base ? EMPTY_HOOKS : [];
    const turnId = str(d.turn_id) || undefined;
    if (turnId && !s.messages.findLast((m) => m.id === turnId)) {
      const u = s.messages.findLastIndex((m) => m.role === 'user' && m.id.startsWith('usr_'));
      if (u >= 0) own(s, base, 'messages')[u] = { ...s.messages[u]!, id: turnId, turn_id: turnId };
      else if (str(d.prompt)) {
        closeActive(s, base);
        own(s, base, 'messages').push(userMsg(s.sessionId, turnId, at, str(d.prompt)));
      }
    }
    const cur = s.messages[activeIndex(s)];
    if (cur && !cur.blocks.length && !cur.stop_reason) {
      if (turnId && cur.turn_id !== turnId) editActive(s, base)!.turn_id = turnId;
      return;
    }
    closeActive(s, base);
    startAssistant(s, base, at, turnId);
  } else if (type === 'code.subagent.status') {
    const agent = str(d.agent);
    const id = `subagent_${str(d.child_id) || agent}`;
    const st = str(d.status);
    const state = st === 'requires_action' ? 'waiting_permission' : operationalRunStateSchema.parse(st);
    const res = str(d.outcome || d.cause);
    const subs = own(s, base, 'subagents');
    subs[id] = { ...(subs[id] ?? { id, session_id: s.sessionId, agent_id: agent, title: agent }), state, ...(res && { result: res }) };
    upsert(activeMsg(s, base, at).blocks, { id: `sub_${id}`, type: 'subagent', subagent_id: id, stage: TERMINAL_SUB.has(state) ? 'delegate.completed' : 'delegate.started', task: str(d.current_call) });
  } else if (type === 'code.compaction.progress') {
    const cid = str(d.compaction_id) || 'compaction';
    const anchor = activeMsg(s, base, at);
    const trigger: CompactionTrigger = d.origin === 'auto' ? 'auto' : d.origin ? 'manual' : (s.compactions[cid]?.trigger ?? 'auto');
    const st = str(d.status);
    if (st === 'completed' || st === 'failed') {
      if (cid in s.compactions) delete own(s, base, 'compactions')[cid];
      upsert(
        anchor.blocks,
        st === 'completed'
          ? { id: `compaction_${cid}`, type: 'injection', source: 'summarization', text: str(d.summary), trigger, compaction_id: cid }
          : { id: `compaction_${cid}`, type: 'notice', source: 'compaction_failed', text: str(d.error), trigger, compaction_id: cid },
      );
    } else
      own(s, base, 'compactions')[cid] = {
        compaction_id: cid,
        session_id: s.sessionId,
        scope: 'session',
        trigger,
        turn_id: anchor.turn_id ?? anchor.id,
        anchor_message_id: anchor.id,
        status: 'running',
        started_at: s.compactions[cid]?.started_at ?? at,
      };
  } else if (type === 'code.model.retry') {
    const msg = activeMsg(s, base, at);
    if (msg.blocks.some((b) => b.id === 'model_retry'))
      msg.blocks = msg.blocks.filter((b) => b.id !== 'model_retry');
    const st = str(d.state).trim();
    if (!st || st === 'cleared') return;
    const [cause, need, text] = [str(d.cause).trim(), str(d.need).trim(), str(d.message).trim()];
    const parts = [
      cause && t`cause: ${cause}`,
      need && t`need: ${need}`,
      typeof d.attempt === 'number' && t`attempt ${d.attempt}`,
    ].filter(Boolean);
    const label = parts.length ? t`Model retry (${parts.join(', ')})` : '';
    const title = label
      ? text
        ? t`${label}: ${text}`
        : label
      : text
        ? t`Retrying the model call: ${text}`
        : t`Retrying the model call`;
    msg.blocks.push(
      noticeBlock(
        'model_retry',
        title,
        (cause || need) && st !== 'recovered' ? 'warning' : 'info',
        cause || 'model_retry',
      ),
    );
  } else if (type === 'code.turn.steered') {
    const owner = s.messages[activeIndex(s)];
    const meta = owner && {
      steer_delivery: {
        assistant_message_id: owner.id,
        after_part_id: owner.blocks.at(-1)?.id ?? '',
      },
    };
    own(s, base, 'messages').push(
      userMsg(s.sessionId, `steer_${++s.seq}_${at}`, at, str(d.text), [], meta),
    );
  } else if (
    type === 'code.turn.refused' ||
    type === 'code.turn.completed' ||
    type === 'code.turn.cancelled'
  ) {
    const refused = type === 'code.turn.refused';
    const cancelled = type === 'code.turn.cancelled' || str(d.stop_reason) === 'cancelled';
    if (!replaying && (!refused || d.reason !== 'run_locked')) s.isRunning = false;
    const oldId = s.activeAssistantId;
    const msg = activeMsg(s, base, at);
    stopStreaming(msg.blocks);
    for (const b of msg.blocks) {
      if (b.type !== 'tool') continue;
      const tool = s.tools[b.tool_id];
      if (tool && (tool.state === 'pending' || tool.state === 'running')) {
        own(s, base, 'tools')[b.tool_id] = {
          ...tool,
          state: 'cancelled',
          completed_at: tool.completed_at ?? at,
        };
      }
    }
    if (msg.blocks.some((b) => b.id === 'model_retry'))
      msg.blocks = msg.blocks.filter((b) => b.id !== 'model_retry');
    const reason = str(d.reason);
    if (
      refused ||
      (!cancelled &&
        d.error &&
        !(reason && msg.blocks.some((b) => b.type === 'notice' && b.metadata?.reason === reason)))
    )
      msg.blocks.push(
        errBlock(
          `err_${++s.seq}`,
          reason || (refused ? 'turn_refused' : 'turn_failed'),
          str(d.error || d.reason),
        ),
      );
    const serverId = str(d.message_id);
    if (serverId) msg.id = serverId;
    if (typeof d.turn_id === 'string' && d.turn_id) msg.turn_id = d.turn_id;
    msg.stop_reason = refused
      ? 'error'
      : cancelled
        ? 'cancelled'
        : str(d.stop_reason) || 'end_turn';
    msg.completed_at ??= at;
    if (cancelled)
      msg.error_info =
        d.reason === 'server_shutdown'
          ? {
              error: 'cancelled',
              message: t`The server stopped during this turn. Send a message to continue.`,
              details: { reason: 'server_shutdown' },
              recoverable: false,
            }
          : {
              error: 'cancelled',
              // i18n-ignore: protocol sentinel matched by replyCancelledByPerson
              message: 'Turn cancelled by client',
              recoverable: false,
            };
    else if (!refused && d.checkpoint && typeof d.turn_id === 'string') {
      const cp = record(d.checkpoint);
      own(s, base, 'checkpoints')[d.turn_id] = {
        paired: cp.ready === true,
        files: cp.files === true,
        summary: cp.summary !== false,
        detail: str(cp.detail),
      };
    }
    if (serverId && oldId && oldId !== serverId) {
      const msgs = own(s, base, 'messages');
      msgs.forEach((m, i) => {
        const st = record(m.metadata?.steer_delivery);
        if (st.assistant_message_id === oldId)
          msgs[i] = {
            ...m,
            metadata: { ...m.metadata, steer_delivery: { ...st, assistant_message_id: serverId } },
          };
      });
    }
    if (type !== 'code.turn.cancelled') s.activeAssistantId = null;
    else if (serverId) s.activeAssistantId = serverId;
  } else {
    const src = type === 'code.notice' ? d : record(d.notice);
    const text = str(type === 'code.notice' ? src.title : src.text);
    if (!text) return;
    const sev = str(src.severity) || 'info';
    const blocks = activeMsg(s, base, at).blocks;
    const last = blocks.at(-1);
    if (
      last?.type === 'notice' &&
      last.source === 'engine' &&
      last.metadata?.severity === sev &&
      last.text === text
    ) {
      const count = (typeof last.metadata?.count === 'number' ? last.metadata.count : 1) + 1;
      blocks[blocks.length - 1] = { ...last, metadata: { ...last.metadata, count } };
    } else {
      stopStreaming(blocks);
      blocks.push(noticeBlock(`notice_${++s.seq}`, text, sev, str(src.reason)));
    }
  }
}

export const appendUserPrompt = (
  state: CodeConversationState,
  text: string,
  attachments: readonly CodeAttachment[],
  at: string,
) =>
  mutate(state, (s, base) => {
    closeActive(s, base);
    if (s.hooks.length) s.hooks = EMPTY_HOOKS;
    s.isRunning = true;
    own(s, base, 'messages').push(
      userMsg(s.sessionId, `usr_${++s.seq}_${at}`, at, text, attachments),
    );
  });

export const appendCodeError = (state: CodeConversationState, message: string, at: string) =>
  mutate(state, (s, base) => {
    activeMsg(s, base, at).blocks.push(errBlock(`err_${++s.seq}`, 'code_error', message));
  });

export const applyCodeEvents = (
  state: CodeConversationState,
  frames: readonly CodeEventFrame[],
  opts: { replaying?: boolean } = {},
) =>
  frames.length
    ? mutate(state, (s, base) => {
        for (const f of frames) applyFrame(s, base, f.type, f.payload, f.at, Boolean(opts.replaying));
      })
    : state;

export function hydrateCodeConversation(
  sessionId: string,
  transcript: readonly Message[],
  live?: { turnId: string | null; timeline: readonly unknown[] },
): CodeConversationState {
  const s = createCodeConversation(sessionId);
  const replay = (timeline: readonly unknown[], at: string) => {
    for (const f of timeline) {
      const { type, payload } = record(f);
      if (typeof type === 'string') applyFrame(s, null, type, payload, at, true);
    }
  };
  for (const m of transcript) {
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const tl = m.metadata?.code_timeline;
    closeActive(s, null);
    if (m.role === 'assistant' && Array.isArray(tl) && tl.length) {
      if (s.hooks.length) s.hooks = [];
      s.messages.push({ ...m, blocks: [], completed_at: m.completed_at ?? m.created_at });
      s.activeAssistantId = m.id;
      replay(tl, m.created_at);
      closeActive(s, null);
    } else if (m.metadata?.synthetic === 'command_result') s.messages.push(receiptMsg(m));
    else if (m.blocks.some((b) => b.type !== 'text' || b.text.length > 0)) {
      if (m.role === 'user' && s.hooks.length) s.hooks = [];
      s.messages.push(m);
    }
  }
  const prompt = live?.turnId ? transcript.findLast((m) => m.id === live.turnId) : undefined;
  if (prompt && live?.turnId) {
    s.isRunning = true;
    startAssistant(s, null, prompt.created_at, live.turnId, `live_${live.turnId}`);
    replay(live.timeline, prompt.created_at);
  }
  if (!s.hooks.length) s.hooks = EMPTY_HOOKS;
  return s;
}

export function projectCodeConversation(
  state: CodeConversationState,
  interactions: readonly PendingInteraction[] = EMPTY_INTERACTIONS,
) {
  const byTool = new Map<string, PendingInteraction['status'][]>();
  let enriched: PendingInteraction[] | undefined;
  interactions.forEach((p, i) => {
    const tid = p.kind === 'permission' ? p.source.invocation_id : undefined;
    if (tid) (byTool.get(tid) ?? byTool.set(tid, []).get(tid)!).push(p.status);
    const tool = tid ? state.tools[tid] : undefined;
    if (tool && (p.source.tool_name !== tool.name || p.payload?.tool_call?.tool_name !== tool.name)) {
      enriched ??= interactions.slice(0, i);
      enriched.push({
        ...p,
        source: { ...p.source, tool_name: tool.name },
        payload: p.payload && { ...p.payload, tool_call: { ...p.payload.tool_call, tool_name: tool.name } },
      });
    } else enriched?.push(p);
  });
  let tools = state.tools;
  for (const [id, tool] of Object.entries(state.tools)) {
    const linked = byTool.get(id);
    const next =
      tool.state === 'denied' || linked?.includes('denied')
        ? 'denied'
        : tool.state !== 'succeeded' && linked?.includes('cancelled')
          ? 'cancelled'
          : tool.state === 'pending' && !linked?.includes('pending')
            ? 'running'
            : tool.state;
    if (next !== tool.state) {
      if (tools === state.tools) tools = { ...state.tools };
      tools[id] = { ...tool, state: next };
    }
  }
  const compactions = Object.values(state.compactions);
  const active = state.messages[activeIndex(state)];
  return {
    messages: state.messages,
    tools,
    subagents: state.subagents,
    compactions: compactions.length ? compactions : EMPTY_COMPACTIONS,
    interactions: enriched ?? (interactions.length ? (interactions as PendingInteraction[]) : EMPTY_INTERACTIONS),
    checkpoints: state.checkpoints,
    hooks: state.hooks,
    activeTurnId: active && !active.completed_at && !active.stop_reason ? (active.turn_id ?? active.id) : undefined,
  };
}
