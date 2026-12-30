import type { ReactNode } from 'react';
import { useState } from 'react';
import { ExternalLinkIcon, NetworkIcon } from 'lucide-react';
import type { ViewHostRequested, ViewOpening } from '@clio/core/v3';
import { Button } from '@/components/ui/button';
import { openLink } from '@/lib/open-link';
import { hostNeedsHttpsText, hostPlaceText } from './host-question';
import type { LinkQuestion } from './page-session';
import { ph, t } from '@lingui/core/macro';

/**
 * What a page needs the person's word for, above the page and outside it: the page cannot draw
 * here, and moving the frame down does not load it again.
 */
function ViewAsk({
  icon,
  title,
  detail,
  children,
}: {
  icon: ReactNode;
  title: string;
  detail: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      aria-label={title}
      className="flex shrink-0 flex-wrap items-start gap-x-4 gap-y-2 border-b border-border bg-card px-3 py-2.5"
      data-slot="view-ask"
      role="group"
    >
      <div className="flex min-w-56 flex-1 items-start gap-2" role="status">
        <span aria-hidden="true" className="mt-0.5 text-question [&_svg]:size-3.5">
          {icon}
        </span>
        <div className="min-w-0 space-y-0.5">
          <p className="text-menu font-medium break-words text-foreground">{title}</p>
          <div className="text-xs text-muted-foreground">{detail}</div>
        </div>
      </div>
      <div className="flex shrink-0 gap-1.5">{children}</div>
    </div>
  );
}

/** A host the page tried to reach and its plugin does not list. */
export function HostAsk({
  question,
  onAnswer,
}: {
  question: ViewHostRequested;
  onAnswer: (asked: ViewHostRequested, allow: boolean) => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState('');
  const { host } = question;
  const plugin = question.plugin_title || question.plugin;
  const answer = (allow: boolean) => {
    setPending(true);
    setFailure('');
    onAnswer(question, allow).catch((error: unknown) => {
      setPending(false);
      setFailure(error instanceof Error ? error.message : String(error));
    });
  };
  return (
    <ViewAsk
      detail={
        <>
          <p>
            {t`${ph({ view: question.title })} tried to connect to it, and the plugin does not list it.`}{' '}
            {hostPlaceText(question.place)}
          </p>
          {question.needs_https ? <p>{hostNeedsHttpsText()}</p> : null}
          <p>{t`Your answer holds for the whole plugin. Allowing loads the view again.`}</p>
          {failure ? (
            <p className="text-destructive" role="alert">
              {failure}
            </p>
          ) : null}
        </>
      }
      icon={<NetworkIcon />}
      title={t`Let ${ph({ plugin })} connect to ${ph({ host })}?`}
    >
      <Button disabled={pending} onClick={() => answer(false)} size="xs" variant="outline">
        {t`Don't allow`}
      </Button>
      <Button disabled={pending} onClick={() => answer(true)} size="xs">
        {t`Allow`}
      </Button>
    </ViewAsk>
  );
}

/** An address the page wants opened: shown whole, and opened by the person's click alone. */
export function LinkAsk({ opening, question }: { opening: ViewOpening; question: LinkQuestion }) {
  const { url, answer } = question;
  return (
    <ViewAsk
      detail={<p className="font-mono text-meta break-all">{url}</p>}
      icon={<ExternalLinkIcon />}
      title={t`${ph({ plugin: opening.plugin_title || opening.title })} wants to open a link`}
    >
      <Button onClick={() => answer(false)} size="xs" variant="outline">
        {t`Not now`}
      </Button>
      <Button
        onClick={() => {
          openLink(url);
          answer(true);
        }}
        size="xs"
      >
        {t`Open`}
      </Button>
    </ViewAsk>
  );
}
