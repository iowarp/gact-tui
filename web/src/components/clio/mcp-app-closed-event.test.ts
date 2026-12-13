import type { TransportFrame } from '@clio/core/v3';
import { afterEach, describe, expect, it } from 'vitest';
import {
  dispatchMcpAppClosedFrame,
  findReplacementMcpApp,
  MCP_APP_CLOSED_EVENT,
  noteMcpApp,
  resetMcpAppLiveSet,
  useMcpAppLiveSetStore,
} from './mcp-app-live-set';

const target = {
  label: 'Render view',
  appInstanceId: 'app_1',
  dataRef: 'ref_1',
  sessionId: 'sess_1',
  resourceUri: 'ui://viz/view',
  sourceServer: 'viz',
  toolName: 'viz_open',
};

function frame(payload: Record<string, unknown>, eventName = MCP_APP_CLOSED_EVENT): TransportFrame {
  return {
    cursor: '1',
    eventName,
    receivedAt: '2026-11-13T00:00:00Z',
    data: {
      protocol_version: '0.3',
      type: eventName,
      occurred_at: '2026-11-13T00:00:00Z',
      scope: { connection_id: 'local', session_id: 'sess_1' },
      payload,
    },
  };
}

afterEach(() => {
  resetMcpAppLiveSet();
});

describe('mcp_app_closed', () => {
  it('marks an App the server closed as ended, so its card offers Reopen', () => {
    noteMcpApp(target, undefined, 'tab');
    dispatchMcpAppClosedFrame(
      frame({ session_id: 'sess_1', app_instance_id: 'app_1', reason: 'server_stopped' }),
    );
    expect(useMcpAppLiveSetStore.getState().apps.app_1).toMatchObject({
      placement: 'ended',
      gone: true,
      closeReason: 'server_stopped',
    });
  });

  it('records replaced close reason and finds the live replacement view in the session', () => {
    noteMcpApp(target, undefined, 'tab');
    noteMcpApp({ ...target, appInstanceId: 'app_2', dataRef: 'ref_2' }, undefined, 'inline');
    dispatchMcpAppClosedFrame(
      frame({ session_id: 'sess_1', app_instance_id: 'app_1', reason: 'replaced' }),
    );
    const state = useMcpAppLiveSetStore.getState();
    expect(state.apps.app_1).toMatchObject({
      placement: 'ended',
      gone: true,
      closeReason: 'replaced',
    });
    expect(findReplacementMcpApp(state, 'sess_1', 'app_1', 'viz')?.appInstanceId).toBe('app_2');
  });

  it('stores closed_view with can_reopen false on run_ended', () => {
    noteMcpApp(target, undefined, 'tab');
    dispatchMcpAppClosedFrame(
      frame({
        session_id: 'sess_1',
        app_instance_id: 'app_1',
        reason: 'run_ended',
        closed_view: {
          app_instance_id: 'app_1',
          service_name: 'paraview',
          tool_name: 'viz_open',
          label: 'Render view',
          site: null,
          data_paths: [],
          run_id: null,
          reason: 'run_ended',
          reason_code: 'run_ended',
          message: 'The run finished; this is its last frame.',
          can_reopen: false,
          closed_at: '2026-11-13T00:01:00Z',
          frames: [],
          last_frame: null,
          frames_cap: 16,
          frames_dropped: 0,
        },
      }),
    );
    expect(useMcpAppLiveSetStore.getState().apps.app_1).toMatchObject({
      placement: 'ended',
      gone: true,
      closeReason: 'run_ended',
      closedView: {
        reason: 'run_ended',
        can_reopen: false,
        message: 'The run finished; this is its last frame.',
      },
    });
  });

  it('ignores other events, unknown Apps and malformed payloads', () => {
    noteMcpApp(target, undefined);
    dispatchMcpAppClosedFrame(frame({ app_instance_id: 'app_1' }, 'mcp_app_tool_call'));
    dispatchMcpAppClosedFrame(frame({ app_instance_id: 'app_other' }));
    dispatchMcpAppClosedFrame(frame({ app_instance_id: 7 }));
    expect(useMcpAppLiveSetStore.getState().apps.app_1?.placement).toBe('inline');
    expect(useMcpAppLiveSetStore.getState().apps.app_other).toBeUndefined();
  });
});
