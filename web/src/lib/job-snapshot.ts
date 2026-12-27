import { z } from 'zod';

/**
 * A scheduler job as relay describes it: one full snapshot per change, keyed by
 * relay's operation id. The card reads only these typed facts and never parses
 * the batch script; when no snapshot is present, callers keep their text.
 */
export const JOB_META_KEY = 'io.iowarp.clio-relay/job';

/**
 * The resource holding one job's newest card on the server that runs it: the
 * card's own `resource`, or relay's address for a card that predates it. Relay
 * announces it updated on each change, also after the task that started the job
 * has ended, so a card read here follows the job to its end.
 */
export function jobResourceUri(job: { operation_id: string; resource?: string | null }): string;
export function jobResourceUri(job: {
  operation_id?: string | null;
  resource?: string | null;
}): string | null;
export function jobResourceUri(job: {
  operation_id?: string | null;
  resource?: string | null;
}): string | null {
  if (job.resource) return job.resource;
  return job.operation_id ? `relay://jobs/${encodeURIComponent(job.operation_id)}` : null;
}

/**
 * What tells one job's snapshots apart from another's: its operation, else the command a
 * planned card is bound to, else the planned card itself.
 */
export function jobKey(
  job: Pick<JobSnapshot, 'operation_id' | 'argv_sha256' | 'revision'>,
): string {
  if (job.operation_id) return job.operation_id;
  return job.argv_sha256 ? `plan:${job.argv_sha256}` : `plan:${job.revision}`;
}

/** The card a job resource read carries: its first JSON text. */
export function jobFromResource(value: { contents: Array<{ text?: string }> }): JobSnapshot | null {
  for (const content of value.contents) {
    if (typeof content.text !== 'string') continue;
    try {
      const job = readJob(JSON.parse(content.text));
      if (job) return job;
    } catch {
      // Not JSON; a later content may be.
    }
  }
  return null;
}

const optionalText = z.string().nullish().catch(null);
const optionalCount = z.number().int().nonnegative().nullish().catch(null);
const optionalPositiveInt = z.number().int().positive().nullish().catch(null);
const optionalNonNegativeNumber = z.number().nonnegative().nullish().catch(null);

const jobChargeStepSchema = z.object({
  package: optionalText,
  host_slice: optionalText,
  nodes: optionalPositiveInt,
  ranks: optionalPositiveInt,
  ranks_per_node: optionalPositiveInt,
});

const jobChargeSchema = z.object({
  nodes: optionalCount,
  exclusive: z.boolean().nullish().catch(null),
  ranks: optionalPositiveInt,
  ranks_per_node: optionalPositiveInt,
  /**
   * Relay `Charge.threads_per_rank` (`JobResources.cpu_cores_per_process` via
   * `Charge.with_layout()`): requested physical CPU cores per process, not
   * measured application threads.
   */
  threads_per_rank: optionalPositiveInt,
  cores_claimed: optionalPositiveInt,
  cores_per_node: optionalPositiveInt,
  threads_per_node: optionalPositiveInt,
  steps: z.array(jobChargeStepSchema).nullish().catch(null),
  walltime_s: optionalNonNegativeNumber,
  amount: optionalNonNegativeNumber,
  unit: optionalText,
  node_hours: optionalNonNegativeNumber,
  billing: optionalText,
  billing_source: optionalText,
  summary: optionalText,
});

/** Which clock a timestamp was read from (`scheduler`, `compute_node`, or `here`). */
const jobClockSchema = z.object({
  clock: z.string(),
  label: z.string(),
  host: optionalText,
});

/** One captured output stream on an ended job: head and tail windows, plus its full remote path. */
const jobEndOutputStreamSchema = z.object({
  path: z.string(),
  size: optionalCount,
  head: optionalText,
  head_to: optionalCount,
  from: optionalCount,
  text: optionalText,
});

const jobEndOutputSchema = z
  .record(z.string(), z.unknown())
  .nullish()
  .catch(null)
  .transform((record) => {
    if (!record) return null;
    const out: Record<string, z.infer<typeof jobEndOutputStreamSchema>> = {};
    for (const [key, value] of Object.entries(record)) {
      const parsed = jobEndOutputStreamSchema.safeParse(value);
      if (parsed.success) out[key] = parsed.data;
    }
    return Object.keys(out).length ? out : null;
  });

