import type { Message, ToolInvocation } from '@clio/core/v3';
import { expect, it } from 'vitest';
import { conversationTurnPresentation } from './conversation-turn-model';

function call(id: string, state: ToolInvocation['state'] = 'succeeded'): ToolInvocation {
  return {
    id,
    session_id: 's',
    name: 'fs_read_file',
    title: `Read ${id}`,
    state,
    input: { path: `${id}.md` },
    output: `Complete ${id} result.`,
  };
}
const message: Message = {
  id: 'm',
  session_id: 's',
  role: 'assistant',
  created_at: '2026-10-08T00:00:00Z',
  blocks: [
    { id: 'r1', type: 'reasoning', text: 'Recorded reasoning.' },
    { id: 'u1', type: 'text', channel: 'next_thought', text: 'First public update.' },
    { id: 't1', type: 'tool', tool_id: 'one' },
    { id: 'a1', type: 'text', channel: 'answer', text: 'Intermediate public answer.' },
    { id: 'artifact', type: 'artifact', artifact_id: 'report' },
    { id: 'u2', type: 'text', channel: 'next_thought', text: 'Second public update.' },
    { id: 't2', type: 'tool', tool_id: 'two' },
    { id: 'a2', type: 'text', channel: 'answer', text: 'Final public answer.' },
  ],
};

it('preserves canonical text and artifact boundaries instead of moving them after tools', () => {
  const model = conversationTurnPresentation(message, { one: call('one'), two: call('two') });
  expect(
    model.segments.map((part) =>
      part.kind === 'iterations'
        ? part.iterations.map((i) => i.tools[0]?.id).join(',')
        : part.kind === 'block'
          ? part.block.id
          : part.message.id,
    ),
  ).toEqual(['one', 'a1', 'artifact', 'two', 'a2']);
});

it('keeps unavailable invocations at their recorded place', () => {
  const model = conversationTurnPresentation(message, { two: call('two') });
  expect(
    model.segments.map((part) =>
      part.kind === 'iterations' ? 'text' : part.kind === 'block' ? part.block.id : part.message.id,
    ),
  ).toEqual(['text', 't1', 'a1', 'artifact', 'text', 'a2']);
  expect(model.residualBlocks.some((block) => block.id === 't1')).toBe(true);
});
