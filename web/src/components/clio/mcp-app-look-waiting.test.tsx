import type { TransportFrame } from '@clio/core/v3';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchMcpAppLookFrame, McpAppLooks } from './mcp-app-look';
import { resetWaitingViewLooks, trackViewLook, useWaitingViewLook } from './mcp-app-look-waiting';
import { ViewLookWaiting } from './mcp-app-look-waiting-notice';
import { noteMcpApp, OPEN_MCP_APP_TAB_EVENT, resetMcpAppLiveSet } from './mcp-app-live-set';

/** An IntersectionObserver the test drives: `show(false)` scrolls the frame away. */
class FakeObserver {
  static last: FakeObserver | undefined;
  constructor(private readonly callback: IntersectionObserverCallback) {
    FakeObserver.last = this;
  }
  observe = vi.fn();
  disconnect = vi.fn();
  show(visible: boolean) {
    this.callback(
      [{ isIntersecting: visible } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}

const target = {
  label: 'GNSS stations',
  appInstanceId: 'app1',
  dataRef: 'ref',
  sessionId: 's1',
  resourceUri: 'ui://geo/globe',
  sourceServer: 'geo',
  toolName: 'show_on_globe',
};

function lookFrame(callId: string): TransportFrame {
  return {
    cursor: '1',
    eventName: 'mcp_app_look',
    receivedAt: '2026-11-14T00:00:00Z',
    data: {
      protocol_version: '0.3',
      type: 'mcp_app_look',
      occurred_at: '2026-11-14T00:00:00Z',
      scope: { connection_id: 'local', session_id: 's1' },
      payload: { session_id: 's1', app_instance_id: 'app1', call_id: callId, max_side: 900 },
    },
  };
}

/** A frame laid out in the window (jsdom lays nothing out), or one with no box at all. */
function frameOnScreen(shown = true): Element {
  const frame = document.createElement('iframe');
  Object.assign(frame, {
    getClientRects: () => (shown ? [{}] : []),
    getBoundingClientRect: () => ({ left: 10, top: 10, right: 400, bottom: 300 }),
  });
  return frame;
}

function Probe({
  sessionId,
  appInstanceId,
  view,
}: {
  sessionId?: string;
  appInstanceId?: string;
  view?: string;
}) {
  const look = useWaitingViewLook({ sessionId, appInstanceId, view });
  return look ? (
    <span data-look={look.appInstanceId}>
      <ViewLookWaiting look={look} />
    </span>
  ) : (
    <span>nothing hidden</span>
  );
}

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', FakeObserver);
});

afterEach(() => {
  cleanup();
  act(() => resetWaitingViewLooks());
  vi.unstubAllGlobals();
});

describe('a look that waits on a view the person cannot see (DOCS-F2)', () => {
  it('answers a look still hidden after 30 s in words: the view was not on screen', async () => {
    vi.useFakeTimers();
    try {
      for (const [hidden, reason] of [
        [true, 'view_not_visible'],
        [false, 'snapshot_unanswered'],
      ] as const) {
        const postMcpAppLook = vi.fn().mockResolvedValue({});
        const looks = new McpAppLooks(
          { setMcpAppShown: vi.fn().mockResolvedValue({}), postMcpAppLook },
          { sessionId: 's1', appInstanceId: 'app1', dataRef: 'ref' },
          (() => new Promise(() => undefined)) as never,
          (callId) =>
            trackViewLook(
              { callId, sessionId: 's1', appInstanceId: 'app1', reveal: vi.fn() },
              frameOnScreen(),
            ),
        );
        looks.start();
        dispatchMcpAppLookFrame(lookFrame(`look_${reason}`));
        await vi.advanceTimersByTimeAsync(10);
        if (hidden) FakeObserver.last!.show(false);
        await vi.advanceTimersByTimeAsync(30_000);
        expect(postMcpAppLook).toHaveBeenCalledTimes(1);
        const answer = postMcpAppLook.mock.calls[0]![2] as {
          error: { reason: string; message: string };
        };
        expect(answer.error.reason).toBe(reason);
        if (hidden) expect(answer.error.message).toContain('Ask the person to show the view');
        looks.stop();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('waits for a hidden frame to be shown, then takes the snapshot', async () => {
    const snapshot = vi.fn().mockResolvedValue({ image: 'data:image/png;base64,iVBORw0KGgo=' });
    const postMcpAppLook = vi.fn().mockResolvedValue({});
    const looks = new McpAppLooks(
      { setMcpAppShown: vi.fn().mockResolvedValue({}), postMcpAppLook },
      { sessionId: 's1', appInstanceId: 'app1', dataRef: 'ref' },
      snapshot,
      (callId) =>
        trackViewLook(
          { callId, sessionId: 's1', appInstanceId: 'app1', reveal: vi.fn() },
          frameOnScreen(false),
        ),
    );
    looks.start();
    render(<Probe appInstanceId="app1" />);
    act(() => dispatchMcpAppLookFrame(lookFrame('look_hidden')));
    // Hidden from the start: said at once, and no snapshot of a frame with no size.
    expect(screen.getByText('waiting to see the view')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(snapshot).not.toHaveBeenCalled();
    act(() => FakeObserver.last!.show(true));
    await vi.waitFor(() => expect(postMcpAppLook).toHaveBeenCalledTimes(1));
    expect(postMcpAppLook.mock.calls[0]![2]).toMatchObject({ image: expect.any(String) });
    looks.stop();
  });

  it('a look at a view no mount here holds says so, opens its tab, or answers at 30 s', async () => {
    vi.useFakeTimers();
    try {
      const postMcpAppLook = vi.fn().mockResolvedValue({});
      const repository = {
        closeMcpApp: vi.fn(),
        setMcpAppDisplayMode: vi.fn().mockResolvedValue({}),
        pinMcpApp: vi.fn(),
        postMcpAppLook,
      };
      noteMcpApp(target, repository as never);
      const opened = vi.fn();
      window.addEventListener(OPEN_MCP_APP_TAB_EVENT, opened);
      render(<Probe sessionId="s1" />);
      act(() => dispatchMcpAppLookFrame(lookFrame('look_unheld')));
      expect(screen.getByText('waiting to see the view')).toBeTruthy();
      act(() => screen.getByRole('button', { name: 'Show it' }).click());
      expect(opened).toHaveBeenCalledTimes(1);
      await act(async () => vi.advanceTimersByTimeAsync(30_000));
      expect(postMcpAppLook).toHaveBeenCalledTimes(1);
      expect(postMcpAppLook.mock.calls[0]![1]).toBe('look_unheld');
      expect(postMcpAppLook.mock.calls[0]![2].error.reason).toBe('view_not_visible');
      expect(screen.getByText('nothing hidden')).toBeTruthy();
      window.removeEventListener(OPEN_MCP_APP_TAB_EVENT, opened);
    } finally {
      vi.useRealTimers();
      resetMcpAppLiveSet();
    }
  });
});
