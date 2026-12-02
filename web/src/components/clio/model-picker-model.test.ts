import type { LanguageModelPreset } from '@clio/core/v3';
import { describe, expect, it } from 'vitest';
import { providerGroupStatus, providerGroupsFromOptions } from './model-picker-model';

function preset(overrides: Partial<LanguageModelPreset>): LanguageModelPreset {
  return {
    id: 'p',
    provider_id: '',
    label: 'Provider',
    provider: 'openai',
    litellm_prefix: '',
    requires_api_key: false,
    is_authenticated: false,
    supports_live_catalog: false,
    supports_vision: false,
    configuration_fields: [],
    supports_runtime_sizing: false,
    supports_logout: false,
    ...overrides,
  };
}

/** The one group for `providerPreset` when the service has NO catalog entry for it. */
function presetOnlyGroup(providerPreset: LanguageModelPreset) {
  const [group] = providerGroupsFromOptions([], [providerPreset], true);
  return { health: group!.health, label: providerGroupStatus(group!).label };
}

describe('provider health follows the latest check, never the catalog alone', () => {
  it('a signed-in, verified provider with no catalog entry yet is Ready', () => {
    expect(
      presetOnlyGroup(
        preset({
          id: 'claude_code',
          label: 'Claude Code',
          provider: 'claude_code',
          auth_method: 'subscription',
          is_authenticated: true,
          status: 'ready',
        }),
      ),
    ).toEqual({ health: 'healthy', label: 'Ready' });
  });

  it('a provider the service reported unavailable is red, not "needs setup"', () => {
    expect(presetOnlyGroup(preset({ is_authenticated: true, status: 'unavailable' }))).toEqual({
      health: 'unavailable',
      label: 'Unavailable',
    });
  });
});
