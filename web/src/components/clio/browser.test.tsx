import { describe, expect, it } from 'vitest';
import { keyInput, pagePoint } from './browser-live-input';
import { browserLiveSocketTarget } from './browser-live-socket';

describe('the live view maps the shown frame to page pixels', () => {
  const viewport = { width: 1280, height: 800 };

  it('scales a point on a frame that fills its box', () => {
    const box = { left: 0, top: 0, width: 640, height: 400 };
    expect(pagePoint(320, 200, box, viewport)).toEqual({ x: 640, y: 400 });
  });

  it('accounts for the letterbox of a tall box (a phone)', () => {
    const box = { left: 0, top: 100, width: 390, height: 600 };
    // The frame is 390 x 243.75, centred: it starts 178.125 px down the box.
    expect(pagePoint(195, 100 + 178.125 + 121.875, box, viewport)).toEqual({ x: 640, y: 400 });
    expect(pagePoint(195, 110, box, viewport)).toBeNull();
  });

  it('sends nothing before the page reported its size', () => {
    expect(
      pagePoint(1, 1, { left: 0, top: 0, width: 10, height: 10 }, { width: 0, height: 0 }),
    ).toBeNull();
  });
});

describe('keys', () => {
  it('sends printable characters as text and the rest as keys with modifiers', () => {
    const plain = { ctrlKey: false, metaKey: false, altKey: false };
    expect(keyInput({ key: 'a', ...plain })).toEqual({ type: 'text', text: 'a' });
    expect(keyInput({ key: 'Enter', ...plain })).toEqual({
      type: 'key',
      action: 'press',
      key: 'Enter',
    });
    expect(keyInput({ key: 'a', ...plain, ctrlKey: true })).toEqual({
      type: 'key',
      action: 'press',
      key: 'Control+a',
    });
  });
});

describe('the live socket', () => {
  it('speaks the browser protocol and carries the token beside it', () => {
    const { url, protocols } = browserLiveSocketTarget(
      'https://agent.example/',
      'secret',
      'sess 1',
      'p2',
    );
    expect(url.toString()).toBe('wss://agent.example/v1/sessions/sess%201/browser/p2/live');
    expect(protocols).toEqual(['clio.browser.v1', 'clio-bearer.c2VjcmV0']);
    expect(browserLiveSocketTarget('http://127.0.0.1', undefined, 's', 'p1').protocols).toEqual([
      'clio.browser.v1',
    ]);
  });
});
