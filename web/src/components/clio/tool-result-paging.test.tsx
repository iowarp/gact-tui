import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClioToolInvocation } from './tool-invocation';

const { page } = vi.hoisted(() => ({ page: vi.fn() }));
vi.mock('@/hooks/use-repository', () => ({
  useRepository: () => ({ toolPresentationContent: page }),
}));
vi.mock('@/providers/connection-provider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/providers/connection-provider')>()),
  useConnectionSettings: () => ({ settings: { endpoint: 'http://127.0.0.1:8790' } }),
}));
// Job cards poll the service for task state; paging needs none.
vi.mock('@/hooks/use-job-snapshots', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-job-snapshots')>()),
  useToolJobs: () => [],
}));
afterEach(cleanup);
beforeEach(() => {
  page.mockReset();
  Range.prototype.getClientRects = vi.fn(
    () =>
      Array.from({ length: 40 }, (_, i) => ({
        top: i * 24,
        bottom: (i + 1) * 24,
        width: 100,
        height: 24,
      })) as unknown as DOMRectList,
  );
});

function view(resultSha256?: string) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <ClioToolInvocation
        tool={{
          id: 'call',
          session_id: 'session',
          name: 'arbitrary',
          state: 'succeeded',
          presentation: {
            summary: '',
            blocks: [
              {
                id: 'body',
                type: 'text',
                text: 'first ',
                content_ref: {
                  session_id: 'session',
                  call_id: 'call',
                  block_id: 'body',
                  cursor: 6,
                  total_chars: 17,
                  result_sha256: resultSha256,
                },
              },
            ],
          },
        }}
      />
    </QueryClientProvider>,
  );
}

describe('full presentation viewer paging', () => {
  it('one user action fetches contiguous pages and renders the complete result outside the transcript', async () => {
    page
      .mockResolvedValueOnce({ text: 'second ', cursor: 6, next_cursor: 13, total_chars: 17 })
      .mockResolvedValueOnce({ text: 'last', cursor: 13, next_cursor: null, total_chars: 17 });
    const { container } = view();
    expect(page).not.toHaveBeenCalled();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show more' }));
    const dialog = screen.getByRole('dialog');
    await waitFor(() => expect(within(dialog).getByText('first second last')).toBeVisible());
    expect(page.mock.calls).toEqual([
      ['session', 'call', 'body', 6, expect.any(AbortSignal), undefined],
      ['session', 'call', 'body', 13, expect.any(AbortSignal), undefined],
    ]);
    expect(container).not.toContainElement(dialog);
  });
  it('closing the viewer stops fetching and discards a late page before reopening', async () => {
    let resolvePage!: (value: unknown) => void;
    page.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePage = resolve;
        }),
    );
    view();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    const signal = page.mock.calls[0]![4] as AbortSignal;
    expect(signal.aborted).toBe(false);
    await user.keyboard('{Escape}');
    expect(signal.aborted).toBe(true);
    resolvePage({ text: 'second ', cursor: 6, next_cursor: 13, total_chars: 17 });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(page).toHaveBeenCalledTimes(1);
    page.mockResolvedValueOnce({
      text: 'second last',
      cursor: 6,
      next_cursor: null,
      total_chars: 17,
    });
    await user.click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() =>
      expect(within(screen.getByRole('dialog')).getByText('first second last')).toBeVisible(),
    );
    expect(page.mock.calls[1]).toEqual([
      'session',
      'call',
      'body',
      6,
      expect.any(AbortSignal),
      undefined,
    ]);
  });
  it('binds every fetched page to the recorded result digest', async () => {
    const digest = 'a'.repeat(64);
    page
      .mockResolvedValueOnce({ text: 'second ', cursor: 6, next_cursor: 13, total_chars: 17 })
      .mockResolvedValueOnce({ text: 'last', cursor: 13, next_cursor: null, total_chars: 17 });
    view(digest);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show more' }));
    await waitFor(() =>
      expect(within(screen.getByRole('dialog')).getByText('first second last')).toBeVisible(),
    );
    expect(page.mock.calls).toEqual([
      ['session', 'call', 'body', 6, expect.any(AbortSignal), digest],
      ['session', 'call', 'body', 13, expect.any(AbortSignal), digest],
    ]);
  });
  it('surfaces a discontinuous cursor without appending incorrect content', async () => {
    page.mockResolvedValueOnce({ text: 'wrong', cursor: 5, next_cursor: null, total_chars: 17 });
    view();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Show more' }));
    expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(
      'Invalid result content cursor',
    );
    expect(screen.queryByText('wrong')).not.toBeInTheDocument();
  });
});
