import { HOST_SOURCE, VIEWER_SOURCE } from '@clio/hdf5-viewer/protocol';
import { TransportError } from '@clio/core/v3';
import { act, cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { FileViewerContentsRegistry } from './file-viewer-action-context';
import { FileViewerFactsRegistry } from './file-viewer-facts';
import { entityFacts, valuesAsTsv } from './hdf5-viewer-facts';
import { Hdf5ViewerFrame } from './hdf5-viewer-frame';

const repository = vi.hoisted(() => ({ readWorkspaceHdf5: vi.fn() }));
const theme = vi.hoisted(() => ({ resolvedTheme: 'dark' as 'dark' | 'light' }));
/** The desktop viewer origin's base URL, or undefined for the web app. */
const desktop = vi.hoisted(() => ({ base: undefined as string | undefined }));
vi.mock('@/hooks/use-repository', () => ({ useRepository: () => repository }));
// A named theme (Notebook) still maps to its light or dark variant.
vi.mock('@/theme/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/theme/runtime')>()),
  useThemeKey: () => `notebook:${theme.resolvedTheme}`,
}));
vi.mock('./hdf5-viewer-location', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./hdf5-viewer-location')>();
  return {
    ...actual,
    currentViewerLocation: () => actual.viewerLocation(window.location.origin, desktop.base),
  };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  desktop.base = undefined;
});

type FrameHost = {
  setFacts: ReturnType<typeof vi.fn<(id: string, facts?: readonly string[]) => void>>;
  setContents: ReturnType<typeof vi.fn<(id: string, read?: () => unknown) => void>>;
};

/** Render the frame and capture what it posts to the iframe window. */
function renderFrame(
  props: Partial<Parameters<typeof Hdf5ViewerFrame>[0]> = {},
  frame?: FrameHost,
) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <TooltipProvider>
      <FileViewerFactsRegistry.Provider value={frame?.setFacts}>
        <FileViewerContentsRegistry.Provider value={frame?.setContents}>
          {children}
        </FileViewerContentsRegistry.Provider>
      </FileViewerFactsRegistry.Provider>
    </TooltipProvider>
  );
  const view = render(
    <Hdf5ViewerFrame path="runs/water.h5" workspaceId="workspace_1" {...props} />,
    { wrapper },
  );
  const iframe = view.container.querySelector('iframe');
  if (!iframe?.contentWindow) throw new Error('iframe not rendered');
  const frameWindow = iframe.contentWindow;
  const posted = vi.spyOn(frameWindow, 'postMessage').mockImplementation(() => undefined);
  const send = (data: unknown, origin = window.location.origin, source: unknown = frameWindow) =>
    act(() => {
      window.dispatchEvent(new MessageEvent('message', { data, origin, source: source as Window }));
    });
  return { view, iframe, posted, send };
}

function lastMessage(posted: ReturnType<typeof vi.spyOn>) {
  return posted.mock.calls.at(-1)?.[0];
}

