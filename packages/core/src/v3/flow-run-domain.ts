import { z } from 'zod';
import { forwardCompatibleEnum } from './schema-utils.js';

/**
 * A flow run checkpointed under one task (`GET /v1/sessions/{sid}/tasks/{handle}/flow`).
 *
 * Flows are orchestration programs whose calls are ordinary tasks. The `workflow`
 * flow publishes a view of its steps (each with its own task handle once it
 * starts) and of the proposed steps waiting for approval. A run that cannot
 * proceed ends on a typed outcome (a stall with its reason, step and message)
 * instead of a guess.
 */

const strings = z.array(z.string()).default([]);

export const workflowStepStatusValues = [
  'pending',
  'running',
  'completed',
  'failed',
  'timed_out',
  'cancelled',
] as const;

const optionalTrimmedId = z
  .union([z.string(), z.null()])
  .transform((value) => (typeof value === 'string' && value.trim() ? value.trim() : undefined))
  .optional();

export const flowCallTurnSchema = z
  .object({
    turn: z.number().int().positive(),
    invocation: z.string().default(''),
    handle: z.string().default(''),
    run_id: optionalTrimmedId,
    output_run_id: optionalTrimmedId,
    status: z.string().default(''),
    started_at: z.string().optional(),
    completed_at: z.string().optional(),
    outcome: z.string().optional(),
    input: z.unknown().optional(),
    output: z.unknown().optional(),
    answer: z.string().optional(),
  })
  .passthrough();

export type FlowCallTurn = z.infer<typeof flowCallTurnSchema>;

export const workflowStepSchema = z
  .object({
    id: z.string(),
    target: z.string().default(''),
    input: z.unknown().optional(),
    output: z.unknown().optional(),
    answer: z.string().optional(),
    after: strings,
    description: z.string().nullish(),
    status: forwardCompatibleEnum(workflowStepStatusValues).default('pending'),
    handle: z.string().nullish(),
    child_session_id: z.string().nullish(),
    invocation: z.string().nullish(),
    task_status: z.string().nullish(),
    replaced_by: z.string().nullish(),
    added_by: z.string().nullish(),
    replaces: z.string().nullish(),
    detail: z.string().nullish(),
    turn: z.number().int().positive().optional(),
    turns: z.array(flowCallTurnSchema).optional(),
  })
  .passthrough();

export type WorkflowStep = z.infer<typeof workflowStepSchema>;

export const workflowProposalSchema = z
  .object({
    id: z.string(),
    target: z.string().default(''),
    after: strings,
    by: z.string().default(''),
    reason: z.string().default(''),
  })
  .passthrough();

export type WorkflowProposal = z.infer<typeof workflowProposalSchema>;

/** The live workflow a `workflow` flow publishes; other flows publish no view. */
export const workflowViewSchema = z
  .object({
    kind: z.literal('workflow'),
    steps: z.array(workflowStepSchema).default([]),
    added: z.number().int().nonnegative().default(0),
    rounds: z.number().int().nonnegative().default(0),
    awaiting_approval: z.array(workflowProposalSchema).default([]),
    editors: strings,
    max_added_steps: z.number().int().nonnegative().nullish(),
    max_edit_rounds: z.number().int().nonnegative().nullish(),
    approve_edits: z.boolean().default(false),
  })
  .passthrough();

export type WorkflowView = z.infer<typeof workflowViewSchema>;

export const flowCallSchema = z
  .object({
    invocation: z.string(),
    kind: z.string().default(''),
    target: z.string().default(''),
    label: z.string().optional(),
    title: z.string().optional(),
    handle: z.string().default(''),
    child_session_id: z.string().nullish(),
    status: z.string().default(''),
    outcome: z.string().optional(),
    turn: z.number().int().positive().optional(),
    turns: z.array(flowCallTurnSchema).optional(),
    input: z.unknown().optional(),
    output: z.unknown().optional(),
    answer: z.string().optional(),
    /** Calls started together (one gather) share the first one's invocation; empty alone. */
    together: z.string().default(''),
    /** That gather's own bound on how many of its calls run at once; 0 for none. */
    gather_limit: z.number().int().nonnegative().default(0),
    recovered: z.boolean().optional(),
    returned_after_stop: z.boolean().optional(),
  })
  .passthrough();

export type FlowCall = z.infer<typeof flowCallSchema>;

export const flowStepUsageSchema = z
  .object({
    model: z.string().default(''),
    tokens_input: z.number().int().nonnegative().default(0),
    tokens_output: z.number().int().nonnegative().default(0),
    tokens_cached: z.number().int().nonnegative().default(0),
    total_tokens: z.number().int().nonnegative().default(0),
  })
  .passthrough();

export type FlowStepUsage = z.infer<typeof flowStepUsageSchema>;

export const flowRecordedStepSchema = z
  .object({
    invocation: z.string(),
    name: z.string().default(''),
    started_at: z.string().optional(),
    completed_at: z.string().optional(),
    usage: flowStepUsageSchema.optional(),
  })
  .passthrough();

export type FlowRecordedStep = z.infer<typeof flowRecordedStepSchema>;

