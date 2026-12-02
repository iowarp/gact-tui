import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChildConversationFollowup } from './child-conversation-followup';

const mocks = vi.hoisted(() => ({
  settings: { endpoint: 'http://child.test', token: 'account-a' },
  repository: { session: vi.fn(), submitMessage: vi.fn() },
}));
vi.mock('@/hooks/use-repository', () => ({ useRepository: () => mocks.repository }));
vi.mock('@/providers/connection-provider', () => ({
  useConnectionSettings: () => ({ settings: mocks.settings }),
}));
const child = {
  id: 'child',
  parent_session_id: 'parent',
  workspace_id: 'ws',
  archived: false,
  mode: 'plan',
  approval_mode: 'ask',
  effort: 'low',
};
const view = () => (
  <ChildConversationFollowup sessionId="child" parentSessionId="parent" workspaceId="ws" />
);
function type(text = 'Explain the evidence') {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: text } });
}
function send() {
  fireEvent.submit(screen.getByRole('textbox').closest('form')!);
}

beforeEach(() => {
  sessionStorage.clear();
  mocks.settings = { endpoint: 'http://child.test', token: 'account-a' };
  mocks.repository.session.mockReset().mockResolvedValue(child);
  mocks.repository.submitMessage.mockReset().mockResolvedValue({ state: 'pending_steer' });
});
afterEach(cleanup);

describe('existing child follow-ups', () => {
  it('reuses an uncertain request after closing the panel even if defaults changed', async () => {
    mocks.repository.submitMessage.mockRejectedValueOnce(new Error('Response lost'));
    const first = render(view());
    type('Retry this finding');
    send();
    await screen.findByText('Response lost');
    const original = mocks.repository.submitMessage.mock.calls[0]![1];
    first.unmount();
    mocks.repository.session.mockResolvedValue({ ...child, mode: 'edit', approval_mode: 'bypass' });
    render(view());
    expect(screen.getByRole('textbox')).toHaveValue('Retry this finding');
    send();
    await screen.findByText('Follow-up will join the running conversation');
    expect(mocks.repository.submitMessage.mock.calls[1]![1]).toEqual(original);
  });

  it('isolates drafts and cancels a pending lookup when credentials change', async () => {
    let resolve!: (value: typeof child) => void;
    mocks.repository.session.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const rendered = render(view());
    type('Private review');
    send();
    const signal = mocks.repository.session.mock.calls[0]![2] as AbortSignal;
    mocks.settings = { ...mocks.settings, token: 'account-b' };
    rendered.rerender(view());
    expect(screen.getByRole('textbox')).toHaveValue('');
    expect(signal.aborted).toBe(true);
    resolve(child);
    await waitFor(() => expect(mocks.repository.submitMessage).not.toHaveBeenCalled());
    mocks.settings = { ...mocks.settings, token: 'account-a' };
    rendered.rerender(view());
    expect(screen.getByRole('textbox')).toHaveValue('Private review');
  });
});
