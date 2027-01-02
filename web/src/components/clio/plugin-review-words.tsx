import type { PluginQuestion, PluginQuestionReview, PluginUnreadPackage } from '@clio/core/v3';
import { BotIcon, Maximize2Icon } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Spinner } from '@clio/view-kit/react/spinner';
import { useNow } from '@/hooks/use-now';
import { vocab } from '@/lib/brand-vocabulary';
import { formatDuration } from '@clio/view-kit/react/format';
import { formatList } from '@clio/view-kit/react/locale-format';
import { pluginOrigin, pluginTitle } from '@/lib/plugin-question';
import { GroundedMessageResponse } from './grounded-message-response';
import { PluginWindow } from './plugin-window';
import { ph, t } from '@lingui/core/macro';

const { agent } = vocab;

/**
 * What the model says of the plugin's code, as it arrives: its words, and the decision still the
 * person's. A long one is read in a window, where the question can be answered too.
 */
export function PluginReviewWords({
  question,
  error,
  starting,
  onStart,
  footer,
}: {
  question: PluginQuestion;
  error: Error | null;
  starting: boolean;
  onStart: () => void;
  /** The answers, for the window. */
  footer: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { review } = question;
  const running = starting || review?.state === 'running';
  const failed = error?.message ?? (review?.state === 'failed' ? review.error : '');
  if (!running && failed) {
    return (
      <div className="grid gap-1" role="alert">
        <p className="text-destructive">{t`The review did not finish.`}</p>
        <p className="[overflow-wrap:anywhere]">{failed}</p>
        <Button
          className="justify-self-start"
          onClick={onStart}
          size="xs"
          type="button"
          variant="outline"
        >
          {t`Try again`}
        </Button>
      </div>
    );
  }
  const text = starting ? '' : (review?.text ?? '');
  const unread = <Unread confined={question.can_confine} packages={review?.unread ?? []} />;
  const reading = running ? <Reading since={starting ? '' : (review?.started_at ?? '')} /> : null;
  if (!review || !text)
    return (
      <>
        {reading}
        {unread}
      </>
    );
  const plugin = pluginTitle(question);
  const words = <Words review={review} />;
  return (
    <section
      aria-label={t`Review`}
      className="grid min-w-0 gap-1.5 border-l-2 border-border pl-3"
      data-slot="plugin-review-words"
    >
      {reading}
      {unread}
      {words}
      <Button
        className="justify-self-start"
        onClick={() => setOpen(true)}
        size="xs"
        type="button"
        variant="outline"
      >
        <Maximize2Icon aria-hidden="true" />
        {t`Open in a window`}
      </Button>
      <PluginWindow
        description={pluginOrigin(question)}
        footer={footer}
        onOpenChange={setOpen}
        open={open}
        title={t`${agent}’s review of ${plugin}`}
      >
        {reading}
        {unread}
        {words}
      </PluginWindow>
    </section>
  );
}

/** The packages nobody read, and what their code can do: CLIO's own words, beside the model's. */
function Unread({
  confined,
  packages,
}: {
  /** Without a sandbox, the plugin's code runs with the person's own access. */
  confined: boolean;
  packages: readonly PluginUnreadPackage[];
}) {
  if (!packages.length) return null;
  const npm = packages.filter(({ kind }) => kind === 'npm');
  // One that no file names is there for something CLIO cannot see: either place is possible.
  const nowhere = npm.some(({ pages, programs }) => !pages.length && !programs.length);
  const inPages = nowhere || npm.some(({ pages }) => pages.length);
  const inPrograms = nowhere || npm.some(({ programs }) => programs.length);
  return (
    <div className="grid gap-1" data-slot="plugin-review-unread">
      <p className="font-medium">{t`The code of these packages was not read:`}</p>
      <ul className="grid gap-0.5">
        {packages.map((row) => (
          <li className="[overflow-wrap:anywhere]" key={`${row.kind} ${row.package}`}>
            {unreadSentence(row)}
          </li>
        ))}
      </ul>
      {inPages ? (
        <p>{t`In a page, a package reads what the page shows and the data the page asks for, and reaches the sites this card lists.`}</p>
      ) : null}
      {inPrograms || npm.length < packages.length ? (
        <p>
          {confined
            ? t`In a program or a tool, a package does what the plugin’s sandbox allows: it reads most of your files but not your keys, and writes in the conversation’s folder.`
            : t`In a program or a tool, a package can do what you can: this computer cannot confine the plugin’s code.`}
        </p>
      ) : null}
    </div>
  );
}

function unreadSentence({ kind, package: name, pages, programs }: PluginUnreadPackage): string {
  const files = formatList([...pages, ...programs]);
  if (kind !== 'npm') return t`${ph({ name })}, from Python’s package index`;
  return files
    ? t`${ph({ name })}, from npm, used in ${ph({ files })}`
    : t`${ph({ name })}, from npm`;
}

/** It is read now, and for how long; the time is not read out each second. */
function Reading({ since }: { since: string }) {
  const now = useNow(true);
  const started = Date.parse(since);
  const elapsed = Number.isNaN(started) ? 0 : Math.max(0, now - started);
  return (
    <p className="flex items-start gap-2 text-muted-foreground">
      <span aria-hidden="true" className="flex h-[1lh] shrink-0 items-center">
        <Spinner />
      </span>
      <span className="min-w-0">
        <span role="status">{t`${agent} is reading its code. You can decide without waiting.`}</span>{' '}
        <span className="tabular-nums">{t`${formatDuration(elapsed, 'wall')} so far.`}</span>
      </span>
    </p>
  );
}

function Words({ review: { model, state, text } }: { review: PluginQuestionReview }) {
  return (
    <>
      <p className="flex items-start gap-2 text-muted-foreground">
        <span aria-hidden="true" className="flex h-[1lh] shrink-0 items-center">
          <BotIcon className="size-4" />
        </span>
        <span className="min-w-0">
          {model
            ? t`The words of the model ${model}, which read its code. It can be wrong. The decision is yours.`
            : t`The words of the model that read its code. It can be wrong. The decision is yours.`}
        </span>
      </p>
      <GroundedMessageResponse
        // The model's headings stay below the card's own.
        className="text-menu [&_:is(h1,h2,h3,h4)]:text-menu [&_:is(h1,h2,h3,h4)]:leading-5"
        mode={state === 'running' ? 'streaming' : 'static'}
      >
        {text}
      </GroundedMessageResponse>
    </>
  );
}
