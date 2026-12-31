import {
  sessionModelChoiceSchema,
  type SessionModelChoice,
  type SessionSetting,
  type SessionSettings,
} from '@clio/core/v3';
import { t } from '@lingui/core/macro';

/** The settings this build has controls for, by the service's key. */
export const SETTING_KEYS = {
  permissions: 'tools.permissions',
  callers: 'tools.callers',
  fastModel: 'fleet.fast',
  subagents: 'fleet.subagents',
  sampling: 'sampling',
  turnTimeout: 'limits.turn_timeout_s',
  unattendedTrust: 'trust.unattended',
  behaviors: 'hooks.mode',
} as const;

const KNOWN_KEYS = new Set<string>(Object.values(SETTING_KEYS));

/** In a tool mapping: every tool the mapping does not name. */
export const EVERY_OTHER_TOOL = '*';
/** The subagent model that follows the conversation's own. */
export const MAIN_MODEL = 'main';

/** Settings a newer service has and this build has no control for. */
export function unknownSettings(view: SessionSettings): [string, SessionSetting][] {
  return Object.entries(view.settings).filter(([key]) => !KNOWN_KEYS.has(key));
}

/** Where a value comes from, in words. */
export function settingSourceText(setting: SessionSetting | undefined): string {
  if (setting?.source === 'session') return t`This conversation`;
  if (setting?.source === 'managed') {
    const reason = setting.reason?.trim();
    return reason ? t`Locked by your organization: ${reason}` : t`Locked by your organization`;
  }
  return t`Service setting`;
}

export type ToolMapping<Value extends string> = Record<string, Value | null>;

/** The tool entries of a mapping setting; anything else reads as none. */
export function toolMapping<Value extends string>(value: unknown): ToolMapping<Value> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as ToolMapping<Value>)
    : {};
}

/**
 * What decides a tool: `own` (its own entry in the conversation), `service` (its entry in
 * the service's settings), `every` (the conversation's entry for every other tool), or
 * `none`: its plugin and the approval mode.
 */
export type ToolValueSource = 'own' | 'service' | 'every' | 'none';

export function toolValue<Value extends string>(
  name: string,
  effective: ToolMapping<Value>,
  own: ToolMapping<Value>,
): { value?: Value; from: ToolValueSource } {
  const value = effective[name] ?? undefined;
  if (own[name])
    return { value: value ?? own[name], from: value && value !== own[name] ? 'service' : 'own' };
  if (value) return { value, from: 'service' };
  if (name in own) return { from: 'none' };
  const every = own[EVERY_OTHER_TOOL];
  return every ? { value: every, from: 'every' } : { from: 'none' };
}

/** The conversation's mapping with one tool changed; `undefined` takes its entry out. */
export function withTool<Value extends string>(
  own: ToolMapping<Value>,
  name: string,
  value: Value | null | undefined,
): ToolMapping<Value> | null {
  const next = Object.fromEntries(Object.entries(own).filter(([key]) => key !== name));
  if (value !== undefined) next[name] = value;
  return Object.keys(next).length ? next : null;
}

export function modelChoice(value: unknown): SessionModelChoice | undefined {
  return sessionModelChoiceSchema.safeParse(value).data;
}

/** A setting's value as text, for one this build has no control for. */
export function settingValueText(value: unknown): string {
  if (value === null || value === undefined || value === '') return t`Not set`;
  if (typeof value === 'boolean') return value ? t`On` : t`Off`;
  if (Array.isArray(value)) return value.length ? value.map(settingValueText).join('\n') : t`None`;
  if (typeof value === 'object') {
    const rows = Object.entries(value);
    return rows.length
      ? rows.map(([name, entry]) => `${name}: ${settingValueText(entry)}`).join('\n')
      : t`None`;
  }
  return String(value);
}