describe('Hdf5ViewerFrame', () => {
  it('answers ready with the file and initial locator', () => {
    const { posted, send } = renderFrame({ locator: '/entry/data' });
    send({ source: VIEWER_SOURCE, type: 'ready', protocol: 1 });
    expect(posted).toHaveBeenCalledWith(
      {
        source: HOST_SOURCE,
        type: 'init',
        protocol: 1,
        filepath: 'runs/water.h5',
        locator: '/entry/data',
        revision: 0,
        theme: 'dark',
      },
      window.location.origin,
      [],
    );
  });

  it('serves fetches through the repository and pins the file', async () => {
    repository.readWorkspaceHdf5.mockResolvedValue(new Uint8Array([7, 8, 9]));
    const { posted, send } = renderFrame();
    send({
      source: VIEWER_SOURCE,
      type: 'fetch',
      id: 4,
      endpoint: 'data',
      // The viewer cannot redirect the read to another file.
      params: { file: '../secrets.h5', path: '/entry/I', selection: '0:3' },
    });

    expect(repository.readWorkspaceHdf5).toHaveBeenCalledWith(
      'workspace_1',
      'data',
      { file: 'runs/water.h5', path: '/entry/I', selection: '0:3' },
      expect.any(AbortSignal),
    );
    await vi.waitFor(() =>
      expect(lastMessage(posted)).toMatchObject({ type: 'response', id: 4, ok: true }),
    );
    const [message, , transfer] = posted.mock.calls.at(-1) as unknown as [
      { body: ArrayBuffer },
      string,
      Transferable[],
    ];
    expect([...new Uint8Array(message.body)]).toEqual([7, 8, 9]);
    expect(transfer).toEqual([message.body]);
  });

  it('forwards transport errors with their status', async () => {
    repository.readWorkspaceHdf5.mockRejectedValue(
      new TransportError('/nope is not a valid path in water.h5', 404),
    );
    const { posted, send } = renderFrame();
    send({
      source: VIEWER_SOURCE,
      type: 'fetch',
      id: 1,
      endpoint: 'meta',
      params: { path: '/nope' },
    });
    await vi.waitFor(() =>
      expect(lastMessage(posted)).toEqual({
        source: HOST_SOURCE,
        type: 'response',
        id: 1,
        ok: false,
        status: 404,
        message: '/nope is not a valid path in water.h5',
      }),
    );
  });

  it('ignores messages from other windows, origins and protocols', () => {
    const onSelect = vi.fn();
    const { send } = renderFrame({ onSelect });
    const select = { source: VIEWER_SOURCE, type: 'select', locator: '/x' };
    send(select, 'https://evil.example');
    send(select, window.location.origin, window);
    send({ ...select, source: 'someone-else' });
    send({ source: VIEWER_SOURCE, type: 'fetch', id: 1, endpoint: 'files', params: {} });
    expect(onSelect).not.toHaveBeenCalled();
    expect(repository.readWorkspaceHdf5).not.toHaveBeenCalled();
  });
});

describe('entityFacts and valuesAsTsv', () => {
  it('names a scalar and skips the file root', () => {
    expect(entityFacts({ locator: '/', kind: 'group' })).toEqual([]);
    expect(entityFacts({ locator: '/x', kind: 'dataset', shape: [], dtype: 'int16' })).toEqual([
      '/x',
      'scalar',
      'int16',
    ]);
  });

  it('writes a value, a column and a matrix', () => {
    expect(valuesAsTsv(3.5)).toBe('3.5');
    expect(valuesAsTsv([1, 2])).toBe('1\n2');
    expect(
      valuesAsTsv([
        [1, 2],
        [3, 4],
      ]),
    ).toBe('1\t2\n3\t4');
    expect(valuesAsTsv(null)).toBeUndefined();
  });
});

describe('Hdf5ViewerFrame in the packaged desktop app', () => {
  const viewerOrigin = 'http://gact-viewer.localhost';

  function renderDesktop() {
    desktop.base = `${viewerOrigin}/`;
    return renderFrame();
  }

  it('talks only to the viewer origin', () => {
    const { posted, send } = renderDesktop();
    send({ source: VIEWER_SOURCE, type: 'ready', protocol: 1 });
    expect(posted).not.toHaveBeenCalled();

    send({ source: VIEWER_SOURCE, type: 'ready', protocol: 1 }, viewerOrigin);
    expect(posted).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'init', filepath: 'runs/water.h5' }),
      viewerOrigin,
      [],
    );
  });

  it('pins the file even when the viewer names another one', async () => {
    repository.readWorkspaceHdf5.mockResolvedValue(new Uint8Array([1]));
    const { send } = renderDesktop();
    send({ source: VIEWER_SOURCE, type: 'ready', protocol: 1 }, viewerOrigin);
    send(
      {
        source: VIEWER_SOURCE,
        type: 'fetch',
        id: 1,
        endpoint: 'meta',
        params: { file: 'secrets.h5', path: '/' },
      },
      viewerOrigin,
    );
    await act(async () => undefined);
    expect(repository.readWorkspaceHdf5).toHaveBeenCalledWith(
      'workspace_1',
      'meta',
      { file: 'runs/water.h5', path: '/' },
      expect.any(AbortSignal),
    );
  });
});
