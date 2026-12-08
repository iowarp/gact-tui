import { describe, expect, it } from 'vitest';
import type { SshHost } from '@/lib/ssh-hosts';
import {
  applyRouteOrder,
  emptyRouteRows,
  parseJumpDestination,
  reconcileJumpSteps,
  resolveRouteHop,
  routeFromSlots,
  routeIncompleteMessage,
  routeSlots,
  routeSteps,
  uniqueProfileName,
} from './ssh-route-utils';

const destination: SshHost = {
  id: 'profile:utah',
  label: 'Utah cluster',
  profile: 'utah',
  host: 'notchpeak1.chpc.utah.edu',
  port: 22,
  jumpHosts: [],
};
const gateway: SshHost = {
  id: 'profile:gateway',
  label: 'Campus gateway',
  profile: 'gateway',
  host: 'gateway.example.edu',
  port: 22,
  jumpHosts: [],
};
const bastion: SshHost = {
  ...gateway,
  id: 'profile:bastion',
  label: 'Bastion',
  profile: 'bastion',
};

describe('route utilities', () => {
  it('flattens a destination and its jump hosts into one ordered hop list', () => {
    expect(routeSteps(undefined)).toEqual([]);
    expect(routeSteps({ ...destination, jumpHosts: ['gateway', 'bastion'] })).toEqual([
      'gateway',
      'bastion',
      'utah',
    ]);
  });

  it('resolves a hop reference to the saved computer it names, or a parsed draft', () => {
    expect(resolveRouteHop('gateway', [destination, gateway])).toBe(gateway);
    expect(resolveRouteHop('alice@gw.alcf.anl.gov', [destination, gateway])).toEqual({
      id: 'draft:alice@gw.alcf.anl.gov',
      label: 'alice@gw.alcf.anl.gov',
      host: 'gw.alcf.anl.gov',
      user: 'alice',
      port: 22,
      jumpHosts: [],
    });
  });

  it('recomputes the destination as whichever hop lands last', () => {
    const resolve = (ref: string) => resolveRouteHop(ref, [destination, gateway, bastion]);
    expect(applyRouteOrder([], resolve)).toBeUndefined();
    expect(applyRouteOrder(['utah'], resolve)).toEqual({ ...destination, jumpHosts: [] });
    // Reordering so "gateway" lands last promotes it to the destination.
    expect(applyRouteOrder(['utah', 'gateway'], resolve)).toEqual({
      ...gateway,
      jumpHosts: ['utah'],
    });
  });

  it('describes no route while any row is empty, and names the first empty row', () => {
    const resolve = (ref: string) => resolveRouteHop(ref, [destination, gateway]);
    expect(routeSlots(undefined)).toEqual(['']);
    expect(routeFromSlots(['gateway', ''], resolve)).toBeUndefined();
    expect(routeFromSlots(['gateway', 'utah'], resolve)).toEqual({
      ...destination,
      jumpHosts: ['gateway'],
    });
    expect(emptyRouteRows(['', 'gateway', ''])).toEqual([0, 2]);
    expect(routeIncompleteMessage({ emptyRows: [1] })).toBe(
      'Choose a computer for hop 2, or remove it.',
    );
    expect(routeIncompleteMessage({ emptyRows: [] })).toBeUndefined();
  });
});

describe('jump step identity', () => {
  it('keeps each step identity across a reorder, including repeated destinations', () => {
    const before = reconcileJumpSteps([], ['gateway', 'bastion', 'gateway']);
    const after = reconcileJumpSteps(before, ['bastion', 'gateway', 'gateway']);

    expect(after.map((step) => step.key)).toEqual([before[1].key, before[0].key, before[2].key]);
    expect(new Set(after.map((step) => step.key)).size).toBe(3);
  });

  it('parses a free-form OpenSSH jump destination for the host dialog', () => {
    expect(parseJumpDestination('alice@gateway.example.edu:2222')).toEqual({
      host: 'gateway.example.edu',
      user: 'alice',
      port: 2222,
    });
    expect(parseJumpDestination('bastion')).toEqual({ host: 'bastion', user: undefined, port: 22 });
    expect(parseJumpDestination('alice@[2001:db8::1]:2200')).toEqual({
      host: '2001:db8::1',
      user: 'alice',
      port: 2200,
    });
    expect(parseJumpDestination('2001:db8::1')).toEqual({
      host: '2001:db8::1',
      user: undefined,
      port: 22,
    });
  });

  it('names a new computer without colliding with an existing alias', () => {
    expect(uniqueProfileName('Gateway', 'gw.edu', ['gateway', 'Gateway-2'])).toBe('gateway-3');
    expect(uniqueProfileName('', 'gw.edu', [])).toBe('gw.edu');
  });
});
