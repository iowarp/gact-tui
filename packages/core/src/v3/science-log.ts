import { z } from 'zod';
import { forwardCompatibleEnum } from './schema-utils.js';
import type { ClioTransport } from './transport.js';

/**
 * A study's science log (`GET /v1/sessions/{sid}/science-log`).
 *
 * The log is append-only: typed, linked entries written by the sessions of one
 * task tree (its branches). A session in no study answers `in_study: false`.
 * Every entry names the tool call that wrote it (`invocation`), so a reader can
 * return to the transcript turn behind it. Fields are kept as sent: the log
 * validates schema and references, and this client only reads them.
 */

export const scienceEntryTypeValues = [
  'question',
  'hypothesis',
  'experiment',
  'observation',
  'evidence',
  'reframe',
  'conclusion',
  'conflict',
  'view',
  'check',
] as const;

export type ScienceEntryType = (typeof scienceEntryTypeValues)[number] | 'unknown';

export const scienceBranchRelationValues = ['root', 'fork', 'branch', 'step', 'delegated'] as const;

const text = z
  .string()
  .nullish()
  .transform((value) => value ?? '');

export const scienceLinkSchema = z
  .object({ relation: text, to: z.string(), by: z.string().nullish() })
  .passthrough();

export type ScienceLink = z.infer<typeof scienceLinkSchema>;

export const scienceEntrySchema = z
  .object({
    id: z.string(),
    study: text,
    branch: text,
    session: text,
    type: forwardCompatibleEnum(scienceEntryTypeValues),
    fields: z.record(z.unknown()).catch({}).default({}),
    links: z.array(scienceLinkSchema).catch([]).default([]),
    status: text,
    status_reason: z.string().nullish(),
    /** Who answered when the status change needed the person (a waive, a changed criterion). */
    status_by: z.record(z.unknown()).nullish(),
    status_at: z.string().nullish(),
    /** What the log derives: a check's outcomes and facts, a conclusion's checks and targets. */
    derived: z.record(z.unknown()).nullish(),
    created_at: text,
    invocation: text,
  })
  .passthrough();

export type ScienceEntry = z.infer<typeof scienceEntrySchema>;

export const scienceBranchSchema = z
  .object({
    session_id: z.string(),
    title: text,
    agent: text,
    relation: forwardCompatibleEnum(scienceBranchRelationValues),
    parent_session_id: text,
    fork_of_session_id: text,
    workflow_step: text,
    node_folder: text,
    handle: text,
    task_status: text,
    note: text,
  })
  .passthrough();

export type ScienceBranch = z.infer<typeof scienceBranchSchema>;

/**
 * A dashboard attached to the study with a `view` entry (Addendum B): the owner
 * session's surface as it stands now, or `null` with a reason when the owner has
 * since deleted it.
 */
export const scienceViewSchema = z
  .object({
    entry: z.string(),
    session_id: z.string(),
    surface_id: text,
    title: text,
    purpose: text,
    serves: z.array(z.string()).catch([]).default([]),
    created_at: text,
    surface: z
      .record(z.unknown())
      .nullish()
      .transform((value) => value ?? null),
    reason: z.string().nullish(),
    /** `dashboard`: a published dashboard; `surface`: attached as a chat view before. */
    kind: z.enum(['dashboard', 'surface']).catch('surface').default('surface'),
    dashboard_id: z.string().nullish(),
    artifact_id: z.string().nullish(),
    read_only: z.boolean().catch(false).default(false),
  })
  .passthrough();

export type ScienceView = z.infer<typeof scienceViewSchema>;

/** A write the log refused on structure, or a person's decision on a check. */
export const scienceStopSchema = z
  .object({
    id: z.string(),
    kind: z.enum(['stop', 'decision']).catch('stop').default('stop'),
    attempted: text,
    reason: text,
    message: text,
    checks: z.array(z.string()).catch([]).default([]),
    approved: z.boolean().nullish(),
    answered_by: z.record(z.unknown()).nullish(),
    question: text,
    branch: text,
    at: text,
  })
  .passthrough();