const jobEndSchema = z.object({
  how: optionalText,
  headline: optionalText,
  sentence: optionalText,
  output: jobEndOutputSchema,
});

const jobHealthSchema = z.object({
  state: optionalText,
  reason: optionalText,
  message: optionalText,
  since: optionalText,
  seen_at: optionalText,
  clock: jobClockSchema.nullish().catch(null),
});

const jobClocksSchema = z
  .record(z.string(), z.unknown())
  .nullish()
  .catch(null)
  .transform((record) => {
    if (!record) return null;
    const out: Record<string, z.infer<typeof jobClockSchema>> = {};
    for (const [key, value] of Object.entries(record)) {
      const parsed = jobClockSchema.safeParse(value);
      if (parsed.success) out[key] = parsed.data;
    }
    return Object.keys(out).length ? out : null;
  });

const componentSchema = z.object({
  id: z.string(),
  label: z.string().nullish().catch(null),
  package: optionalText,
  role: optionalText,
  nodes: optionalCount,
  ranks: optionalCount,
  host_slice: optionalText,
  state: optionalText,
  nodes_allocated: optionalCount,
  nodes_running: optionalCount,
  hosts: z.array(z.string()).nullish().catch(null),
});

const couplingSchema = z.object({
  from: z.string(),
  to: z.string(),
  kind: optionalText,
  label: optionalText,
});

/** A note JARVIS attaches to its plan, such as a fact it guessed. It never holds the job. */
const advisorySchema = z.object({
  issue_id: optionalText,
  kind: optionalText,
  subject: optionalText,
  fact: optionalText,
  reason_codes: z.array(z.string()).catch([]),
  message: z.string().min(1),
  consequence_if_wrong: z.array(z.string()).catch([]),
  remedy: optionalText,
});

const advisoriesSchema = z
  .array(z.unknown())
  .catch([])
  .transform((items) =>
    items.flatMap((item) => {
      const parsed = advisorySchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    }),
  );

export const jobSnapshotSchema = z.object({
  version: z.number().nullish().catch(null),
  /**
   * Relay's operation for the job. A guarded command's planned card (`kind` `exec_plan`)
   * comes before any operation exists, so it has none; `argv_sha256` binds it instead.
   */
  operation_id: z.string().min(1).nullish().catch(null),
  parent_operation_id: optionalText,
  argv_sha256: optionalText,
  job_id: z.union([z.string(), z.number()]).nullish().catch(null),
  revision: z.number().catch(0),
  updated_at: optionalText,
  /** The job's name, when its producer gives one ("LAMMPS install"). */
  label: optionalText,
  /** What the job does: `run`, `serve`, `check`, or `install`. */
  kind: optionalText,
  /** `jarvis` when JARVIS planned the job; `relay` when relay filled it from the spec. */
  source: optionalText,
  site: z.object({ id: z.string(), label: optionalText }).nullish().catch(null),
  scheduler: optionalText,
  phase: z.string(),
  state: optionalText,
  outcome: optionalText,
  exit_code: z.number().int().nullish().catch(null),
  native_state: optionalText,
  jarvis_state: optionalText,
  partition: optionalText,
  account: optionalText,
  qos: optionalText,
  time_limit_s: z.number().nonnegative().nullish().catch(null),
  nodes: optionalPositiveInt,
  cores: optionalPositiveInt,
  exclusive: z.boolean().nullish().catch(null),
  charge: jobChargeSchema.nullish().catch(null),
  submitted_at: optionalText,
  started_at: optionalText,
  ended_at: optionalText,
  bound_ended_at: optionalText,
  duration_s: optionalNonNegativeNumber,
  /** Clock provenance for `submitted_at`, `started_at`, `ended_at`, and `bound_ended_at`. */
  clocks: jobClocksSchema,
  /** Remote log path recorded for this job. */
  log: optionalText,
  /** Whether this job is the operation's current job. */
  current: z.boolean().nullish().catch(null),
  /** Chronological index of this job within its parent operation. */
  job_index: optionalCount,
  /** How the job ended, including captured stdout/stderr head and tail windows on failed runs. */
  end: jobEndSchema.nullish().catch(null),
  /** Service/job health state, message, timestamps, and the clock they were read from. */
  health: jobHealthSchema.nullish().catch(null),
  queue: z
    .object({
      reason: optionalText,
      position: optionalCount,
      /** The scheduler's estimate of when the job starts, from now. */
      starts_in_s: z.number().nonnegative().nullish().catch(null),
    })
    .nullish()
    .catch(null),
  components: z.array(componentSchema).catch([]),
  couplings: z.array(couplingSchema).catch([]),
  script: z.object({ sha256: optionalText, text: z.string() }).nullish().catch(null),
  advisories: advisoriesSchema,
  /** The resource holding this job's newest card, announced updated on each change. */
  resource: optionalText,
  /** The job's current step in words, from its open task's status. */
  step: optionalText,
  /** How far the current step is, counted, from its open task's status. */
  progress: z
    .object({ completed: z.number().nonnegative(), total: z.number().positive() })
    .nullish()
    .catch(null),
  /**
   * Whether a live service's desktop port reaches it now (relay's viewer contract):
   * `up`, `reconnecting`, `down` or `starting`, since when. Null for any other job.
   */
  link: z
    .object({ state: optionalText, since: optionalText, note: optionalText, event: optionalText })
    .nullish()
    .catch(null),
});

