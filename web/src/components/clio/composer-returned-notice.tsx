import { Button } from '@clio/view-kit/react/button';
import { RemoveIcon } from '@clio/view-kit/react/icon-vocabulary';
import { t } from '@lingui/core/macro';

/** What did not come back with a prompt as it was, one sentence each, until it is put away. */
export function ComposerReturnedNotice({
  onDismiss,
  problems,
}: {
  onDismiss: () => void;
  problems: readonly string[];
}) {
  return (
    // Always mounted, so a screen reader hears the lines that appear in it.
    <div className="w-full not-empty:pb-1.5" role="status">
      {problems.length ? (
        <div
          className="flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2"
          data-slot="returned-prompt-notice"
        >
          <ul className="min-w-0 flex-1 space-y-1 py-0.5 text-meta text-muted-foreground">
            {problems.map((problem) => (
              <li className="[overflow-wrap:anywhere]" key={problem}>
                {problem}
              </li>
            ))}
          </ul>
          <Button
            aria-label={t`Put this notice away`}
            onClick={onDismiss}
            size="icon-xs"
            type="button"
            variant="ghost"
          >
            <RemoveIcon aria-hidden="true" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
