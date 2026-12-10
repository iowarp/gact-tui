import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPEN_BROWSER_PAGE_EVENT, OPENING_BROWSER_PAGE_EVENT } from '@/lib/html-in-browser';
import {
  activeLinkBrowserHost,
  openLink,
  prepareLink,
  useLinkBrowserHost,
  useLinkBrowserView,
} from './open-link';

const external = vi.hoisted(() => ({
  openExternalUrl: vi.fn(),
  openExternalUrlOrToast: vi.fn(),
  prepareExternalUrl: vi.fn(),
  pageOpen: vi.fn(),
  pageCancel: vi.fn(),
}));
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));

vi.mock('@/tauri/external-url', () => ({
  openExternalUrl: external.openExternalUrl,
  openExternalUrlOrToast: external.openExternalUrlOrToast,
  prepareExternalUrl: external.prepareExternalUrl,
}));
vi.mock('sonner', () => ({ toast }));

const repository = { openBrowserPage: vi.fn() };
const shown = vi.fn();
const opening = vi.fn();

beforeEach(() => {
  external.openExternalUrl.mockResolvedValue(undefined);
  external.pageOpen.mockResolvedValue(undefined);
  external.prepareExternalUrl.mockReturnValue({
    open: external.pageOpen,
    cancel: external.pageCancel,
  });
  repository.openBrowserPage.mockResolvedValue({ id: 'page_1', title: 'Docs', host: 'x' });
  window.addEventListener(OPEN_BROWSER_PAGE_EVENT, shown);
  window.addEventListener(OPENING_BROWSER_PAGE_EVENT, opening);
});

afterEach(() => {
  cleanup();
  window.removeEventListener(OPEN_BROWSER_PAGE_EVENT, shown);
  window.removeEventListener(OPENING_BROWSER_PAGE_EVENT, opening);
  vi.resetAllMocks();
});

function hostConversation(tabs: boolean, sessionId = 'sess_1') {
  return renderHook(() => useLinkBrowserHost(repository, sessionId, { tabs }));
}

function detailOf(listener: typeof shown) {
  const call = listener.mock.calls.at(-1);
  if (!call) throw new Error('no event was dispatched');
  return (call[0] as CustomEvent).detail;
}

describe('openLink with no conversation on screen', () => {
  it("opens a web link in the person's browser and says so", () => {
    expect(openLink('https://iowarp.ai')).toBe('outside');
    expect(external.openExternalUrl).toHaveBeenCalledWith('https://iowarp.ai');
    expect(toast).toHaveBeenCalledWith('Opened in your browser', expect.anything());
    expect(repository.openBrowserPage).not.toHaveBeenCalled();
  });

  it('does not add the note to a new-tab click or a non-web link', () => {
    openLink('https://iowarp.ai', { newTab: true });
    openLink('mailto:team@iowarp.ai');
    expect(external.openExternalUrl).toHaveBeenCalledTimes(2);
    expect(toast).not.toHaveBeenCalled();
  });

  it("refuses a page on CLIO's computer, which only its Browser can reach", () => {
    const onOpenError = vi.fn();
    expect(openLink('http://127.0.0.1:43123/sign-in', { onOpenError })).toBe('unavailable');
    expect(external.openExternalUrl).not.toHaveBeenCalled();
    expect(onOpenError).toHaveBeenCalledWith(expect.any(Error));
  });

  it('reports a failed outside open to the caller', async () => {
    external.openExternalUrl.mockRejectedValue(new Error('blocked'));
    const onOpenError = vi.fn();
    openLink('https://iowarp.ai', { onOpenError });
    await vi.waitFor(() => expect(onOpenError).toHaveBeenCalledWith(new Error('blocked')));
  });
});

