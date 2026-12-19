import type { FlowRun, PendingInteraction } from '@clio/core/v3';
import { ph, t } from '@lingui/core/macro';

/**
 * How a workflow changed while it ran, read from what its run recorded: each
 * editor proposal with what became of it (added, approved, declined, rejected
 * with its typed reason, still awaiting approval), each cancelled step, and the
 * approval questions the run asked with the person's answers. Pure functions
 * over the run's events, view and the session's questions.
 */

export type WorkflowEditOutcome =
  | 'proposed'
  | 'awaiting'
  | 'added'
  | 'approved'
  | 'declined'
  | 'rejected'
  | 'cancelled'
  | 'cancel_refused';

export interface WorkflowEdit {
  /** The step proposed, added or cancelled. */
  step: string;
  /** Who asked for the change: an editor step, or a repair of one (`repair:<step>`). */
  by: string;
  /** Resolved editor name to display in plain sentences (empty if not recorded). */
  actor?: string;
  /** Original step id this change replaces, when `repairing` was recorded. */
  repairing?: string;
  /** True when the replaced step failed with `step_timeout`. */
  replacesTimedOut?: boolean;
  /** True when the replaced step failed (any failure stall or failed status). */
  replacesFailed?: boolean;
  target: string;
  after: string[];
  outcome: WorkflowEditOutcome;
  /** The typed reason the run recorded for a rejection or a refused cancel. */
  reason?: string;
  /** The reason the editor gave for the step. */
  note?: string;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function list(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

/** The step a change came from: an editor's own step, or the step it repaired. */
export function editOrigin(by: string): string {
  return by.startsWith('repair:') ? by.slice('repair:'.length) : by;
}

/** Every change editors made or asked for, in the order the run recorded them. */
export function workflowEdits(run: FlowRun): WorkflowEdit[] {
  const rows: WorkflowEdit[] = [];
  const open = new Map<string, WorkflowEdit>();
  const failedSteps = new Set<string>();
  const timedOutSteps = new Set<string>();
  const stepAddedBy = new Map<string, string>();
  for (const step of run.view?.steps ?? []) {
    if (step.status === 'failed') failedSteps.add(step.id);
    if (step.status === 'timed_out') {
      failedSteps.add(step.id);
      timedOutSteps.add(step.id);
    }
    if (step.added_by) stepAddedBy.set(step.id, step.added_by);
  }
  const singleEditor = run.view?.editors.length === 1 ? (run.view.editors[0] ?? '') : '';

  const resolveActor = (by: string, repairing: string): string => {
    const origin = editOrigin(by).trim();
    if (origin && origin !== repairing) return origin;
    if (singleEditor) return singleEditor;
    return origin && !by.startsWith('repair:') ? origin : '';
  };

  for (const event of run.events) {
    const step = event.step ?? '';
    if (!step) continue;
    if (event.event === 'step_failed') {
      failedSteps.add(step);
      if (event.stall === 'step_timeout') timedOutSteps.add(step);
      continue;
    }
    const by = text(event.by);
    const repairing =
      text(event.repairing).trim() || (by.startsWith('repair:') ? by.slice('repair:'.length) : '');
    const actor = resolveActor(by, repairing);
    switch (event.event) {
      case 'step_proposed': {
        const row: WorkflowEdit = {
          step,
          by,
          ...(actor ? { actor } : {}),
          ...(repairing ? { repairing } : {}),
          target: text(event.target),
          after: list(event.after),
          outcome: 'proposed',
        };
        rows.push(row);
        open.set(step, row);
        break;
      }
      case 'step_rejected':
      case 'step_added': {
        const row = open.get(step) ?? {
          step,
          by,
          ...(actor ? { actor } : {}),
          ...(repairing ? { repairing } : {}),
          target: text(event.target),
          after: list(event.after),
          outcome: 'proposed' as const,
        };
        if (!row.actor && actor) row.actor = actor;
        if (!row.repairing && repairing) row.repairing = repairing;
        if (!open.has(step)) rows.push(row);
        open.delete(step);
        if (event.event === 'step_added')
          row.outcome = event.approved === true ? 'approved' : 'added';
        else if (event.reason === 'not_approved') row.outcome = 'declined';
        else {
          row.outcome = 'rejected';
          row.reason = text(event.reason);
        }
        break;
      }
      case 'step_cancelled':
        rows.push({
          step,
          by,
          ...(actor ? { actor } : {}),
          target: '',
          after: [],
          outcome: 'cancelled',
        });
        break;
      case 'cancel_rejected':
        rows.push({
          step,
          by,
          ...(actor ? { actor } : {}),
          target: '',
          after: [],
          outcome: 'cancel_refused',
          reason: text(event.reason),
        });
        break;
    }
  }
  const awaiting = run.view?.awaiting_approval ?? [];
  for (const proposal of awaiting) {
    const row = open.get(proposal.id);
    if (row) {
      row.outcome = 'awaiting';
      if (proposal.reason) row.note = proposal.reason;
      continue;
    }
    const actor = resolveActor(proposal.by, '');
    rows.push({
      step: proposal.id,
      by: proposal.by,
      ...(actor ? { actor } : {}),
      target: proposal.target,
      after: proposal.after,
      outcome: 'awaiting',
      ...(proposal.reason ? { note: proposal.reason } : {}),
    });
  }
  const notes = new Map(
    (run.view?.steps ?? []).flatMap((step) =>
      step.description ? [[step.id, step.description]] : [],
    ),
  );
  for (const row of rows) {
    if (!row.note && notes.has(row.step)) row.note = notes.get(row.step);
    if (!row.actor && stepAddedBy.has(row.step)) row.actor = stepAddedBy.get(row.step);
    if (row.repairing) {
      if (timedOutSteps.has(row.repairing)) row.replacesTimedOut = true;
      if (failedSteps.has(row.repairing)) row.replacesFailed = true;
    }
  }
  return rows;
}

/** One plain sentence describing a workflow change while the run was in progress. */
export function editSentence(edit: WorkflowEdit): string {
  const actor = edit.actor?.trim() ?? '';
  const step = edit.step;
  const replaced = edit.repairing?.trim() ?? '';
  const reason = rejectionText(edit.reason ?? '');

  switch (edit.outcome) {
    case 'added':
      if (replaced && edit.replacesTimedOut) {
        return actor
          ? t`${ph({ actor })} added ${ph({ step })} to replace ${ph({ replaced })}, which timed out.`
          : t`Added ${ph({ step })} to replace ${ph({ replaced })}, which timed out.`;
      }
      if (replaced && edit.replacesFailed) {
        return actor
          ? t`${ph({ actor })} added ${ph({ step })} to replace ${ph({ replaced })}, which failed.`
          : t`Added ${ph({ step })} to replace ${ph({ replaced })}, which failed.`;
      }
      if (replaced) {
        return actor
          ? t`${ph({ actor })} added ${ph({ step })} to replace ${ph({ replaced })}.`
          : t`Added ${ph({ step })} to replace ${ph({ replaced })}.`;
      }
      return actor
        ? t`${ph({ actor })} added ${ph({ step })}.`
        : t`Added ${ph({ step })}.`;
    case 'approved':
      if (replaced && edit.replacesTimedOut) {
        return actor
          ? t`${ph({ actor })} added ${ph({ step })} to replace ${ph({ replaced })}, which timed out, after you approved it.`
          : t`Added ${ph({ step })} to replace ${ph({ replaced })}, which timed out, after you approved it.`;
      }
      if (replaced && edit.replacesFailed) {
        return actor
          ? t`${ph({ actor })} added ${ph({ step })} to replace ${ph({ replaced })}, which failed, after you approved it.`
          : t`Added ${ph({ step })} to replace ${ph({ replaced })}, which failed, after you approved it.`;
      }
      if (replaced) {
        return actor
          ? t`${ph({ actor })} added ${ph({ step })} to replace ${ph({ replaced })} after you approved it.`
          : t`Added ${ph({ step })} to replace ${ph({ replaced })} after you approved it.`;
      }
      return actor
        ? t`${ph({ actor })} added ${ph({ step })} after you approved it.`
        : t`Added ${ph({ step })} after you approved it.`;
    case 'awaiting':
      if (replaced) {
        return actor
          ? t`${ph({ actor })} proposed ${ph({ step })} to replace ${ph({ replaced })}, awaiting your approval.`
          : t`Proposed ${ph({ step })} to replace ${ph({ replaced })}, awaiting your approval.`;
      }
      return actor
        ? t`${ph({ actor })} proposed ${ph({ step })}, awaiting your approval.`
        : t`Proposed ${ph({ step })}, awaiting your approval.`;
    case 'proposed':
      if (replaced) {
        return actor
          ? t`${ph({ actor })} proposed ${ph({ step })} to replace ${ph({ replaced })}.`
          : t`Proposed ${ph({ step })} to replace ${ph({ replaced })}.`;
      }
      return actor
        ? t`${ph({ actor })} proposed ${ph({ step })}.`
        : t`Proposed ${ph({ step })}.`;
    case 'declined':
      return actor
        ? t`${ph({ actor })} proposed ${ph({ step })}, which you declined.`
        : t`Proposed ${ph({ step })}, which you declined.`;
    case 'rejected':
      return actor
        ? t`${ph({ actor })} proposed ${ph({ step })}, which was not added: ${ph({ reason })}.`
        : t`Proposed ${ph({ step })}, which was not added: ${ph({ reason })}.`;
    case 'cancelled':
      return actor
        ? t`${ph({ actor })} cancelled ${ph({ step })} before it ran.`
        : t`Cancelled ${ph({ step })} before it ran.`;
    case 'cancel_refused':
      return actor
        ? t`${ph({ actor })} asked to cancel ${ph({ step })}, which was refused: ${ph({ reason })}.`
        : t`Asked to cancel ${ph({ step })}, which was refused: ${ph({ reason })}.`;
  }
}

/** What became of a change, in words; a rejection's typed reason is shown beside it. */
export function editOutcomeText(edit: WorkflowEdit): string {
  switch (edit.outcome) {
    case 'proposed':
      return t({ message: 'proposed', context: 'workflow change' });
    case 'awaiting':
      return t`awaiting your approval`;
    case 'added':
      return t({ message: 'added', context: 'workflow change' });
    case 'approved':
      return t`added after you approved it`;
    case 'declined':
      return t`not added: you declined it`;
    case 'rejected':
      return t`not added: ${ph({ reason: rejectionText(edit.reason ?? '') })}`;
    case 'cancelled':
      return t`cancelled before it ran`;
    case 'cancel_refused':
      return t`cancel refused: ${ph({ reason: rejectionText(edit.reason ?? '') })}`;
  }
}

function rejectionText(reason: string): string {
  if (reason === 'max_added_reached') return t`the workflow reached its limit of added steps`;
  if (reason === 'target_not_allowed') return t`the workflow does not allow that agent`;
  if (reason === 'step_exists') return t`a step with that name already exists`;
  if (reason === 'not_pending') return t`the step had already started`;
  if (reason.startsWith('invalid:')) {
    const detail = reason.slice(8).trim();
    return t`the step was invalid (${detail})`;
  }
  return reason ? reason.replaceAll('_', ' ') : t`no reason was recorded`;
}

/** One approval question a run asked, with where it was asked and the answer. */
export interface FlowQuestion {
  id: string;
  prompt: string;
  /** The step it is about: the step a fork copies, or the step an editor proposed. */
  step?: string;
  /** `fork` for a fork's approval, `step` for an added step's. */
  about: 'fork' | 'step';
  status: PendingInteraction['status'];
  /** The answer in words ("Yes", the text written), empty while it waits. */
  answer: string;
  answeredBy?: PendingInteraction['answered_by'];
  /** When it was asked, for ordering. */
  created: string;
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * The step an added-step approval is about, from the call's recorded key
 * (`<run>:ask:key=approve:<editor>:<index>:<step>:<digest>:<n>`); empty when the
 * call was not keyed that way.
 */
function askStep(invocation: string): string {
  const at = invocation.indexOf(':ask:key=approve:');
  if (at < 0) return '';
  const key = invocation.slice(at + ':ask:key='.length).split(':');
  // Drop the digest and the occurrence the run appends to every call key.
  key.splice(-2);
  return key.length >= 4 ? (key.at(-1) ?? '') : '';
}

/**
 * The answer in words. An unattended run's own reply is the standing
 * "nobody is watching" note to the agent, not an answer: only the options it
 * took (a tool's declared defaults) are kept.
 */
export function answerText(interaction: PendingInteraction): string {
  const payload = record(interaction.payload) ?? {};
  const options = Array.isArray(payload.options) ? payload.options.map(record) : [];
  const chosen = list(payload.selected_options).map((value) => {
    const option = options.find((row) => row && (row.value ?? row.label) === value);
    return typeof option?.label === 'string' ? option.label : value;
  });
  const person = interaction.answered_by !== 'unattended';
  const written = person ? text(payload.answer) : '';
  // A permission question records its decision and the person's comment, not an answer.
  const comment = person ? text(payload.comment) : '';
  const responseRecord = record(payload.response);
  const rawDecision =
    payload.decision ??
    responseRecord?.decision ??
    payload.action ??
    responseRecord?.action ??
    (typeof payload.approved === 'boolean' ? (payload.approved ? 'allow' : 'deny') : undefined);
  return [...chosen, decisionText(rawDecision), written, comment].filter(Boolean).join(', ');
}

function decisionText(decision: unknown): string {
  switch (decision) {
    case 'allow':
      return t`Approved`;
    case 'allow_session':
      return t`Approved for this session`;
    case 'allow_workspace':
      return t`Approved for this workspace`;
    case 'allow_script':
      return t`Approved for the rest of this script`;
    case 'deny':
      return t`Declined`;
    default:
      return '';
  }
}

/** The questions this run asked, among a session tree's questions, oldest first. */
export function runQuestions(
  run: FlowRun,
  interactions: readonly PendingInteraction[],
): FlowQuestion[] {
  const asks = new Map(
    run.calls
      .filter((call) => call.kind === 'ask' && call.handle)
      .map((call) => [call.handle, askStep(call.invocation)] as const),
  );
  return interactions
    .flatMap((interaction): FlowQuestion[] => {
      const metadata = record(record(interaction.payload)?.metadata) ?? {};
      const fork = Boolean(run.run_id) && metadata.workflow_run === run.run_id;
      const ask =
        (interaction.task_id !== undefined && asks.has(interaction.task_id)) ||
        (Boolean(run.run_id) && metadata.flow_run === run.run_id);
      if (!fork && !ask) return [];
      const step = fork
        ? text(metadata.step)
        : (interaction.task_id && asks.get(interaction.task_id)) || '';
      return [
        {
          id: interaction.id,
          prompt: interaction.prompt || interaction.title,
          ...(step ? { step } : {}),
          about: fork ? 'fork' : 'step',
          status: interaction.status,
          answer: interaction.status === 'answered' ? answerText(interaction) : '',
          ...(interaction.answered_by ? { answeredBy: interaction.answered_by } : {}),
          created: interaction.created_at,
        },
      ];
    })
    .toSorted((left, right) => left.created.localeCompare(right.created));
}

/** Whether a run can have asked approval questions, so the view reads them only then. */
export function runAsksQuestions(run: FlowRun): boolean {
  return Boolean(run.view?.approve_edits) || run.calls.some((call) => call.kind === 'ask');
}
