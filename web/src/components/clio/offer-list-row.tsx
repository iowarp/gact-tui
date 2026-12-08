import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useOfferList } from '@/hooks/use-offer-list';
import { vocab } from '@/lib/brand-vocabulary';
import { ConfigureIcon } from '@/lib/icon-vocabulary';
import { NARROW_HIDDEN } from '@/lib/settings-fold';
import { cn } from '@/lib/utils';
import { InfoTip } from './info-tip';
import { OfferListDialog } from './offer-list-dialog';
import { IconButton } from './primitives/icon-button';
import { plural, t } from '@lingui/core/macro';

/** "Plugins the agent can offer · N brought in", opening the list to choose from. */
export function OfferListRow() {
  const list = useOfferList();
  const [open, setOpen] = useState(false);
  const { agent } = vocab;
  const count = list.data?.listed_count ?? 0;
  const title = t`Plugins ${agent} can offer`;
  const note = list.error
    ? t`The list couldn’t be loaded.`
    : list.data?.customized
      ? plural(count, {
          one: '# brought in, chosen by you',
          other: '# brought in, chosen by you',
        })
      : list.data
        ? plural(count, { one: '# brought in', other: '# brought in' })
        : t`Loading…`;
  return (
    <div
      className="mt-3 mb-3 flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border/70 py-1.5"
      data-slot="offer-list-row"
    >
      <div className="min-w-0">
        <div className="flex min-w-0 items-center gap-1.5">
          <h2
            className="min-w-0 text-ui leading-snug font-normal text-pretty break-words [word-break:auto-phrase] [line-break:strict]"
            data-slot="settings-label"
            title={title}
          >
            {title}
          </h2>
          <InfoTip className={cn('text-faint', NARROW_HIDDEN)} label={t`About ${title}`}>
            {t`Which plugins and connectors ${agent} is told about, so it can offer one a conversation does not have.`}
          </InfoTip>
        </div>
        <div
          className={cn(
            'mt-0.5 text-label text-pretty text-muted-foreground [overflow-wrap:anywhere]',
            NARROW_HIDDEN,
          )}
          data-slot="settings-note"
        >
          {note}
        </div>
      </div>
      <Button
        className="shrink-0"
        disabled={!list.data}
        onClick={() => setOpen(true)}
        size="sm"
        title={list.error?.message}
        variant="outline"
      >
        {t`Choose…`}
      </Button>
      {open && list.data ? (
        <OfferListDialog list={list.data} onOpenChange={setOpen} open={open} />
      ) : null}
    </div>
  );
}

/** The reminder that carries the list (`clio.reminder.session_facts_plugins`). */
export const OFFER_LIST_REMINDER = 'clio.reminder.session_facts_plugins';

/** On that reminder's row: choose which entries it names. */
export function OfferListReminderAction() {
  const list = useOfferList();
  const [open, setOpen] = useState(false);
  const { agent } = vocab;
  return (
    <>
      <IconButton
        disabled={!list.data}
        icon={<ConfigureIcon />}
        label={t`Choose the plugins ${agent} can offer`}
        onClick={() => setOpen(true)}
      />
      {open && list.data ? (
        <OfferListDialog list={list.data} onOpenChange={setOpen} open={open} />
      ) : null}
    </>
  );
}
