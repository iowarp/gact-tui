import { z } from 'zod';

/*
 * What the behaviors of plugins do: clio-agent's hooks (`docs/HOOKS.md`). A person knows a hook
 * as a behavior, by its title and its plugin.
 */

/** A behavior as a text it gave names it. */
export const namedBehaviorSchema = z.object({
  /** `<plugin>.<name>`, or the id of an entry of the person's own hooks file. */
  id: z.string(),
  title: z.string().default(''),
  plugin: z.string().default(''),
});
export type NamedBehavior = z.infer<typeof namedBehaviorSchema>;

/**
 * `on`: it acts. `watch`: it runs, and nothing it returns is applied. `off`: it does not run.
 */
export const behaviorModes = ['on', 'watch', 'off'] as const;
export const behaviorModeSchema = z.enum(behaviorModes);
export type BehaviorMode = z.infer<typeof behaviorModeSchema>;

/**
 * The setting `hooks.mode` of a conversation. The quietest mode that covers a behavior is its
 * mode; what is not named is on.
 */
export const behaviorModesSchema = z.object({
  conversation: behaviorModeSchema.default('on'),
  /** By the plugin's id. */
  plugins: z.record(z.string(), behaviorModeSchema).default({}),
  /** By the behavior's id. */
  behaviors: z.record(z.string(), behaviorModeSchema).default({}),
});
export type BehaviorModes = z.infer<typeof behaviorModesSchema>;

/** One behavior a conversation has: a row of `GET /v1/hooks?session_id=`, in running order. */
export const behaviorSchema = z.object({
  id: z.string().min(1),
  plugin: z.string().default(''),
  title: z.string().default(''),
  on: z.array(z.string()).default([]),
  /** What it may do; null: it does not say. */
  may: z.array(z.string()).nullable().default(null),
  /** `managed`: the administrator's, which acts whatever the person sets. */
  source: z.string().default(''),
  trust: z.string().default(''),
  enabled: z.boolean().default(true),
  mode: behaviorModeSchema.catch('on'),
  /** Whether it runs at all. */
  runs: z.boolean().default(true),
});
export type Behavior = z.infer<typeof behaviorSchema>;

export const behaviorsSchema = z.object({ hooks: z.array(behaviorSchema).default([]) });

const valuesSchema = z
  .record(z.string(), z.unknown())
  .nullish()
  .transform((value) => value ?? {});

/** One thing a behavior did: a row of `GET /v1/sessions/{id}/plugin-activity`. */
export const behaviorActSchema = z.object({
  id: z.string().default(''),
  hook_id: z.string(),
  plugin: z.string().default(''),
  title: z.string().default(''),
  /** Where it ran, such as `tool_call`. */
  point: z.string().default(''),
  mode: behaviorModeSchema.catch('on'),
  /** What it did, in the words of the actions (`ask`, `change`, ...). */
  did: z.array(z.string()).default([]),
  /** What it would have done: it was only watched, or its action did not count. */
  would: z.array(z.string()).default([]),
  /** Why it, or an action of it, did not count. */
  failure: z.string().default(''),
  /** The failure in words; else its reason, its question or the text it added. */
  message: z.string().default(''),
  /** The values a change replaced, by field, and those it gave. */
  before: valuesSchema,
  after: valuesSchema,
  /** The behavior whose choice counted instead of its own. */
  replaced_by: z.string().default(''),
  tool_name: z.string().default(''),
  /** The conversation it did it in: a subagent's has its own. */
  session_id: z.string().default(''),
  turn_id: z.string().default(''),
  started_at: z.string().default(''),
  duration_ms: z.number().default(0),
  /** The answer to its question. */
  answer: z
    .object({
      /** `user`, or who answered in their place. */
      by: z.string().default(''),
      action: z.string().default(''),
      choice: z.string().default(''),
    })
    .nullable()
    .default(null),
});
export type BehaviorAct = z.infer<typeof behaviorActSchema>;

export const behaviorActivitySchema = z.object({
  session_id: z.string(),
  /** The newest first. */
  rows: z.array(behaviorActSchema).default([]),
  /** How many there are, `rows` being at most as many as were asked for. */
  total: z.number().int().nonnegative().default(0),
  /** How often each behavior ran, by its id, also when it did nothing. */
  runs: z.record(z.string(), z.number()).default({}),
});
export type BehaviorActivity = z.infer<typeof behaviorActivitySchema>;