export type ScienceStop = z.infer<typeof scienceStopSchema>;

/** What a question of this study starts from in another study of the workspace. */
export const scienceBuildsOnSchema = z
  .object({
    from: z.string(),
    entry: z.string(),
    type: text,
    study: text,
    session_id: text,
    question: text,
    summary: text,
  })
  .passthrough();

export type ScienceBuildsOn = z.infer<typeof scienceBuildsOnSchema>;

/** A question from one of the study's conversations that waits on the person. */
export const scienceWaitingQuestionSchema = z
  .object({
    handle: z.string(),
    session_id: z.string(),
    prompt: text,
    source: text,
    options: z
      .array(z.object({ label: text, value: text }).passthrough())
      .catch([])
      .default([]),
    decision: text,
    check: text,
    asked_at: text,
  })
  .passthrough();

export type ScienceWaitingQuestion = z.infer<typeof scienceWaitingQuestionSchema>;

/** Status of a study's compiled Markdown report (`studies/<study>/report.md`). */
export const studyReportStatusSchema = z
  .object({
    path: z.string(),
    exists: z.boolean(),
    writing: z
      .boolean()
      .nullish()
      .transform((value) => value ?? false),
    version: z.number().int().nullish(),
    artifact_id: z.string().nullish(),
    entries_at_write: z.number().int().nullish(),
    last_entry_id: z.string().nullish(),
    current_entries: z.number().int().nullish(),
    started_at: z.string().nullish(),
    phase: z.string().nullish(),
    error: z.string().nullish(),
    newer_entries: z
      .number()
      .int()
      .nullish()
      .transform((value) => value ?? 0),
    out_of_date: z
      .boolean()
      .nullish()
      .transform((value) => value ?? false),
    updated_at: z.string().nullish(),
  })
  .passthrough();

export const StudyReportStatusSchema = studyReportStatusSchema;
export type StudyReportStatus = z.infer<typeof studyReportStatusSchema>;

export const scienceLogSchema = z.union([
  z
    .object({
      session_id: z.string(),
      in_study: z.literal(true),
      study: text,
      root_session_id: text,
      branches: z.array(scienceBranchSchema).default([]),
      entries: z.array(scienceEntrySchema).default([]),
      views: z.array(scienceViewSchema).catch([]).default([]),
      stops: z.array(scienceStopSchema).catch([]).default([]),
      builds_on: z.array(scienceBuildsOnSchema).catch([]).default([]),
      questions: z.array(scienceWaitingQuestionSchema).catch([]).default([]),
      report: studyReportStatusSchema.nullish(),
    })
    .passthrough(),
  z.object({ session_id: z.string(), in_study: z.literal(false) }).passthrough(),
]);

export type ScienceLog = z.infer<typeof scienceLogSchema>;
export type ScienceStudy = Extract<ScienceLog, { in_study: true }>;

/** Read the study a session belongs to, or `in_study: false`. */
export function readScienceLog(
  transport: ClioTransport,
  sessionId: string,
  signal?: AbortSignal,
): Promise<ScienceLog> {
  return transport.request({
    method: 'GET',
    path: `/v1/sessions/${encodeURIComponent(sessionId)}/science-log`,
    decode: (value) => scienceLogSchema.parse(value),
    signal,
  });
}

/** Compile and version the study's Markdown report (`studies/<study>/report.md`). */
export function writeStudyReport(
  transport: ClioTransport,
  sessionId: string,
  signal?: AbortSignal,
): Promise<StudyReportStatus> {
  return transport.request({
    method: 'POST',
    path: `/v1/sessions/${encodeURIComponent(sessionId)}/science-log/report`,
    decode: (value) => studyReportStatusSchema.parse(value),
    signal,
  });
}

/** A live `science.entry` event's payload as an entry, or `undefined` when it is not one. */
export function decodeScienceEntry(value: unknown): ScienceEntry | undefined {
  const result = scienceEntrySchema.safeParse(value);
  return result.success ? result.data : undefined;
}
