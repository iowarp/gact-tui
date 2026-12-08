import type { PendingInteraction } from '@clio/core/v3';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useQuestionAnswering } from './use-question-answering';

function question(toolName = 'ask_user'): PendingInteraction {
  return {
    id: 'question:q1',
    kind: 'question',
    status: 'pending',
    owner_session_id: 'session_1',
    attended_session_id: 'session_1',
    title: 'Question',
    prompt: 'Which station list should I use?',
    created_at: '2026-09-26T10:00:00Z',
    actions: ['answer', 'cancel'],
    source: { protocol: 'native', tool_name: toolName, invocation_id: 'call_1' },
    payload: { question_id: 'q1' },
  } as PendingInteraction;
}

const base = {
  behavior: {} as never,
  delivery: 'start' as const,
};

function setup(toolName = 'ask_user', mode?: 'async', taskHandle?: string, anchored = !mode) {
  const respond = vi.fn().mockResolvedValue(undefined);
  const send = vi.fn().mockResolvedValue(undefined);
  const hook = renderHook(() =>
    useQuestionAnswering({
      interactions: [
        {
          ...question(toolName),
          payload: { question_id: 'q1', response_mode: mode, task_handle: taskHandle },
        },
      ],
      tools: anchored
        ? [{ id: 'call_1', session_id: 'session_1', name: toolName, state: 'succeeded' }]
        : [],
      messages: [],
      sessionId: 'session_1',
      focusComposer: vi.fn(),
      respond,
      send,
    }),
  );
  return { ...hook, respond, send };
}

describe('useQuestionAnswering.submit (#1448)', () => {
  it('sends task question attachments through the question owner without queuing a future message', async () => {
    const { result, respond, send } = setup('ask_user', 'async', 'task_question');
    act(() => result.current.context.startAnswer('question:q1'));
    const files = [{ filename: 'stations.csv' }] as never;
    await act(() =>
      result.current.submit({ ...base, delivery: 'queued', text: 'attached', files }),
    );
    expect(send).toHaveBeenCalledWith({
      ...base,
      delivery: 'queued',
      text: 'attached',
      files,
      answersQuestionId: 'q1',
      answersQuestionTask: true,
    });
    expect(respond).not.toHaveBeenCalled();
  });
  it('queues an async attachment answer even before its tool anchor is loaded', async () => {
    const { result, respond, send } = setup('ask_user', 'async');
    act(() => result.current.context.startAnswer('question:q1'));
    const files = [{ filename: 'stations.csv' }] as never;
    await act(() => result.current.submit({ ...base, text: 'attached', files }));
    expect(send).toHaveBeenCalledWith({
      ...base,
      delivery: 'queued',
      text: 'attached',
      files,
      answersQuestionId: 'q1',
    });
    expect(respond).not.toHaveBeenCalled();
  });
  it('answers the one blocking question with typed text when none was picked', async () => {
    const { result, respond, send } = setup();

    await act(() => result.current.submit({ ...base, text: 'hello' }));

    expect(respond).toHaveBeenCalledWith(expect.objectContaining({ id: 'question:q1' }), {
      action: 'answer',
      answer: 'hello',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('answers the one waiting question even when the service marks it async', async () => {
    const { result, respond, send } = setup('ask_user', 'async', undefined, true);

    await act(() => result.current.submit({ ...base, text: 'hello' }));

    expect(respond).toHaveBeenCalledWith(expect.objectContaining({ id: 'question:q1' }), {
      action: 'answer',
      answer: 'hello',
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('sends unpicked attachments as an ordinary message', async () => {
    const { result, respond, send } = setup();
    const files = [{ filename: 'notes.csv' }] as never;

    await act(() => result.current.submit({ ...base, text: 'hello', files }));

    expect(send).toHaveBeenCalledWith({ ...base, text: 'hello', files });
    expect(respond).not.toHaveBeenCalled();
  });

  it('answers through the message route when a busy composer would queue the answer', async () => {
    const { result, respond, send } = setup();
    act(() => result.current.context.startAnswer('question:q1'));
    const files = [{ filename: 'stations.csv' }] as never;

    await act(() =>
      result.current.submit({ ...base, delivery: 'queued', text: 'attached', files }),
    );

    expect(send).toHaveBeenCalledWith({
      ...base,
      delivery: 'auto',
      text: 'attached',
      files,
      answersQuestionId: 'q1',
    });
    expect(respond).not.toHaveBeenCalled();
  });

  it('answers a picked question with text through its own route', async () => {
    const { result, respond, send } = setup();
    act(() => result.current.context.startAnswer('question:q1'));

    await act(() => result.current.submit({ ...base, text: 'the big one' }));

    expect(respond).toHaveBeenCalledWith(expect.objectContaining({ id: 'question:q1' }), {
      action: 'answer',
      answer: 'the big one',
    });
    expect(send).not.toHaveBeenCalled();
    expect(result.current.context.answeringId).toBeUndefined();
  });

  it('never routes a pick between drafts through answers_question_id', async () => {
    const { result, respond, send } = setup('draft_alternatives');
    act(() => result.current.context.startAnswer('question:q1'));
    expect(result.current.context.answeringId).toBeUndefined();
    const files = [{ filename: 'notes.csv' }] as never;

    await act(() => result.current.submit({ ...base, text: 'something else', files }));

    expect(send).toHaveBeenCalledWith({ ...base, text: 'something else', files });
    expect(respond).not.toHaveBeenCalled();
  });

  it('sends an answer with attachments as the message that answers the question', async () => {
    const { result, respond, send } = setup();
    act(() => result.current.context.startAnswer('question:q1'));
    const files = [{ filename: 'stations.csv' }] as never;

    await act(() => result.current.submit({ ...base, text: 'attached', files }));

    expect(send).toHaveBeenCalledWith({
      ...base,
      text: 'attached',
      files,
      answersQuestionId: 'q1',
    });
    expect(respond).not.toHaveBeenCalled();
  });
});
