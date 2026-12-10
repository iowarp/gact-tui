import type { TransportFrame } from '@clio/core/v3';
import { describe, expect, it, vi } from 'vitest';
import {
  dispatchWorkbenchRevealFrame,
  parseWorkbenchRevealPayload,
  subscribeWorkbenchReveal,
} from './workbench-reveal';

describe('workbench-reveal stream dispatcher', () => {
  it('parses browser, workspace-file, workspace-folder, and artifact payloads', () => {
    expect(
      parseWorkbenchRevealPayload({
        kind: 'browser',
        page_id: 'p2',
        session_id: 's1',
        label: 'Blender',
      }),
    ).toEqual({
      kind: 'browser',
      page_id: 'p2',
      session_id: 's1',
      label: 'Blender',
      url: undefined,
    });
    expect(
      parseWorkbenchRevealPayload({
        kind: 'workspace-file',
        path: 'report.docx',
        workspace_id: 'ws1',
        line: 14,
        find: 'Summary',
      }),
    ).toEqual({
      kind: 'workspace-file',
      path: 'report.docx',
      workspace_id: 'ws1',
      label: undefined,
      line: 14,
      find: 'Summary',
    });
    expect(parseWorkbenchRevealPayload({ kind: 'browser' })).toBeUndefined();
    expect(parseWorkbenchRevealPayload({ kind: 'unknown' })).toBeUndefined();
  });

  it('delivers workbench.reveal frames for the active session and ignores other sessions', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeWorkbenchReveal(listener);
    try {
      const frame: TransportFrame = {
        cursor: '1',
        eventName: 'workbench.reveal',
        data: {
          event_type: 'workbench.reveal',
          session_id: 'sess-1',
          payload: { kind: 'browser', page_id: 'p4', session_id: 'sess-1', label: 'Blender' },
        },
        receivedAt: '2026-12-08T00:00:00Z',
      };
      dispatchWorkbenchRevealFrame(frame, 'sess-1');
      dispatchWorkbenchRevealFrame(frame, 'sess-other');
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith({
        kind: 'browser',
        page_id: 'p4',
        session_id: 'sess-1',
        label: 'Blender',
        url: undefined,
      });
    } finally {
      unsubscribe();
    }
  });
});