export type JobCharge = z.infer<typeof jobChargeSchema>;
export type JobSnapshot = z.infer<typeof jobSnapshotSchema>;
export type JobAdvisory = JobSnapshot['advisories'][number];
export type JobClock = z.infer<typeof jobClockSchema>;
export type JobComponent = JobSnapshot['components'][number];
export type JobCoupling = JobSnapshot['couplings'][number];
export type JobEnd = z.infer<typeof jobEndSchema>;
export type JobEndOutputStream = z.infer<typeof jobEndOutputStreamSchema>;
export type JobHealth = z.infer<typeof jobHealthSchema>;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function readJob(value: unknown): JobSnapshot | null {
  const obj = record(value);
  if (!obj || typeof obj.phase !== 'string') return null;
  const parsed = jobSnapshotSchema.safeParse(obj);
  return parsed.success ? parsed.data : null;
}

/** The job a `_meta`-like mapping carries under relay's key. */
export function jobFromMeta(meta: unknown): JobSnapshot | null {
  return readJob(record(meta)?.[JOB_META_KEY]);
}

/**
 * The planned job an ask carries. Hosts pass the elicitation's `_meta` through
 * under a few names; the first that holds a job wins.
 */
export function jobFromInteraction(payload: unknown): JobSnapshot | null {
  const root = record(payload);
  if (!root) return null;
  const metadata = record(root.metadata);
  const elicitation = record(metadata?.elicitation);
  for (const meta of [
    elicitation?.meta,
    elicitation?._meta,
    metadata?.meta,
    metadata?._meta,
    root._meta,
    root.meta,
  ]) {
    const job = jobFromMeta(meta);
    if (job) return job;
  }
  return null;
}

/**
 * The job a card draws, always with its nodes: one that names no components runs as one
 * step on one node, so even a bare planned command shows the node it will take. An
 * install that has no plan yet (relay names no components before JARVIS plans it) is
 * the package on its node, in the job's own state.
 */
export function withPlannedNode(job: JobSnapshot, label: string): JobSnapshot {
  if (job.components.length) return job;
  const node: JobComponent = {
    id: job.operation_id || 'job',
    label,
    nodes: job.nodes ?? job.charge?.nodes ?? 1,
    role: job.kind === 'install' ? 'install' : null,
    ...standInState(job),
  };
  return { ...job, components: [node] };
}

/** The state of a job's one stand-in node, from the job's phase and outcome. */
function standInState(job: JobSnapshot): Partial<JobComponent> {
  switch (job.phase) {
    case 'submitted':
    case 'queued':
      return { state: 'waiting' };
    case 'running':
    case 'ending':
      return { state: 'running', nodes_allocated: 1, nodes_running: 1 };
    case 'ended':
      if (job.outcome === 'succeeded' || job.outcome === 'needs_decision') return { state: 'done' };
      if (job.outcome === 'failed' || job.outcome === 'timed_out') return { state: 'failed' };
      return job.outcome === 'cancelled' ? { state: 'cancelled' } : {};
    default:
      return {};
  }
}

const EMPTY_TOOL_JOBS: JobSnapshot[] = [];
const toolOutputJobsCache = new WeakMap<object, JobSnapshot[]>();

