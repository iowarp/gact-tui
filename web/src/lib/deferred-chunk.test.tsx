import { describe, expect, it, vi } from 'vitest';
import { deferredModule, prefetchDeferredChunks } from './deferred-chunk';

describe('deferredModule', () => {
  it('loads once and retries after a failure', async () => {
    const load = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue('chunk');
    const chunk = deferredModule(load);

    await expect(chunk.load()).rejects.toThrow('offline');
    expect(chunk.loaded()).toBeUndefined();
    await expect(chunk.load()).resolves.toBe('chunk');
    await chunk.load();
    expect(load).toHaveBeenCalledTimes(2);
    expect(chunk.loaded()).toBe('chunk');
  });

  it('is warmed by the idle prefetch', async () => {
    const load = vi.fn(async () => 'warm');
    const chunk = deferredModule(load);

    prefetchDeferredChunks();
    await vi.waitFor(() => expect(chunk.loaded()).toBe('warm'));
    expect(load).toHaveBeenCalledTimes(1);
  });
});
