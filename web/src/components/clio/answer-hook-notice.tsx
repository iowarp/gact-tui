import type { MessageBlock } from '@clio/core/v3';
import { CircleCheckIcon, CircleXIcon, MessageSquareTextIcon, PencilLineIcon } from 'lucide-react';
import { useState } from 'react';
import { behaviorSource } from '@/lib/plugin-card-text';
import { cn } from '@/lib/utils';
import { GroundedMessageResponse } from './grounded-message-response';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';

type NoticeBlock = Extract<MessageBlock, { type: 'notice' }>;
type TextBlock = Extract<MessageBlock, { type: 'text' }>;

const KINDS = {
  note: {
    icon: MessageSquareTextIcon,
    heading: (behavior: string, onOriginal: boolean) =>
      onOriginal ? (
        <Trans>Note from {behavior} on the original answer</Trans>
      ) : (
        <Trans>Note from {behavior}</Trans>
      ),
    tone: 'text-muted-foreground',
  },
  check_passed: {
    icon: CircleCheckIcon,
    heading: (behavior: string, onOriginal: boolean) =>
      onOriginal ? (
        <Trans>Check passed, by {behavior} on the original answer</Trans>
      ) : (
        <Trans>Check passed, by {behavior}</Trans>
      ),
    tone: 'text-success',
  },
  check_failed: {
    icon: CircleXIcon,
    heading: (behavior: string, onOriginal: boolean) =>
      onOriginal ? (
        <Trans>Check failed, by {behavior} on the original answer</Trans>
      ) : (
        <Trans>Check failed, by {behavior}</Trans>
      ),
    tone: 'text-destructive',
  },
  revised: {
    icon: PencilLineIcon,
    heading: (behavior: string, onOriginal: boolean) =>
      onOriginal ? (
        <Trans>Revised by {behavior} on the original answer</Trans>
      ) : (
        <Trans>Revised by {behavior}</Trans>
      ),
    tone: 'text-muted-foreground',
  },
} as const;

const toggleClassName =
  'text-xs font-medium text-primary underline-offset-2 hover:text-primary/80 hover:underline focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring';

/**
 * What a plugin's behavior did with the answer, named by its title and its plugin: a note, a passed or failed
 * check, or a revision (with the original answer one click away). Each kind says
 * itself in words; the icon and color only repeat it.
 */
export function AnswerHookNotice({
  block,
  original,
  checkedOriginal = false,
}: {
  block: NoticeBlock;
  original?: TextBlock;
  /** The check ran before a later revision, so it judged the original answer. */
  checkedOriginal?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const kind = KINDS[block.code as keyof typeof KINDS] ?? KINDS.note;
  const Icon = kind.icon;
  const { hook = '', title, plugin } = block.metadata ?? {};
  const source = hook
    ? behaviorSource({
        hook,
        title: typeof title === 'string' ? title : '',
        plugin: typeof plugin === 'string' ? plugin : '',
      })
    : t`a plugin’s behavior`;
  const revised = block.code === 'revised';
  return (
    <section
      className="min-w-0 max-w-full text-sm"
      data-code={block.code}
      data-slot="answer-hook-notice"
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1">
        <Icon aria-hidden="true" className={cn('size-4 shrink-0 self-center', kind.tone)} />
        <span className={cn('font-medium', kind.tone)}>
          {kind.heading(source, checkedOriginal)}
          {block.text ? ': ' : null}
        </span>
        {block.text ? (
          <span className="min-w-0 whitespace-pre-wrap break-words text-foreground">
            {block.text}
          </span>
        ) : null}
        {revised && original ? (
          <button
            aria-expanded={open}
            className={toggleClassName}
            onClick={() => setOpen((value) => !value)}
            type="button"
          >
            {open ? t`Hide the original answer` : t`Show the original answer`}
          </button>
        ) : null}
      </div>
      {revised && original && open ? (
        <div className="mt-2 min-w-0 max-w-full break-words border-l-2 border-border pl-3 text-muted-foreground">
          <GroundedMessageResponse>{original.text}</GroundedMessageResponse>
        </div>
      ) : null}
    </section>
  );
}
