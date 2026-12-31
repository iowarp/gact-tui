import { useEffect, useState } from 'react';
import type { ViewOpening } from '@clio/core/v3';
import { Button } from '@clio/view-kit/react/button';
import { RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { StateView } from '@clio/view-kit/react/state-view';
import { unsavedOf } from './unsaved';
import { useUnsavedQuestion } from './unsaved-question';
import { ph, t } from '@lingui/core/macro';

/** How long the line that says a view was updated stays. */
const SAID_MS = 6_000;

const nameOf = ({ plugin_title, title }: ViewOpening) => plugin_title || title;

/**
 * Above a view that is still the one from before, because the person has edits in it that are not
 * saved: why, and the way on. It goes by itself once they are saved.
 */
export function ViewKept({
  onReplace,
  opening,
  why,
}: {
  onReplace: () => void;
  opening: ViewOpening;
  why: 'updated' | 'ended';
}) {
  const { leave, question } = useUnsavedQuestion();
  const name = nameOf(opening);
  const file = opening.file?.name ?? opening.title;
  return (
    <div
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-card px-3 py-1.5 text-xs text-foreground"
      data-slot="view-kept"
      role="status"
    >
      <span className="flex min-w-56 flex-1 items-start gap-2">
        <RefreshIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        {why === 'updated'
          ? t`${ph({ name })} was updated. Your changes to ${ph({ file })} are not saved: the new version opens once you save them.`
          : t`The connection of this view ended, and it cannot save your changes to ${ph({ file })} any more. Copy what you need, then open it again.`}
      </span>
      <Button
        onClick={() => leave([unsavedOf(opening.id) ?? file], onReplace)}
        size="xs"
        variant="outline"
      >
        {why === 'updated' ? t`Open the new version` : t`Open again`}
      </Button>
      {question}
    </div>
  );
}

/**
 * In the place of a view whose plugin is not used any more, or not until the person trusts its new
 * version. The page behind it holds edits that are not saved, so it is there for when the plugin is.
 */
export function ViewOff({
  detail,
  onElsewhere,
  opening,
}: {
  detail: string;
  onElsewhere?: () => void;
  opening: ViewOpening;
}) {
  const { leave, question } = useUnsavedQuestion();
  const file = opening.file?.name ?? opening.title;
  const kept = t`Your changes to ${ph({ file })} are not saved. They are here again if you turn the plugin on before you leave this view.`;
  return (
    <div className="absolute inset-0 z-10 bg-background" data-slot="view-off">
      <StateView
        detail={`${detail} ${kept}`}
        kind="unavailable"
        size="viewer"
        title={t`${ph({ title: opening.title })} is not available`}
      >
        {onElsewhere ? (
          <Button
            className="rounded-[7px] border-input text-foreground"
            onClick={() => leave([unsavedOf(opening.id) ?? file], onElsewhere)}
            size="xs"
            variant="outline"
          >
            {t`Open without it`}
          </Button>
        ) : null}
      </StateView>
      {question}
    </div>
  );
}

/** Over a view that took the new version of its plugin: that it did. It goes by itself. */
export function ViewUpdated({ opening }: { opening: ViewOpening }) {
  const [said, setSaid] = useState(true);
  useEffect(() => {
    const timer = window.setTimeout(() => setSaid(false), SAID_MS);
    return () => window.clearTimeout(timer);
  }, []);
  if (!said) return null;
  const name = nameOf(opening);
  return (
    <div
      className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center px-3"
      data-slot="view-updated"
      role="status"
    >
      <span className="rounded-md border border-border bg-popover px-2.5 py-1 text-xs text-popover-foreground shadow-sm">
        {t`${ph({ name })} was updated`}
      </span>
    </div>
  );
}