/** A typed outcome: why a run ended without a result (for example `flow_stall`). */
export const flowOutcomeSchema = z
  .object({
    reason: z.string().default(''),
    message: z.string().default(''),
    stall: z.string().nullish(),
    step: z.string().nullish(),
    predicate: z.string().nullish(),
    observed: z.unknown().optional(),
    handle: z.string().nullish(),
    /** A run stopped on request (reason `stopped`): who asked, `person`, `agent` or `unknown`. */
    stopped_by: z.string().nullish(),
    /** Why, when the request named it (`conversation_stop`). */
    stop_reason: z.string().nullish(),
    /** What the flow's own code saw when the stop reached it (a cancelled call). */
    ended_by: z.object({ message: z.string().nullish() }).passthrough().nullish(),
  })
  .passthrough();

export type FlowOutcome = z.infer<typeof flowOutcomeSchema>;

export const flowEventSchema = z
  .object({
    event: z.string(),
    step: z.string().nullish(),
    stall: z.string().nullish(),
    by: z.string().nullish(),
    repairing: z.string().nullish(),
  })
  .passthrough();

export type FlowEvent = z.infer<typeof flowEventSchema>;

export const flowRunSchema = z.object({
  run_id: z.string().default(''),
  flow: z.string(),
  status: z.string().default('running'),
  depth: z.number().int().nonnegative().default(0),
  /** The flow's bound on how many of its calls run at once; 0 for none. */
  max_concurrency: z.number().int().nonnegative().default(0),
  root_handle: z.string().default(''),
  entries: z.number().int().nonnegative().default(0),
  view: z
    .unknown()
    .transform((value) => {
      const parsed = workflowViewSchema.safeParse(value);
      return parsed.success ? parsed.data : null;
    })
    .nullable(),
  calls: z.array(flowCallSchema).default([]),
  steps: z.array(flowRecordedStepSchema).optional(),
  /** Canonical task timestamps supplied with the flow; no per-node detail fetch required. */
  timings: z
    .record(
      z.string(),
      z.object({
        created_at: z.string(),
        updated_at: z.string(),
        terminal_at: z.string().nullish(),
      }),
    )
    .optional(),
  /** Raw input supplied when starting the flow run, when recorded by the backend. */
  input: z.unknown().optional(),
  /** Recorded execution stages, including the stopping point and work that did not run. */
  execution: z
    .array(
      z
        .object({
          id: z.string(),
          label: z.string(),
          status: z.string(),
          outcome: z.string().optional(),
          after: strings,
          kind: z.string().default('action'),
          target: z.string().default(''),
          handle: z.string().default(''),
          child_session_id: z.string().nullish(),
          invocation: z.string().default(''),
          detail: z.string().default(''),
          /** The question the flow gave this child (a research direction), when it has one. */
          question: z.string().default(''),
          replaced_by: z.string().nullish(),
          added_by: z.string().nullish(),
          replaces: z.string().nullish(),
          turn: z.number().int().positive().optional(),
          turns: z.array(flowCallTurnSchema).optional(),
          input: z.unknown().optional(),
          output: z.unknown().optional(),
          answer: z.string().optional(),
        })
        .passthrough(),
    )
    .optional(),
  questions: z
    .array(z.object({ handle: z.string(), question: z.string().default('') }))
    .default([]),
  events: z.array(flowEventSchema).default([]),
  outcome: z
    .unknown()
    .transform((value) => {
      if (value === null || value === undefined) return null;
      const parsed = flowOutcomeSchema.safeParse(value);
      return parsed.success ? parsed.data : { reason: 'unknown', message: String(value) };
    })
    .nullable(),
  result: z.unknown().optional(),
  /** Short 1–2 plain-sentence verdict answering the question directly, when recorded. */
  verdict: z.string().nullish(),
  /** The newest restart that continues this run, when it was restarted. */
  restarted_as: z.string().nullish(),
  /** Which models the run used, with token shares, account windows and each call's model. */
  usage: z
    .object({
      models: z
        .array(
          z.object({
            model: z.string(),
            tokens: z.number(),
            share: z.number(),
            cost_usd: z.number(),
          }),
        )
        .default([]),
      windows: z
        .array(
          z.object({
            account: z.string(),
            label: z.string().default(''),
            window: z.string(),
            used_percent: z.number(),
          }),
        )
        .default([]),
      calls: z
        .record(
          z.string(),
          z.object({
            model: z.string().default(''),
            choice: z
              .object({
                asked: z.string().default(''),
                source: z.string().default(''),
                reasons: z.array(z.string()).default([]),
              })
              .passthrough()
              .nullable()
              .default(null),
          }),
        )
        .default({}),
      steps: z.record(z.string(), flowStepUsageSchema).optional(),
    })
    .optional(),
});

export type FlowRun = z.infer<typeof flowRunSchema>;
export type FlowRunUsage = NonNullable<FlowRun['usage']>;

/** A run is live until it completes or ends on a typed outcome. */
export function flowRunActive(run: Pick<FlowRun, 'status'>): boolean {
  return run.status === 'running';
}

/**
 * The questions a flow run asks are owned by its step sessions and attended by
 * the session that started it: read them with its descendants, answered ones
 * included. The live view and the exporter read this same path.
 */
export function flowQuestionsPath(sessionId: string): string {
  return `/v1/sessions/${encodeURIComponent(sessionId)}/interactions?include_children=true&include_recent_resolved=true&resolved_limit=100`;
}
