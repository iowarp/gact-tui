import { describe, expect, it } from 'vitest';
import { connectorNeedSchema, connectorSchema } from './connector-domain.js';

const need = { key: 'path', kind: 'value', label: 'Path', agent_settable: true };
const connector = { id: 'example', name: 'Example driver', state: { status: 'ready' } };

describe('desktop availability', () => {
  it('decodes the kinds a connector works on and why it is unavailable here', () => {
    const parsed = connectorSchema.parse({
      ...connector,
      desktop: ['x11'],
      unavailable: {
        reason: 'no_desktop_session',
        message: 'This computer has no desktop session.',
        desktop: { kind: 'none', reachable: false },
      },
    });
    expect(parsed.desktop).toEqual(['x11']);
    expect(parsed.unavailable?.reason).toBe('no_desktop_session');
    expect(parsed.unavailable?.desktop).toEqual({ kind: 'none', reachable: false });
  });
  it('accepts an unreadable desktop, which the server sends as null', () => {
    const parsed = connectorSchema.parse({
      ...connector,
      unavailable: { reason: 'desktop_unreadable', message: 'CLIO could not read the desktop.', desktop: null },
    });
    expect(parsed.unavailable?.reason).toBe('desktop_unreadable');
    expect(parsed.unavailable?.desktop).toBeUndefined();
  });
  it('accepts a server that sends neither field', () => {
    const parsed = connectorSchema.parse({ ...connector, desktop: null, unavailable: null });
    expect(parsed.desktop).toBeUndefined();
    expect(parsed.unavailable).toBeNull();
  });
});

describe('offered values', () => {
  it('keeps a value the agent suggested on a value need', () => {
    expect(connectorNeedSchema.parse({ ...need, offered: '/opt/driver' }).offered).toBe('/opt/driver');
  });
  it('drops an offered value on a secret or sign-in need', () => {
    expect(connectorNeedSchema.parse({ ...need, kind: 'secret', offered: 'x' }).offered).toBeUndefined();
    expect(connectorNeedSchema.parse({ ...need, kind: 'sign-in', offered: 'x' }).offered).toBeUndefined();
  });
});
