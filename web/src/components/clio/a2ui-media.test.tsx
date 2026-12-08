import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { A2uiReferenceSessionProvider } from '@/lib/a2ui/reference-session';

const fake = vi.hoisted(() => ({
  resolveA2uiReference: vi.fn(),
  readA2uiReferenceBytes: vi.fn(),
}));

vi.mock('@/hooks/use-repository', () => ({ useRepository: () => fake }));
vi.mock('@/providers/connection-provider', () => ({
  useConnectionSettings: () => ({ settings: { endpoint: 'http://remote.example:8790' } }),
}));

import { A2uiMedia } from './a2ui-media';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderMedia(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <A2uiReferenceSessionProvider value="sess_1">{ui}</A2uiReferenceSessionProvider>
    </QueryClientProvider>,
  );
}

describe('A2uiMedia', () => {
  it('never auto-loads external https media; it offers an explicit link', async () => {
    renderMedia(
      <A2uiMedia
        componentId="img"
        kind="image"
        label="Plot"
        url="https://images.example.org/a.png"
      />,
    );

    const notice = await screen.findByRole('alert');
    expect(notice).toHaveAttribute('data-reason', 'external_media_not_loaded');
    expect(screen.getByRole('link', { name: /images\.example\.org/u })).toHaveAttribute(
      'href',
      'https://images.example.org/a.png',
    );
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(fake.resolveA2uiReference).not.toHaveBeenCalled();
  });

  it('keeps blocking executable schemes before anything resolves', async () => {
    renderMedia(<A2uiMedia componentId="img" kind="image" url="javascript:alert(1)" />);
    expect(await screen.findByRole('alert')).toHaveAttribute('data-reason', 'url_blocked');
    expect(fake.resolveA2uiReference).not.toHaveBeenCalled();
  });
});