describe('openLink in a conversation', () => {
  it("opens a plain click in the conversation's Browser and shows the page", async () => {
    hostConversation(true);
    expect(openLink('https://iowarp.ai/docs')).toBe('browser');
    await vi.waitFor(() => expect(shown).toHaveBeenCalled());
    expect(repository.openBrowserPage).toHaveBeenCalledWith('sess_1', 'https://iowarp.ai/docs');
    expect(detailOf(shown)).toEqual({ pageId: 'page_1', sessionId: 'sess_1', label: 'Docs' });
    expect(external.openExternalUrl).not.toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalled();
  });

  it('opens a new-tab click in a Browser tab behind the shown page', async () => {
    hostConversation(true);
    expect(openLink('https://iowarp.ai/docs', { newTab: true })).toBe('browser-tab');
    await vi.waitFor(() =>
      expect(repository.openBrowserPage).toHaveBeenCalledWith('sess_1', 'https://iowarp.ai/docs'),
    );
    // No reveal: the workbench adds every new page as a tab behind the shown one.
    expect(opening).not.toHaveBeenCalled();
    expect(shown).not.toHaveBeenCalled();
  });

  it("offers the person's browser when a new tab cannot open", async () => {
    hostConversation(true);
    repository.openBrowserPage.mockRejectedValue(new Error('navigation_blocked'));
    openLink('https://iowarp.ai/docs', { newTab: true });
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalled());
    const options = toast.error.mock.calls[0][1] as { action: { onClick: () => void } };
    options.action.onClick();
    expect(external.openExternalUrlOrToast).toHaveBeenCalledWith('https://iowarp.ai/docs');
  });

  it('sends a new-tab click outside where the view keeps no tabs', () => {
    hostConversation(false);
    expect(openLink('https://iowarp.ai/docs', { newTab: true })).toBe('outside');
    expect(external.openExternalUrl).toHaveBeenCalledWith('https://iowarp.ai/docs');
    expect(repository.openBrowserPage).not.toHaveBeenCalled();
  });

  it("keeps a page on CLIO's computer in its Browser even on a new-tab click", () => {
    hostConversation(false);
    expect(openLink('http://localhost:8080/sign-in', { newTab: true })).toBe('browser');
    expect(external.openExternalUrl).not.toHaveBeenCalled();
  });

  it('opens a non-web link outside', () => {
    hostConversation(true);
    expect(openLink('mailto:team@iowarp.ai')).toBe('outside');
    expect(repository.openBrowserPage).not.toHaveBeenCalled();
  });

  it('follows the newest conversation and returns to the one behind it', () => {
    hostConversation(true, 'sess_page');
    const plugin = hostConversation(false, 'sess_plugin');
    expect(activeLinkBrowserHost()).toMatchObject({ sessionId: 'sess_plugin', tabs: false });
    plugin.unmount();
    expect(activeLinkBrowserHost()).toMatchObject({ sessionId: 'sess_page', tabs: true });
  });

  it("shows a page opened from a window over the app in that window's view", async () => {
    hostConversation(true);
    const settings = renderHook(() => useLinkBrowserView('settings'));
    expect(settings.result.current).toMatchObject({ sessionId: 'sess_1', view: 'settings' });
    openLink('https://iowarp.ai');
    await vi.waitFor(() => expect(shown).toHaveBeenCalled());
    expect(detailOf(opening)).toMatchObject({ view: 'settings' });
    expect(detailOf(shown)).toMatchObject({ view: 'settings' });
    act(() => settings.unmount());
    expect(activeLinkBrowserHost()?.view).toBeUndefined();
  });
});

describe('prepareLink', () => {
  it("reserves the person's browser during the click when no conversation is on screen", async () => {
    const page = prepareLink();
    expect(external.prepareExternalUrl).toHaveBeenCalledOnce();
    await page.open('https://github.com/login/device');
    expect(external.pageOpen).toHaveBeenCalledWith('https://github.com/login/device');
    expect(toast).toHaveBeenCalledWith('Opened in your browser', expect.anything());
  });

  it("opens in the conversation's Browser without reserving anything", async () => {
    hostConversation(true);
    const page = prepareLink();
    expect(external.prepareExternalUrl).not.toHaveBeenCalled();
    await page.open('https://github.com/login/device');
    expect(repository.openBrowserPage).toHaveBeenCalledWith(
      'sess_1',
      'https://github.com/login/device',
    );
  });

  it('opens nothing once cancelled', async () => {
    hostConversation(true);
    const page = prepareLink();
    page.cancel();
    await page.open('https://github.com/login/device');
    expect(repository.openBrowserPage).not.toHaveBeenCalled();
  });
});
