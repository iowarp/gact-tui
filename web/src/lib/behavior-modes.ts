import {
  behaviorModesSchema,
  type Behavior,
  type BehaviorMode,
  type BehaviorModes,
} from '@clio/core/v3';
import { t } from '@lingui/core/macro';

export const MODE_LABELS: Record<BehaviorMode, string> = {
  on: t({ message: 'On', context: 'mode of a behavior' }),
  watch: t({ message: 'Watch', context: 'mode of a behavior' }),
  off: t({ message: 'Off', context: 'mode of a behavior' }),
};

/** What each mode does, in one sentence; said beside the control, whatever is chosen. */
export const MODE_SENTENCES: Record<BehaviorMode, string> = {
  on: t`On: it acts.`,
  watch: t`Watch: it runs and changes nothing, and you read below what it would have done.`,
  off: t`Off: it does not run.`,
};

/** The setting `hooks.mode` in its object form; anything else reads as everything on. */
export function readModes(value: unknown): BehaviorModes {
  return behaviorModesSchema.catch({ conversation: 'on', plugins: {}, behaviors: {} }).parse(value);
}

const loud = (modes: Record<string, BehaviorMode>) =>
  Object.fromEntries(Object.entries(modes).filter(([, mode]) => mode !== 'on'));

/** The value to store: only what is quieter than on, and `null` when nothing is. */
export function storedModes(modes: BehaviorModes): BehaviorModes | null {
  const plugins = loud(modes.plugins);
  const behaviors = loud(modes.behaviors);
  return modes.conversation === 'on' && !Object.keys({ ...plugins, ...behaviors }).length
    ? null
    : { conversation: modes.conversation, plugins, behaviors };
}

/** `modes` with one of them changed: a plugin's, a behavior's, or without either, everything's. */
export function withMode(
  modes: BehaviorModes,
  of: { plugin?: string; behavior?: string },
  mode: BehaviorMode,
): BehaviorModes {
  if (of.behavior) return { ...modes, behaviors: { ...modes.behaviors, [of.behavior]: mode } };
  if (of.plugin) return { ...modes, plugins: { ...modes.plugins, [of.plugin]: mode } };
  return { ...modes, conversation: mode };
}

/** The behaviors of one plugin, or of the person's own hooks file, in running order. */
export interface BehaviorGroup {
  /** The plugin's id; empty: entries of the person's or the project's hooks file. */
  plugin: string;
  behaviors: Behavior[];
}

export function groupBehaviors(rows: readonly Behavior[]): BehaviorGroup[] {
  const groups = new Map<string, Behavior[]>();
  for (const row of rows) groups.set(row.plugin, [...(groups.get(row.plugin) ?? []), row]);
  return [...groups].map(([plugin, behaviors]) => ({ plugin, behaviors }));
}

/** An administrator's behavior, which acts whatever the person sets. */
export const isAdministrators = ({ source }: Behavior): boolean => source === 'managed';
