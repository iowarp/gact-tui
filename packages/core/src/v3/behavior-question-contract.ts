import { z } from 'zod';

/**
 * What plugins' behaviors ask the person about one call, on its one card: the `hook` object
 * of a permission request (clio-agent `gact/hook_question.py` and `gact/call_hooks.py`).
 */

const behaviorSchema = {
  /** The id of the behavior; `<id>#2` for a second question of the same one. */
  hook: z.string().min(1),
  /** Empty for one of the person's own configuration. */
  plugin: z.string().default(''),
  title: z.string().default(''),
};

export const behaviorAskSchema = z.object({
  ...behaviorSchema,
  question: z.string(),
  options: z.array(z.string().min(1)).min(1),
  /** The options that mean yes. */
  approves: z.array(z.string().min(1)),
});
export type BehaviorAsk = z.infer<typeof behaviorAskSchema>;

export const behaviorQuestionSchema = z.object({
  questions: z.array(behaviorAskSchema).default([]),
  /** Behaviors changed the call: `original_input` has the arguments before. */
  changed: z.boolean().default(false),
  original_input: z.record(z.string(), z.unknown()).optional(),
  /** A behavior answered in the tool's place: `result` is what the agent would read. */
  answered: z.boolean().default(false),
  result: z.unknown().optional(),
  /** Who did, in order; `did` is `change` or `answer`. */
  changed_by: z.array(z.object({ ...behaviorSchema, did: z.string() })).default([]),
});
export type BehaviorQuestion = z.infer<typeof behaviorQuestionSchema>;

/** The plugin's tool that runs under the name of another. */
export const replacedBySchema = z.object({ plugin: z.string(), tool: z.string() });
