import type { Message, MessageBlock } from '@clio/core/v3';
import { ReplyIcon, WandSparklesIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatList } from '@/lib/locale-format';
import { TechnicalDetails } from './technical-details';
import { t } from '@lingui/core/macro';

type NoticeBlock = Extract<MessageBlock, { type: 'notice' }>;

/** The notices about what behaviors of plugins did to a turn. */
const SOURCES = new Set([
  'hook_prompt_changed',
  'hook_prompt_answered',
  'hook_turn_finished',
  'hook_follow_up',
  'hook_model_again',
]);

export const isBehaviorNotice = ({ source }: NoticeBlock): boolean => SOURCES.has(source);

function sentence(source: string, by: string): string {
  switch (source) {
    case 'hook_prompt_changed':
      return t`${by} changed your message before it was sent.`;
    case 'hook_prompt_answered':
      return t`${by} answered this message. No model was asked.`;
    case 'hook_turn_finished':
      return t`${by} ended this turn.`;
    case 'hook_follow_up':
      return t`${by} started this turn. You did not send it.`;
    default:
      return t`${by} asked the model for another reply.`;
  }
}

function Line({ children }: { children: ReactNode }) {
  return (
    <div
      className="my-px flex min-w-0 max-w-full items-start gap-2 text-sm text-muted-foreground"
      data-slot="behavior-notice"
    >
      <WandSparklesIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
      <div className="grid min-w-0 gap-0.5">{children}</div>
    </div>
  );
}

/** What a behavior did to a turn, in one sentence with its own reason. */
export function BehaviorNotice({ block }: { block: NoticeBlock }) {
  const by = block.metadata?.by?.length
    ? formatList(block.metadata.by, { and: true })
    : t`A plugin’s behavior`;
  const reason = block.metadata?.reason;
  return (
    <Line>
      <p className="break-words">{sentence(block.source, by)}</p>
      {reason ? <p className="break-words text-foreground">{reason}</p> : null}
    </Line>
  );
}

/** What behaviors made of a message, as it carries it: what was typed, and who changed it. */
function changedPrompt(message: Message): { typed: string; by: string[] } | undefined {
  const value = message.metadata?.['hook_prompt'];
  if (!value || typeof value !== 'object') return undefined;
  const { typed, by } = value as { typed?: unknown; by?: unknown };
  return typeof typed === 'string'
    ? { typed, by: Array.isArray(by) ? by.filter((name) => typeof name === 'string') : [] }
    : undefined;
}

/** Under a message a behavior changed: who did, and the text as it was typed. */
export function ChangedMessageNote({ message }: { message: Message }) {
  const changed = changedPrompt(message);
  if (!changed) return null;
  const by = changed.by.length ? formatList(changed.by, { and: true }) : t`A plugin’s behavior`;
  return (
    <div
      className="flex max-w-full min-w-0 flex-col items-end gap-1 text-xs text-muted-foreground"
      data-slot="changed-message-note"
    >
      <p className="flex min-w-0 items-start gap-1.5 text-right break-words">
        <ReplyIcon aria-hidden="true" className="mt-px size-3.5 shrink-0" />
        <span className="min-w-0">{t`${by} changed this before it was sent.`}</span>
      </p>
      <TechnicalDetails className="max-w-full" title={t`What you typed`}>
        <p className="rounded-md border border-border p-2 text-left break-words whitespace-pre-wrap text-foreground">
          {changed.typed}
        </p>
      </TechnicalDetails>
    </div>
  );
}
