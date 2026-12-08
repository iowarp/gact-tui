import { Catalog, MessageProcessor, type A2uiMessage } from '@a2ui/web_core/v0_9';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CLIO_WORKSPACE_CATALOG_ROW } from '@/test-fixtures/a2ui/v0_9_1/fixtures';
import { OPEN_BROWSER_PAGE_EVENT } from '@/lib/html-in-browser';
import { useLinkBrowserHost } from '@/lib/open-link';
import { A2uiSurface, KERNEL_COMPONENTS, KERNEL_FUNCTIONS } from './kernel-catalog';

const repository = vi.hoisted(() => ({
  a2uiAction: vi.fn().mockResolvedValue({ status: 'accepted' }),
  a2uiCatalogs: vi.fn(),
  a2uiCapabilities: vi.fn(),
}));
const external = vi.hoisted(() => ({ openExternalUrl: vi.fn(), prepareExternalUrl: vi.fn() }));

vi.mock('@/hooks/use-repository', () => ({ useRepository: () => repository }));
// The kernel's openUrl function opens through this bridge, not window.open
// directly (window.open never reached the OS browser inside the desktop
// shell — see gact-tui#<external-links>), so these tests assert against it.
vi.mock('@/tauri/external-url', () => ({
  openExternalUrl: external.openExternalUrl,
  openExternalUrlOrToast: vi.fn(),
  prepareExternalUrl: external.prepareExternalUrl,
}));

beforeEach(() => {
  repository.a2uiCatalogs.mockResolvedValue({ rows: [CLIO_WORKSPACE_CATALOG_ROW], rejected: [] });
  repository.a2uiCapabilities.mockResolvedValue({
    agent: { 'v0.9': { supportedCatalogIds: [CLIO_WORKSPACE_CATALOG_ROW.catalogId] } },
    client: null,
    selection: null,
  });
  external.openExternalUrl.mockReset();
  external.openExternalUrl.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  repository.a2uiAction.mockClear();
  repository.a2uiCatalogs.mockClear();
  repository.a2uiCapabilities.mockClear();
  vi.restoreAllMocks();
});

const TEST_CATALOG_ID = 'test://kernel-catalog-open-url';
const testCatalog = new Catalog(
  TEST_CATALOG_ID,
  [...KERNEL_COMPONENTS.values()],
  [...KERNEL_FUNCTIONS.values()],
);

function buildOpenUrlSurface(url: string) {
  const surfaceId = 'open-url-surface';
  const processor = new MessageProcessor([testCatalog], async () => undefined, {
    version: 'v0.9.1',
  });
  processor.processMessages([
    { version: 'v0.9.1', createSurface: { surfaceId, catalogId: TEST_CATALOG_ID } },
    {
      version: 'v0.9.1',
      updateComponents: {
        surfaceId,
        components: [
          {
            id: 'root',
            component: 'Button',
            child: 'label',
            action: { functionCall: { call: 'openUrl', args: { url } } },
          },
          { id: 'label', component: 'Text', text: 'Open' },
        ],
      },
    },
  ] as A2uiMessage[]);
  const surface = processor.model.getSurface(surfaceId);
  if (!surface) throw new Error('Expected the test surface to exist');
  return surface;
}

/**
 * The official Basic catalog's `openUrl` (`@a2ui/web_core`'s
 * `OpenUrlImplementation`) opens any `http:`/`https:` URL — S8 known gap,
 * `contract/SPEC.md`. `KERNEL_FUNCTIONS` overrides it (`kernel-catalog.tsx`)
 * to enforce owner decision 11's allowlist (`A2UI_ALLOWED_URL_SCHEMES`:
 * `https:`/`artifact:`/`resource:`, excluding plain `http:`) the same way
 * the render-time media guards (Image/Video/AudioPlayer) do.
 */
