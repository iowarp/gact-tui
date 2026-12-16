import { BrandIcon } from './brand-icon';
import { brand } from '@brand';
import type { ReactNode } from 'react';
import { useConversationWidth } from '@/providers/appearance-provider';
import { cn } from '@/lib/utils';
import { conversationColumnClassName } from './use-conversation-column';
import { useLingui } from '@/i18n/react';
import { t, ph } from '@lingui/core/macro';

export interface ClioConversationWelcomeProps {
  /** The composer, under the welcome line. */
  children: ReactNode;
  /** The “In [workspace] with [agent] Customize” line, supplied by the draft page; omitted when nothing can change. */
  context?: ReactNode;
}

/** An empty conversation: the brand mark, one line of welcome, its context, then the composer. */
export function ClioConversationWelcome({ children, context }: ClioConversationWelcomeProps) {
  useLingui();
  const conversationWidth = useConversationWidth();
  return (
    <section
      aria-label={t`${ph({ name: brand.name })} conversation welcome`}
      className={cn(conversationColumnClassName(conversationWidth), 'flex min-w-0 flex-col')}
    >
      <div className="flex flex-col items-center gap-2.5 pb-3 text-center text-muted-foreground">
        <BrandIcon className="size-[22px] text-primary" />
        <h3 className="font-heading text-welcome leading-6 font-medium text-foreground">
          {brand.workspace.greeting === 'What should we investigate?'
            ? t`What should we investigate?`
            : brand.workspace.greeting}
        </h3>
      </div>
      {context ? (
        <div
          data-slot="conversation-welcome-context"
          className="mb-3.5 flex max-w-full min-w-0 flex-wrap items-center justify-center gap-x-1.5 gap-y-1 whitespace-nowrap text-menu text-muted-foreground"
        >
          {context}
        </div>
      ) : null}
      <div className="w-full min-w-0">{children}</div>
    </section>
  );
}
