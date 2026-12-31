import type { Message, MessageBlock } from '@clio/core/v3';
import { plural, selectOrdinal, t } from '@lingui/core/macro';
import { formatDuration } from '@clio/view-kit/react/format';

export type NoticeBlock = Extract<MessageBlock, { type: 'notice' }>;

/** The notice source of a model call that sent nothing until it was ended or asked again. */
export const MODEL_STALL_SOURCE = 'model_stream_stall';

/**
 * What the service recorded about the stall (`providers/stream_stall.py`): `stall` is
 * how the call stopped, `tries` how many tries in a row it took, and `max_tries` how
 * many it gets (none for a Claude Code resend, which keeps asking). `settled` is set
 * once the episode is over: `answered` (try `answeredTry` succeeded) or `closed` (the
 * turn ended another way), so the row no longer says it is trying again.
 */
export interface Stall {
  kind: 'silent' | 'runtime_lost' | 'phase' | 'resend';
  model: string;
  provider: string;
  silent: string;
  tries: number;
  maxTries: number;
  settled?: 'answered' | 'closed';
  answeredTry: number;
}

const KINDS = new Set<Stall['kind']>(['silent', 'runtime_lost', 'phase', 'resend']);
const SETTLED = new Set(['answered', 'closed']);

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;
}

export function readStall(block: NoticeBlock): Stall | undefined {
  const metadata = block.metadata ?? {};
  const kind = metadata.stall as Stall['kind'];
  if (block.source !== MODEL_STALL_SOURCE || !KINDS.has(kind)) return undefined;
  const provider = typeof metadata.provider_label === 'string' ? metadata.provider_label : '';
  const model = typeof metadata.model_label === 'string' ? metadata.model_label : provider;
  const silentS = typeof metadata.silent_s === 'number' ? metadata.silent_s : 0;
  const settled = SETTLED.has(metadata.settled as string)
    ? (metadata.settled as Stall['settled'])
    : undefined;
  const attempt = count(metadata.retry_attempt) || 2;
  return {
    kind,
    model,
    provider,
    silent: formatDuration(Math.round(silentS) * 1000),
    tries:
      kind === 'resend' ? (settled ? attempt - 1 : attempt) : Math.max(1, count(metadata.tries)),
    maxTries: count(metadata.max_tries),
    settled,
    answeredTry: count(metadata.answered_try) || (kind === 'resend' ? attempt : 0),
  };
}

/** True when the call's tries are spent: the reply's failure row follows this notice. */
export function stallEnded(stall: Stall): boolean {
  return (
    !stall.settled && stall.kind !== 'resend' && stall.maxTries > 0 && stall.tries >= stall.maxTries
  );
}

/** True when `message` holds a stall notice whose call stopped after its last try. */
export function replyEndedOnStall(message: Message): boolean {
  return message.blocks.some((block) => {
    if (block.type !== 'notice') return false;
    const stall = readStall(block);
    return stall ? stallEnded(stall) : false;
  });
}

/** The notice as one sentence for people. */
export function stallSentence(stall: Stall): string {
  const { model, provider, silent, tries } = stall;
  const who = stall.kind === 'resend' ? provider : model;
  if (stall.settled === 'answered') {
    const answered = stall.answeredTry;
    switch (stall.kind) {
      case 'runtime_lost':
        return selectOrdinal(answered, {
          one: `${provider} stopped responding after ${silent}; the #st try answered.`,
          two: `${provider} stopped responding after ${silent}; the #nd try answered.`,
          few: `${provider} stopped responding after ${silent}; the #rd try answered.`,
          other: `${provider} stopped responding after ${silent}; the #th try answered.`,
        });
      case 'phase':
        return selectOrdinal(answered, {
          one: `${provider} didn’t respond for ${silent}; the #st try answered.`,
          two: `${provider} didn’t respond for ${silent}; the #nd try answered.`,
          few: `${provider} didn’t respond for ${silent}; the #rd try answered.`,
          other: `${provider} didn’t respond for ${silent}; the #th try answered.`,
        });
      default:
        return selectOrdinal(answered, {
          one: `${who} sent nothing for ${silent}; the #st try answered.`,
          two: `${who} sent nothing for ${silent}; the #nd try answered.`,
          few: `${who} sent nothing for ${silent}; the #rd try answered.`,
          other: `${who} sent nothing for ${silent}; the #th try answered.`,
        });
    }
  }
  if (stall.kind === 'resend' && !stall.settled) {
    const attempt = tries;
    return t`${provider} has sent nothing for ${silent}. Trying again (try ${attempt})…`;
  }
  if (!stall.settled && !stallEnded(stall)) {
    const next = tries + 1;
    const limit = stall.maxTries;
    switch (stall.kind) {
      case 'runtime_lost':
        return t`${provider} stopped responding after ${silent}. Trying again (${next} of ${limit})…`;
      case 'phase':
        return t`${provider} hasn’t responded for ${silent}. Trying again (${next} of ${limit})…`;
      default:
        return t`${model} has sent nothing for ${silent}. Trying again (${next} of ${limit})…`;
    }
  }
  switch (stall.kind) {
    case 'runtime_lost':
      return plural(tries, {
        one: `${provider} stopped responding after ${silent}.`,
        other: `${provider} stopped responding after ${silent} on # tries.`,
      });
    case 'phase':
      return plural(tries, {
        one: `${provider} didn’t respond for ${silent}.`,
        other: `${provider} didn’t respond for ${silent} on # tries.`,
      });
    default:
      return plural(tries, {
        one: `${who} sent nothing for ${silent}.`,
        other: `${who} sent nothing for ${silent} on # tries.`,
      });
  }
}
