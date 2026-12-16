import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIO_WORKSPACE_CATALOG_ROW } from '@/test-fixtures/a2ui/v0_9_1/fixtures';
import { pending, renderPending } from './pending-interactions.test-helpers';

const repository = vi.hoisted(() => ({
  a2uiAction: vi.fn().mockResolvedValue({ status: 'accepted' }),
  a2uiCatalogs: vi.fn(),
}));

vi.mock('@/hooks/use-repository', () => ({ useRepository: () => repository }));

beforeEach(() => {
  repository.a2uiCatalogs.mockResolvedValue({ rows: [CLIO_WORKSPACE_CATALOG_ROW], rejected: [] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  repository.a2uiAction.mockClear();
  repository.a2uiCatalogs.mockClear();
});

describe('ClioPendingInteractions', () => {
  it('shows URL identity and never navigates before explicit consent', async () => {
    const user = userEvent.setup();
    const open = vi.spyOn(window, 'open').mockImplementation(() => {
      throw new Error('Navigation rejected');
    });
    const interaction = pending('question', {
      prompt: 'Open the result?',
      requires_human_response: true,
      actions: ['answer', 'cancel'],
      payload: {
        mode: 'url',
        url: 'https://xn--bcher-kva.example/report',
        container: 'isolated',
        punycode_warning: true,
        punycode_host: 'bücher.example',
        punycode_host_raw: 'xn--bcher-kva.example',
      },
    });
    const onResponse = renderPending([interaction]);

    expect(open).not.toHaveBeenCalled();
    expect(screen.getByText('Look-alike address warning')).toBeVisible();
    expect(screen.getByText('bücher.example')).toBeVisible();
    expect(screen.getByText('xn--bcher-kva.example')).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Open link' }));
    expect(open).toHaveBeenCalledWith(
      'https://xn--bcher-kva.example/report',
      '_blank',
      'noopener,noreferrer',
    );
    expect(
      screen.getByText('The browser blocked this link. It has not been accepted.'),
    ).toBeVisible();
    expect(onResponse).not.toHaveBeenCalled();
  });

  it('accepts explicitly requested navigation when noopener returns no window handle', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const interaction = pending('question', {
      requires_human_response: true,
      actions: ['answer', 'cancel'],
      payload: { mode: 'url', url: 'https://example.com/report' },
    });
    const onResponse = renderPending([interaction]);
    expect(open).not.toHaveBeenCalled();
    expect(onResponse).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Open link' }));
    expect(open).toHaveBeenCalledWith(
      'https://example.com/report',
      '_blank',
      'noopener,noreferrer',
    );
    await waitFor(() =>
      expect(onResponse).toHaveBeenCalledWith(interaction, {
        action: 'answer',
        metadata: { elicitation_action: 'accept' },
      }),
    );
    expect(
      screen.queryByText('The browser blocked this link. It has not been accepted.'),
    ).toBeNull();
  });

  it('answers a named subagent\'s ask in the conversation that started it', async () => {
    const user = userEvent.setup();
    const onResponse = vi.fn(async () => undefined);
    renderPending(
      [
        pending('permission', {
          id: 'permission:from-child',
          owner_session_id: 'sess_child',
          actions: ['allow'],
        }),
      ],
      { onResponse, ownerLabels: { sess_child: 'Evidence specialist' }, viewedSessionId: 'sess_root' },
    );

    expect(screen.getByText(/Evidence specialist/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open conversation' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Approve once' }));
    expect(onResponse).toHaveBeenCalledTimes(1);
  });

  it('suppresses duplicate responses while an interaction response is in flight', async () => {
    const user = userEvent.setup();
    let releaseResponse: (() => void) | undefined;
    const onResponse = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseResponse = resolve;
        }),
    );
    renderPending(
      [
        pending('permission', {
          id: 'permission:once',
          actions: ['allow'],
        }),
      ],
      { onResponse },
    );

    await user.dblClick(screen.getByRole('button', { name: 'Approve once' }));
    expect(onResponse).toHaveBeenCalledTimes(1);
    releaseResponse?.();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Approve once' })).toBeEnabled());
  });

  // The `a2ui` pending-interaction kind's own cases live in
  // pending-interactions-a2ui.test.tsx (split by behavior, CLIO-owned
  // TypeScript file-size ratchet).
});