describe('kernel openUrl allowlist (owner decision 11)', () => {
  it('opens an allowed https: URL', async () => {
    const surface = buildOpenUrlSurface('https://iowarp.ai/docs');

    render(<A2uiSurface surface={surface} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));

    await vi.waitFor(() =>
      expect(external.openExternalUrl).toHaveBeenCalledWith('https://iowarp.ai/docs'),
    );
  });

  it('blocks a plain http: URL instead of opening it', async () => {
    const surface = buildOpenUrlSurface('http://iowarp.ai/docs');
    const onError = vi.fn();
    surface.onError.subscribe(onError);

    render(<A2uiSurface surface={surface} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));

    expect(external.openExternalUrl).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'VALIDATION_FAILED',
        message: expect.stringContaining('"http:" is not an allowed URL scheme'),
      }),
    );
  });

  it('blocks a non-http(s) scheme such as javascript:', async () => {
    // eslint-disable-next-line no-script-url -- proving the allowlist blocks it, never executed
    const surface = buildOpenUrlSurface('javascript:alert(1)');
    const onError = vi.fn();
    surface.onError.subscribe(onError);

    render(<A2uiSurface surface={surface} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));

    expect(external.openExternalUrl).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
  });

  it('reports a failed open through the same wire-reportable code', async () => {
    external.openExternalUrl.mockRejectedValue(new Error('The scope rejected this URL.'));
    const surface = buildOpenUrlSurface('https://iowarp.ai/docs');
    const onError = vi.fn();
    surface.onError.subscribe(onError);

    render(<A2uiSurface surface={surface} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));

    await vi.waitFor(() =>
      expect(onError).toHaveBeenCalledWith(
        expect.objectContaining({
          code: 'VALIDATION_FAILED',
          message: 'The scope rejected this URL.',
        }),
      ),
    );
  });
});

/**
 * A loopback `http:` link (`isA2uiLoopbackLink`) names a page on CLIO's own
 * computer, such as a local MCP server's sign-in page. It opens in the
 * conversation's shared in-app Browser, never in the person's browser; every
 * other `http:` link stays refused above.
 */
describe('kernel openUrl loopback links', () => {
  afterEach(() => browserLinks.splice(0));
  const browserLinks: string[] = [];
  // Stable, so the owner registers once.
  const repositoryWithBrowser = {
    openBrowserPage: async (_session: string, url: string) => {
      browserLinks.push(url);
      return { id: 'page_1', title: 'Sign in', host: '127.0.0.1' } as never;
    },
  };

  function BrowserLinkOwner({ sessionId }: { sessionId: string }) {
    useLinkBrowserHost(repositoryWithBrowser, sessionId, { tabs: true });
    return null;
  }

  it.each([
    'http://127.0.0.1:43123/relay/asks/a1?t=x',
    'http://localhost:8080/sign-in',
    'http://[::1]:9000/',
  ])('opens %s in the in-app browser and reveals its tab', async (url) => {
    const shown = vi.fn();
    window.addEventListener(OPEN_BROWSER_PAGE_EVENT, shown);
    render(
      <>
        <BrowserLinkOwner sessionId="sess_1" />
        <A2uiSurface surface={buildOpenUrlSurface(url)} />
      </>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));

    await vi.waitFor(() => expect(shown).toHaveBeenCalled());
    window.removeEventListener(OPEN_BROWSER_PAGE_EVENT, shown);
    expect(browserLinks).toEqual([url]);
    expect(external.openExternalUrl).not.toHaveBeenCalled();
    expect((shown.mock.calls[0][0] as CustomEvent).detail).toEqual({
      pageId: 'page_1',
      sessionId: 'sess_1',
      label: 'Sign in',
    });
  });

  it.each([
    'http://127.0.0.1/no-port',
    'http://user@127.0.0.1:8080/',
    'http://127.0.0.1.evil.example:8080/',
    'http://10.0.0.5:8080/',
  ])('still refuses %s', async (url) => {
    const surface = buildOpenUrlSurface(url);
    const onError = vi.fn();
    surface.onError.subscribe(onError);
    render(
      <>
        <BrowserLinkOwner sessionId="sess_1" />
        <A2uiSurface surface={surface} />
      </>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));

    expect(browserLinks).toEqual([]);
    expect(external.openExternalUrl).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
  });

  it('opens an https: link in the in-app browser too when a conversation is on screen', async () => {
    const shown = vi.fn();
    window.addEventListener(OPEN_BROWSER_PAGE_EVENT, shown);
    render(
      <>
        <BrowserLinkOwner sessionId="sess_1" />
        <A2uiSurface surface={buildOpenUrlSurface('https://iowarp.ai/docs')} />
      </>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));

    await vi.waitFor(() => expect(shown).toHaveBeenCalled());
    window.removeEventListener(OPEN_BROWSER_PAGE_EVENT, shown);
    expect(browserLinks).toEqual(['https://iowarp.ai/docs']);
    expect(external.openExternalUrl).not.toHaveBeenCalled();
  });

  it('says so when no conversation can show the page', async () => {
    const surface = buildOpenUrlSurface('http://127.0.0.1:43123/relay/asks/a1');
    const onError = vi.fn();
    surface.onError.subscribe(onError);
    render(<A2uiSurface surface={surface} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));

    expect(external.openExternalUrl).not.toHaveBeenCalled();
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'VALIDATION_FAILED',
        message: expect.stringContaining('needs a conversation with a browser'),
      }),
    );
  });
});
