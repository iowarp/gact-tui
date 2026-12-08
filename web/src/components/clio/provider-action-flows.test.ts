import { describe, expect, it } from 'vitest';
import { providerActionStageFlow } from './provider-action-flows';

describe('provider action flows', () => {
  it('keeps a sign-in on its own steps once the provider reports signed in', () => {
    expect(providerActionStageFlow('check', 'verifying:GitHub Copilot')).toBe('sign_in');
    expect(providerActionStageFlow('check', 'loading-models')).toBe('sign_in');
    expect(providerActionStageFlow('check', 'checking')).toBe('check');
  });
});
