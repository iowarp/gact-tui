import type { RuntimeSetting } from '@clio/core/v3';
import { afterEach, describe, expect, it } from 'vitest';
import { i18n } from '@/i18n/instance';
import { SOURCE_LOCALE } from '@/i18n/locales';
import {
  localizeProviderOption,
  localizeRuntimeSetting,
  runtimeGroupLabel,
} from './settings-schema-copy';

function setting(key: string, overrides: Partial<RuntimeSetting> = {}): RuntimeSetting {
  return {
    key,
    title: 'Agent title',
    description: 'Agent description',
    group: 'Subagents',
    value: 1,
    default_value: 1,
    kind: 'integer',
    minimum: 0,
    maximum: null,
    unit: null,
    effect: 'Agent effect',
    source: 'default',
    has_user_value: false,
    editable: true,
    reason: null,
    choices: [],
    ...overrides,
  };
}

function activateTranslatedLocale() {
  i18n.load('el', {});
  i18n.activate('el');
}

afterEach(() => i18n.activate(SOURCE_LOCALE));

describe('agent settings copy', () => {
  it("falls back to the agent's text for an unknown key, group or provider option", () => {
    activateTranslatedLocale();
    const unknown = setting('limits.added_later', {
      reason: 'A reason added later.',
      presets: [{ value: 5, label: 'Five' }],
    });
    expect(localizeRuntimeSetting(unknown)).toEqual(unknown);
    expect(runtimeGroupLabel('Added later')).toBe('Added later');
    const option = localizeProviderOption({ id: 'added_later', label: 'Agent label' });
    expect(option.label).toBe('Agent label');
    expect(option.description).toBeUndefined();
    expect(option.option('fast')).toBe('fast');
  });

  it("shows the agent's own English text in the source language", () => {
    const sent = setting('agent_tasks.max_depth', { title: 'Nesting depth, as reworded' });
    expect(localizeRuntimeSetting(sent).title).toBe('Nesting depth, as reworded');
    expect(localizeProviderOption({ id: 'show_diffusion', label: 'Show diffusion' }).option('on')).toBe(
      'on',
    );
  });
});
