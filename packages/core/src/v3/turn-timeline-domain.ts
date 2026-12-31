import { z } from 'zod';

/*
 * Where the time of each turn went: clio-agent's `gact/turn_timeline.py`, served as
 * `GET /v1/sessions/{id}/timeline`.
 */

const seconds = z.number().nonnegative().default(0);

export const turnTimelineCallSchema = z.object({
  call_id: z.string().default(''),
  tool: z.string().default(''),
  /** The first short text of its input, such as a path. */
  label: z.string().default(''),
  /** Seconds after the turn began. */
  at_s: seconds,
  run_s: seconds,
  /** How long it waited for a person. */
  waited_s: seconds,
  argument_chars: z.number().default(0),
  /** The record holds only a part of the input, so it was at least this long. */
  argument_chars_at_least: z.boolean().default(false),
  result_chars: z.number().default(0),
  state: z.string().default(''),
  /** The call whose script made this one. */
  parent_call_id: z.string().optional(),
});
export type TurnTimelineCall = z.infer<typeof turnTimelineCallSchema>;

/** An argument that mostly repeats an earlier one. */
export const turnTimelineRepeatSchema = z.object({
  at_s: seconds,
  tool: z.string().default(''),
  label: z.string().default(''),
  call_id: z.string().default(''),
  chars: z.number().default(0),
  repeats_tool: z.string().default(''),
  repeats_at_s: seconds,
  /** The part of it that was written before, from 0 to 1. */
  share: z.number().default(0),
  /** How long the model wrote on the step it is in. */
  step_model_s: seconds,
});

/** A tool called again at once with nearly the same input. */
export const turnTimelineAgainSchema = z.object({
  at_s: seconds,
  after_s: seconds,
  tool: z.string().default(''),
  label: z.string().default(''),
  call_id: z.string().default(''),
  alike: z.number().default(0),
});

export const turnTimelineTurnSchema = z.object({
  message_id: z.string().default(''),
  turn_id: z.string().default(''),
  started_at: z.string().default(''),
  state: z.string().default(''),
  summary: z.object({
    elapsed_s: seconds,
    model_s: seconds,
    tools_s: seconds,
    person_s: seconds,
    agents_s: seconds,
    other_s: seconds,
    /** `recorded`, or `between_steps`: the gap in front of each step. */
    model_time: z.string().default('recorded'),
    steps: z.number().default(0),
    tool_calls: z.number().default(0),
    argument_chars: z.number().default(0),
    output_tokens: z.number().nullable().default(null),
    repeated_arguments: z.array(turnTimelineRepeatSchema).default([]),
    called_again: z.array(turnTimelineAgainSchema).default([]),
  }),
  steps: z
    .array(
      z.object({
        at_s: seconds,
        model_s: seconds,
        first_token_s: z.number().nullable().default(null),
        output_chars: z.number().default(0),
        output_tokens: z.number().nullable().default(null),
        calls: z.array(turnTimelineCallSchema).default([]),
      }),
    )
    .default([]),
});
export type TurnTimelineTurn = z.infer<typeof turnTimelineTurnSchema>;

export const sessionTimelineSchema = z.object({
  session_id: z.string(),
  turns: z.array(turnTimelineTurnSchema).default([]),
});
export type SessionTimeline = z.infer<typeof sessionTimelineSchema>;
