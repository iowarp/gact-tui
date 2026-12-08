import type { TransportFrame } from '@clio/core/v3';
import { describe, expect, it } from 'vitest';
import {
  CLOSE_REJOINS,
  dispatchMcpAppServiceClosedFrame,
  initialRejoinState,
  REJOIN_ATTEMPTS,
  rejoinStatus,
  rejoinStep,
  useMcpAppServiceClosedStore,
  type RejoinEvent,
  type RejoinState,
} from './mcp-app-link';

const T0 = '2026-12-08T09:00:00Z';
const T1 = '2026-12-08T09:12:37Z';

function links(state: string, since: string): RejoinEvent {
  return { kind: 'links', links: [{ operation: 'op_1', state, since }] };
}

function run(events: RejoinEvent[], from: RejoinState = initialRejoinState) {
  let state = from;
  const steps = events.map((event) => {
    const step = rejoinStep(state, event, 0);
    state = step.state;
    return step;
  });
  return { state, steps };
}

describe('rejoinStep', () => {
  it('marks the view stale while its link reconnects and joins again in place when it is back', () => {
    const { state, steps } = run([links('up', T0), links('reconnecting', T1), links('up', T1)]);
    expect(steps[0]!.remount).toBeUndefined();
    expect(rejoinStatus(steps[1]!.state)).toBe('reconnecting');
    expect(steps[2]!.remount).toBe(true);
    expect(rejoinStatus(state)).toBe('reconnecting');
  });

  it('joins again when the link came back up between two looks, with a newer since', () => {
    const { steps } = run([links('up', T0), links('up', T0), links('up', T1)]);
    expect(steps.map((step) => step.remount ?? false)).toEqual([false, false, true]);
  });

  it('shows a down link as down', () => {
    const { state } = run([links('up', T0), links('down', T1)]);
    expect(rejoinStatus(state)).toBe('down');
  });

  it('retries with growing waits while the service does not answer, then settles', () => {
    const { state, steps } = run([
      { kind: 'closed', code: 1006 },
      { kind: 'service', reason: 'service_unreachable' },
      { kind: 'service', reason: 'service_unreachable' },
      { kind: 'service', reason: null },
    ]);
    expect(steps[0]!.remount).toBe(true);
    expect(steps[1]!.retryInMs).toBe(1000);
    expect(steps[2]!.retryInMs).toBe(2000);
    expect(rejoinStatus(state)).toBeNull();
  });

  it('gives up after the last attempt', () => {
    const unreachable: RejoinEvent = { kind: 'service', reason: 'service_unreachable' };
    const { state } = run([
      { kind: 'closed', code: 1006 },
      ...Array.from({ length: REJOIN_ATTEMPTS + 1 }, () => unreachable),
    ]);
    expect(rejoinStatus(state)).toBe('gave_up');
  });

  it('waits for a stale link before joining a closed view again', () => {
    const { state, steps } = run([
      links('up', T0),
      links('reconnecting', T1),
      { kind: 'closed', code: 1006 },
    ]);
    expect(steps[2]!.remount).toBeUndefined();
    expect(state.waiting).toBe(true);
  });

  it('keeps mounting while the link is down, since a mount is the try that brings it back', () => {
    const { state, steps } = run([
      links('up', T0),
      links('down', T1),
      links('down', T1),
      { kind: 'service', reason: null },
      { kind: 'closed', code: 1011 },
      { kind: 'service', reason: 'service_unreachable' },
      { kind: 'service', reason: null },
      links('up', '2026-12-08T09:13:00Z'),
    ]);
    expect(steps.map((step) => step.retryInMs)).toEqual([
      undefined,
      1000,
      undefined,
      undefined,
      2000,
      4000,
      undefined,
      undefined,
    ]);
    // The view's own mount brought the link back: no second mount.
    expect(steps[7]!.remount).toBeUndefined();
    expect(rejoinStatus(state)).toBeNull();
    expect(state.attempt).toBe(0);
  });

  it('ignores a normal close and stops after repeated closes', () => {
    const normal = rejoinStep(initialRejoinState, { kind: 'closed', code: 1000 }, 0);
    expect(normal.remount).toBeUndefined();
    const closes = Array.from(
      { length: CLOSE_REJOINS + 1 },
      (): RejoinEvent => ({ kind: 'closed', code: 1001 }),
    );
    const { state } = run(closes);
    expect(rejoinStatus(state)).toBe('gave_up');
  });
});

describe('dispatchMcpAppServiceClosedFrame', () => {
  it('counts each close of a view', () => {
    const frame = (payload: Record<string, unknown>): TransportFrame => ({
      cursor: '1',
      eventName: 'mcp_app_service_closed',
      receivedAt: T0,
      data: {
        protocol_version: '0.3',
        type: 'mcp_app_service_closed',
        occurred_at: T0,
        scope: { connection_id: 'local', session_id: 's1' },
        payload,
      },
    });
    const closed = { session_id: 's1', app_instance_id: 'app1', code: 1006, reason: '' };
    dispatchMcpAppServiceClosedFrame(frame(closed));
    dispatchMcpAppServiceClosedFrame(frame(closed));
    dispatchMcpAppServiceClosedFrame(frame({ session_id: 's1' }));
    expect(useMcpAppServiceClosedStore.getState().closes.app1).toEqual({
      count: 2,
      code: 1006,
      reason: '',
    });
  });
});
