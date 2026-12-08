import { TransportError } from '@clio/core/v3';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ServiceTimeoutError } from '@/hooks/use-connection-availability';
import { useServedEndpointProbe } from './connection-attempt';

const probe = vi.hoisted(() => vi.fn());
vi.mock('@/hooks/use-connection-availability', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/hooks/use-connection-availability')>()),
  probeConnection: probe,
}));

function served(endpoint: string) {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(() => useServedEndpointProbe(endpoint), { wrapper });
}

describe("the page's own agent", () => {
  it('is asked again while it has not answered yet, not handed to the address form', async () => {
    // A first load while the agent is busy starting: the first probes get no answer.
    probe
      .mockRejectedValueOnce(new ServiceTimeoutError())
      .mockRejectedValueOnce(new TransportError('refused', 0, 'network_unavailable'))
      .mockResolvedValueOnce({ state: 'healthy', label: 'Ready', detail: '' });
    const { result } = served('http://127.0.0.1:18970');
    expect(result.current).toEqual({ pending: true, answered: false });
    await waitFor(() => expect(result.current).toEqual({ pending: false, answered: true }), {
      timeout: 3_000,
    });
    expect(probe).toHaveBeenCalledTimes(3);
  });

  it('is not asked again once something that is not an agent answered', async () => {
    probe.mockReset().mockRejectedValue(new TransportError('Not Found', 404));
    const { result } = served('http://127.0.0.1:18971');
    await waitFor(() => expect(result.current).toEqual({ pending: false, answered: false }));
    expect(probe).toHaveBeenCalledTimes(1);
  });
});
