import type { PromptBasis } from '@clio/core/v3';
import { SyringeIcon } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@clio/view-kit/react/alert';
import { Button } from '@clio/view-kit/react/button';
import { t } from '@lingui/core/macro';

/**
 * A plugin change applied as an injection: the agent was told, but its system
 * prompt still carries the plugins it had before. The next compaction joins
 * the change to the prompt; Compact now runs that compaction.
 */
export function PluginChangePendingNotice({
  basis,
  compacting,
  onCompact,
  nameOf = (id) => id,
}: {
  basis: PromptBasis;
  compacting: boolean;
  /** How the person reads an id: a connector by its name, never `connector-<id>` (PL-D1). */
  nameOf?: (id: string) => string;
  /** Absent when the conversation cannot be changed from here (a defined subagent). */
  onCompact?: () => void;
}) {
  return (
    <Alert aria-label={t`Plugin changes waiting for compaction`} role="region">
      <SyringeIcon aria-hidden="true" />
      <AlertTitle>{t`Sent to the agent as an injection`}</AlertTitle>
      <AlertDescription className="grid gap-1.5">
        <p className="mb-0!">
          {t`These changes were sent as an injection. They join the system prompt at the next compaction.`}
        </p>
        <dl className="grid gap-0.5 text-xs">
          {basis.added.length ? (
            <div className="flex flex-wrap gap-x-1.5">
              <dt className="font-medium text-foreground">{t`Added`}</dt>
              <dd>{basis.added.map(nameOf).join(', ')}</dd>
            </div>
          ) : null}
          {basis.removed.length ? (
            <div className="flex flex-wrap gap-x-1.5">
              <dt className="font-medium text-foreground">{t`Removed`}</dt>
              <dd>{basis.removed.map(nameOf).join(', ')}</dd>
            </div>
          ) : null}
        </dl>
        {onCompact ? (
          <div>
            <Button disabled={compacting} onClick={onCompact} size="xs" variant="outline">
              {compacting ? t`Compacting…` : t`Compact now`}
            </Button>
          </div>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
