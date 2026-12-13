import type { PendingInteraction, PendingInteractionField } from '@clio/core/v3';
import { answerWord, binaryPair, type BinaryOption, type BinaryPair } from '@/lib/binary-answers';
import { withDeclaredChoices } from '@/lib/declared-choices';
import { formatDuration } from '@/lib/format';
import type { JobSnapshot } from '@/lib/job-snapshot';
import { formatLocale } from '@/lib/locale-format';
import type { QuestionChoice } from './question-choice-card';
import { ph, plural, t } from '@lingui/core/macro';

/* What shape a structured ask's fields take, and how its values are checked and sent. */

const APPROVES = /^(approve[ds]?|allow(ed)?)\b/iu;

function formatNodeHours(hours: number): string {
  return new Intl.NumberFormat(formatLocale(), {
    minimumFractionDigits: hours < 1 ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(hours);
}

/**
 * Build a localized spend summary for a planned relay job from its structured fields
 * (queue/partition, time limit, node count, and estimated node-hours). Falls back to
 * undefined when the interaction carries no structured job fields.
 */
export function jobApprovalCost(job?: JobSnapshot | null): string | undefined {
  if (!job) return undefined;
  const queue = job.partition?.trim();
  const limitSeconds = job.time_limit_s != null && job.time_limit_s > 0 ? job.time_limit_s : null;
  const limit = limitSeconds != null ? formatDuration(limitSeconds * 1000) : undefined;
  const nodes = job.components.reduce((sum, component) => sum + (component.nodes ?? 0), 0);
  const nodesLabel =
    nodes > 0
      ? plural(nodes, {
          one: '# node',
          other: '# nodes',
        })
      : undefined;
  const nodeHours =
    limitSeconds != null && nodes > 0
      ? formatNodeHours((nodes * limitSeconds) / 3600)
      : undefined;

  if (queue && limit && nodesLabel && nodeHours) {
    return t`Submits to the ${ph({ queue })} queue; may use up to ${ph({ limit })} on ${ph({ nodes: nodesLabel })} (about ${ph({ nodeHours })} node-hours).`;
  }
  if (!queue && limit && nodesLabel && nodeHours) {
    return t`Submits to the compute queue; may use up to ${ph({ limit })} on ${ph({ nodes: nodesLabel })} (about ${ph({ nodeHours })} node-hours).`;
  }
  if (queue && limit) {
    return t`Submits to the ${ph({ queue })} queue; may use up to ${ph({ limit })}.`;
  }
  if (queue && nodesLabel) {
    return t`Submits to the ${ph({ queue })} queue on ${ph({ nodes: nodesLabel })}.`;
  }
  if (queue) {
    return t`Submits to the ${ph({ queue })} queue.`;
  }
  return undefined;
}

/**
 * A choice that approves or declines an action (relay's run approval): answered on the spec's
 * decision bar, [Decline] [Approve once], with what approving spends as the cost line in place
 * of the option's own description. Nothing is preselected and Enter approves nothing.
 */
export function approvalPair(
  field: PendingInteractionField,
  job?: JobSnapshot | null,
):
  | {
      accept: { value: unknown; label: string };
      decline: { value: unknown; label: string };
      cost?: string;
    }
  | undefined {
  const values = field.enum ?? [];
  const pair = binaryPair(
    values.map((value, index) => ({ value, index, label: optionLabel(field, value, index) })),
  );
  if (!pair) return undefined;
  if (!APPROVES.test(String(pair.accept.value).trim()) && !APPROVES.test(pair.accept.label.trim()))
    return undefined;
  const cost = jobApprovalCost(job) ?? field.enum_descriptions?.[pair.accept.index]?.trim();
  const once = /^approve$/iu.test(pair.accept.label.trim());
  return {
    accept: {
      value: pair.accept.value,
      label: once ? t`Approve once` : answerWord(pair.accept.label),
    },
    decline: { value: pair.decline.value, label: answerWord(pair.decline.label) },
    cost: cost || undefined,
  };
}

/**
 * A form that is only one choice of two or three plain options answers by its buttons:
 * pressing an option sends it. Live 2026-11-19, "Allow searches through the literature
 * sources?" was a radio list, a "Choice" heading and a separate Send response.
 */
export function fieldPair(
  field: PendingInteractionField,
): BinaryPair<BinaryOption<unknown>> | undefined {
  // Options that say what they mean (relay's spend approval) keep that line on the choice rows,
  // and a recommended option keeps its mark there.
  if (field.enum_descriptions?.some((line) => line?.trim())) return undefined;
  if (field.recommended != null && (field.enum ?? []).some((v) => Object.is(v, field.recommended)))
    return undefined;
  const values = field.enum ?? [];
  const pair = binaryPair(
    values.map((value, index) => ({
      value,
      label: optionLabel(field, value, index),
    })),
  );
  // Paired on the producer's English words; shown in the interface language.
  return pair
    ? {
        accept: { ...pair.accept, label: answerWord(pair.accept.label) },
        decline: { ...pair.decline, label: answerWord(pair.decline.label) },
      }
    : undefined;
}

/** A bare schema id (`compute_job`) read as words (`Compute job`); other text stays as written. */
function readableId(id: string): string {
  if (!/^[a-z0-9]+(?:[_.-][a-z0-9]+)*$/u.test(id)) return id;
  const words = id.replace(/[_.-]+/gu, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What a field is called: its schema title, never the bare id the title falls back to. */
export function fieldTitle(field: PendingInteractionField): string {
  const title = field.title?.trim();
  return title && title !== field.name ? title : readableId(field.name);
}

/** An option as the person reads it: its declared name, else its value as words. */
export function optionLabel(field: PendingInteractionField, value: unknown, index: number): string {
  const named = field.enum_names?.[index]?.trim();
  if (named) return named;
  return typeof value === 'string' ? readableId(value) : String(value);
}

/** A field's options on the shared choice rows, the asker's recommendation (else the schema's default) marked. */
export function fieldChoices(field: PendingInteractionField): QuestionChoice[] {
  const pick = field.recommended ?? field.default;
  const hasDefault = pick !== undefined && pick !== null;
  return (field.enum ?? []).map((value, index) => ({
    value: String(index),
    label: optionLabel(field, value, index),
    description: field.enum_descriptions?.[index]?.trim() || undefined,
    recommended: hasDefault && Object.is(pick, value),
  }));
}

/**
 * A form that is one single choice answers on its options: pressing one sends it. One
 * option is still a choice (W17's "gcc@11.4.0"): its button answers, and Decline remains.
 */
export function choiceField(
  fields: readonly PendingInteractionField[],
): PendingInteractionField | undefined {
  const [field] = fields;
  if (fields.length !== 1 || !field || field.multi) return undefined;
  return (field.enum?.length ?? 0) >= 1 ? field : undefined;
}

export function initialValues(interaction: PendingInteraction): Record<string, unknown> {
  const fields = withDeclaredChoices(interaction, interaction.payload?.fields ?? []);
  const prefills = interaction.payload?.answer_metadata ?? {};
  return Object.fromEntries(
    fields.map((field) => [
      field.name,
      // A yes/no answer is never preselected: the server's default (often
      // `false`) would otherwise be submitted as if the person had chosen it.
      field.type === 'boolean' && !field.multi && !field.enum?.length
        ? undefined
        : (prefills[field.name] ?? field.default ?? (field.multi ? [] : undefined)),
    ]),
  );
}

export function loneBooleanField(
  fields: readonly PendingInteractionField[],
): PendingInteractionField | undefined {
  const [only] = fields;
  return fields.length === 1 && only.type === 'boolean' && !only.multi && !only.enum?.length
    ? only
    : undefined;
}

/**
 * The one open choice of a form whose other fields need no answer from the person (relay's
 * approval with a setting folded in, say): choosing it answers the form.
 */
export function answerChoiceField(
  fields: readonly PendingInteractionField[],
): PendingInteractionField | undefined {
  if (fields.length < 2) return undefined;
  // A one-option enum with a value already set is a fixed setting, not a question.
  const choices = fields.filter(
    (field) =>
      !field.multi &&
      ((field.enum?.length ?? 0) >= 2 ||
        (field.enum?.length === 1 && (field.default === undefined || field.default === null))),
  );
  const open = choices.filter((field) => field.default === undefined || field.default === null);
  const choice = choices.length === 1 ? choices[0] : open.length === 1 ? open[0] : undefined;
  if (!choice) return undefined;
  return fields.every(
    (field) =>
      field === choice ||
      !field.required ||
      (field.default !== undefined && field.default !== null),
  )
    ? choice
    : undefined;
}

export function validateFields(
  fields: readonly PendingInteractionField[],
  values: Readonly<Record<string, unknown>>,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const value = values[field.name];
    if (field.multi && Array.isArray(value)) {
      if (field.min_items !== undefined && value.length < field.min_items) {
        errors[field.name] = t`Choose at least ${ph({ count: field.min_items })}.`;
        continue;
      }
      if (field.max_items !== undefined && value.length > field.max_items) {
        errors[field.name] = t`Choose no more than ${ph({ count: field.max_items })}.`;
        continue;
      }
    }
    if (
      field.required &&
      (value === undefined || value === '' || (Array.isArray(value) && value.length === 0))
    ) {
      errors[field.name] =
        field.type === 'boolean' ? t`Choose Yes or No.` : t`This field is required.`;
      continue;
    }
    if (typeof value === 'string') {
      if (field.min_length !== undefined && value.length < field.min_length)
        errors[field.name] = plural(field.min_length, {
          one: 'Enter at least # character.',
          other: 'Enter at least # characters.',
        });
      if (field.max_length !== undefined && value.length > field.max_length)
        errors[field.name] = plural(field.max_length, {
          one: 'Enter no more than # character.',
          other: 'Enter no more than # characters.',
        });
      if ((field.type === 'number' || field.type === 'integer') && value !== '') {
        const number = Number(value);
        if (!Number.isFinite(number) || (field.type === 'integer' && !Number.isInteger(number)))
          errors[field.name] =
            field.type === 'integer' ? t`Enter a whole number.` : t`Enter a number.`;
      }
    }
  }
  return errors;
}

export function normalizedSubmissionValues(
  fields: readonly PendingInteractionField[],
  values: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  return Object.fromEntries(
    fields.map((field) => {
      const value = values[field.name];
      if ((field.type === 'number' || field.type === 'integer') && typeof value === 'string') {
        return [field.name, value === '' ? undefined : Number(value)];
      }
      return [field.name, value];
    }),
  );
}

export function fieldErrorsFromMessage(
  message: string | undefined,
  fields: readonly PendingInteractionField[],
): Record<string, string> {
  if (!message) return {};
  const matched = fields.find(
    (field) => message.includes(`'${field.name}'`) || message.includes(`"${field.name}"`),
  );
  return matched ? { [matched.name]: message } : {};
}
