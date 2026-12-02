import { describe, expect, it } from 'vitest';
import { turnSignInProvider } from '@/lib/turn-sign-in-provider';

describe('turnSignInProvider', () => {
  it('names the provider of a typed refused sign-in', () => {
    expect(
      turnSignInProvider({
        error: 'provider_error',
        details: {
          reason: 'provider_auth_required',
          provider_id: 'claude_code',
          provider_label: 'Claude Code',
        },
      }),
    ).toEqual({ id: 'claude_code', label: 'Claude Code' });
  });

  it('offers nothing for any other provider failure', () => {
    expect(
      turnSignInProvider({ error: 'provider_error', details: { provider_id: 'claude_code' } }),
    ).toBeUndefined();
    expect(
      turnSignInProvider({
        error: 'provider_error',
        details: { reason: 'provider_auth_required' },
      }),
    ).toBeUndefined();
    expect(turnSignInProvider(undefined)).toBeUndefined();
  });
});
