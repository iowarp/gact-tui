import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  inTauri: vi.fn(),
  listen: vi.fn(),
}));

vi.mock('@/lib/transport/tauri-runtime', () => ({ inTauri: mocks.inTauri }));
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }));

import { listenForDesktopResume } from './desktop-lifecycle';

describe('desktop lifecycle bridge', () => {
  beforeEach(() => {
    mocks.inTauri.mockReset();
    mocks.listen.mockReset();
  });

  it('does not load native listeners in a browser session', async () => {
    mocks.inTauri.mockReturnValue(false);

    const unlisten = await listenForDesktopResume(vi.fn());

    expect(mocks.listen).not.toHaveBeenCalled();
    expect(unlisten()).toBeUndefined();
  });
});