/** Jobs a tool result carries: `structuredContent.job` or `structuredContent.jobs[]`. */
export function jobsFromToolOutput(output: unknown): JobSnapshot[] {
  const root = record(output);
  if (!root) return EMPTY_TOOL_JOBS;
  const cached = toolOutputJobsCache.get(root);
  if (cached) return cached;
  const content = record(root.structuredContent) ?? record(root.structured_content) ?? root;
  const jobs: JobSnapshot[] = [];
  const single = readJob(content.job);
  if (single) jobs.push(single);
  if (Array.isArray(content.jobs)) {
    for (const entry of content.jobs) {
      const job = readJob(entry);
      if (job) jobs.push(job);
    }
  }
  const meta = jobFromMeta(content._meta) ?? jobFromMeta(root._meta);
  if (meta) jobs.push(meta);
  const result = jobs.length ? jobs : EMPTY_TOOL_JOBS;
  toolOutputJobsCache.set(root, result);
  return result;
}

/**
 * The step a task's status names, in words: relay says "relay operation is
 * running: <latest step>", so the bare state goes and the step stays. Nothing
 * when the status names only the state.
 */
export function jobStepText(message: unknown): string | null {
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text) return null;
  const bare = /^relay operation is [a-z_]+(?::\s*([\s\S]*))?$/i.exec(text);
  const step = (bare ? (bare[1] ?? '') : text).trim();
  return step ? step.charAt(0).toUpperCase() + step.slice(1) : null;
}

/**
 * The job a task's live snapshot carries in its metadata or progress. While the
 * task is open, its status message is the job's current step and its counts
 * are how far that step is.
 */
export function jobFromTask(task: {
  metadata?: unknown;
  progress?: unknown;
  terminal_at?: string | null;
}): JobSnapshot | null {
  const job =
    jobFromMeta(task.metadata) ??
    jobFromMeta(record(task.metadata)?._meta) ??
    jobFromMeta(task.progress);
  if (!job || task.terminal_at || job.phase === 'ended') return job;
  const status = record(task.progress);
  const step = job.step || jobStepText(status?.message);
  const completed = status?.completed;
  const total = status?.total;
  const counted =
    !job.progress && typeof completed === 'number' && typeof total === 'number' && total > 0
      ? { completed: Math.max(0, completed), total }
      : job.progress;
  return step === job.step && counted === job.progress
    ? job
    : { ...job, step: step || null, progress: counted ?? null };
}

/** One snapshot per operation, the highest revision winning, in first-seen order. */
export function latestJobs(jobs: Iterable<JobSnapshot | null | undefined>): JobSnapshot[] {
  const latest = new Map<string, JobSnapshot>();
  for (const job of jobs) {
    if (!job) continue;
    const key = jobKey(job);
    const current = latest.get(key);
    if (!current || job.revision >= current.revision) latest.set(key, job);
  }
  return [...latest.values()];
}

/**
 * An operation that ended before the scheduler got any job: relay refused it
 * (an unsized build, say) or it only set things up. Its refusal reaches the
 * agent in the call's result; it is no job, so no job card or job list shows it.
 */
export function jobNeverSubmitted(job: Pick<JobSnapshot, 'outcome'>): boolean {
  return job.outcome === 'not_submitted';
}

export type JobStatusTone = 'neutral' | 'waiting' | 'active' | 'good' | 'bad';

export function jobTone(job: Pick<JobSnapshot, 'phase' | 'outcome'>): JobStatusTone {
  if (job.phase === 'ended') {
    if (job.outcome === 'succeeded') return 'good';
    if (job.outcome === 'failed' || job.outcome === 'timed_out') return 'bad';
    return 'neutral';
  }
  if (job.phase === 'running' || job.phase === 'ending') return 'active';
  if (job.phase === 'submitted' || job.phase === 'queued') return 'waiting';
  return 'neutral';
}

export function componentTone(state: string | null | undefined): JobStatusTone {
  switch (state) {
    case 'running':
    case 'starting':
      return 'active';
    case 'done':
      return 'good';
    case 'failed':
      return 'bad';
    case 'waiting':
      return 'waiting';
    default:
      return 'neutral';
  }
}

export type ComponentShape = 'nodes' | 'service' | 'install';

/**
 * How a component draws: a server the pipeline runs beside its program as a
 * stack of cards, a software install as a package on its node, and compute or
 * any role the card does not know as plain compute nodes.
 */
export function componentShape(component: JobComponent): ComponentShape {
  switch (component.role) {
    case 'service':
    case 'viewer':
      return 'service';
    case 'install':
      return 'install';
    default:
      return 'nodes';
  }
}
