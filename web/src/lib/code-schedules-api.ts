import { z } from 'zod';
import { scheduledTurnSchema, type ClioTransport } from '@clio/core/v3';

const codeScheduledRunSchema = z.object({
  session_id: z.string(),
  title: z.string().default(''),
  state: z.string().default(''),
  outcome: z.string().nullable().default(null),
  exit_code: z.number().int().nullable().default(null),
  started_at: z.string().nullable().default(null),
});

const codeJobSchema = scheduledTurnSchema.extend({
  timezone: z.string().optional(),
  code: z
    .object({
      repo_path: z.string().default(''),
      base_ref: z.string().nullable().default(null),
      approval_mode: z.string().optional(),
      budget_usd: z.number().nullable().default(null),
      budget_tokens: z.number().int().nullable().default(null),
    })
    .passthrough(),
  runs: z.array(codeScheduledRunSchema).default([]),
});

const codeJobsSchema = z
  .object({
    schedules: z.array(codeJobSchema).default([]),
    cron_timezone: z.string().min(1),
  })
  .transform(({ schedules, cron_timezone }) => ({
    cron_timezone,
    schedules: schedules.map((job) => ({ ...job, timezone: job.timezone || cron_timezone })),
  }));

type CodeJobs = z.infer<typeof codeJobsSchema>;
export type CodeJob = CodeJobs['schedules'][number];

export const listCodeSchedules = (transport: ClioTransport, signal?: AbortSignal) =>
  transport.request<CodeJobs>({
    method: 'GET',
    path: '/v1/code/schedules',
    signal,
    decode: (value) => codeJobsSchema.parse(value),
  });
