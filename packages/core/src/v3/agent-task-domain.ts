import { z } from 'zod';
import type { ModelChoice } from './domain.js';
import { modelChoiceSchema } from './schemas.js';

/** The Code session a coding child runs in: its engine, repository and branch. */
export interface CodeChild {
  engine_id: string;
  repo_root: string;
  worktree_path: string;
  branch: string;
}

export const codeChildSchema = z
  .object({
    engine_id: z.string().default(''),
    repo_root: z.string().default(''),
    worktree_path: z.string().default(''),
    branch: z.string().default(''),
  })
  .nullish()
  .transform((value): CodeChild | undefined => value ?? undefined);

/**
 * Shipped compatibility view of a Core task snapshot: a finite session/child
 * assignment, including a standing watcher (SPOTTER).
 *
 * Served by `GET /v1/sessions/{sid}/agent-tasks`. Unlike the live
 * `subagent.upserted` event, this read includes retained snapshots created
 * before the client connected or without a transcript message.
 */
export interface AgentTaskRecord {
  task_id: string;
  parent_session_id: string;
  child_session_id: string;
  parent_turn_id: string;
  expert_id: string;
  run_index: number;
  run_label: string;
  wake_trigger?: string;
  /** Effective status supplied by the conversation owner. */
  status: string;
  /** Finer live state while running (e.g. `waiting` for a standing watcher between checks). */
  live_state: string;
  error_reason: string;
  created_at: string;
  updated_at: string;
  answer_excerpt: string;
  model_choice?: ModelChoice;
  code?: CodeChild;
}

export const agentTaskRecordSchema = z
  .object({
    task_id: z.string(),
    parent_session_id: z.string().default(''),
    child_session_id: z.string().default(''),
    parent_turn_id: z.string().nullish(),
    agent_ref: z.record(z.unknown()).nullish(),
    run_index: z.number().int().nonnegative().nullish(),
    run_label: z.string().nullish(),
    wake_trigger: z.string().nullish(),
    status: z.string().nullish(),
    live_state: z.string().nullish(),
    error_reason: z.string().nullish(),
    created_at: z.string().nullish(),
    updated_at: z.string().nullish(),
    result: z.record(z.unknown()).nullish(),
    model_choice: modelChoiceSchema.nullish(),
    code: codeChildSchema,
  })
  .passthrough()
  .transform(
    (task): AgentTaskRecord => ({
      task_id: task.task_id,
      parent_session_id: task.parent_session_id,
      child_session_id: task.child_session_id,
      parent_turn_id: task.parent_turn_id ?? '',
      expert_id: typeof task.agent_ref?.expert_id === 'string' ? task.agent_ref.expert_id : '',
      run_index: task.run_index ?? 0,
      run_label: task.run_label ?? '',
      ...(task.wake_trigger ? { wake_trigger: task.wake_trigger } : {}),
      status: task.status ?? '',
      live_state: task.live_state ?? '',
      error_reason: task.error_reason ?? '',
      created_at: task.created_at ?? '',
      updated_at: task.updated_at ?? '',
      answer_excerpt:
        typeof task.result?.answer_excerpt === 'string' ? task.result.answer_excerpt : '',
      ...(task.model_choice ? { model_choice: task.model_choice } : {}),
      ...(task.code ? { code: task.code } : {}),
    }),
  );
