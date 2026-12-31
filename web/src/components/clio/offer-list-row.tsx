import { useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { useOfferList } from '@/hooks/use-offer-list';
import { ConfigureIcon } from '@clio/view-kit/react/icon-vocabulary';
import { OfferListDialog } from './offer-list-dialog';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { SettingsRow } from './settings-row';
import { plural, t } from '@lingui/core/macro';

/** Settings row for choosing which installed plugins and connectors can be suggested. */
export function OfferListRow() {
  const list = useOfferList();
  const [open, setOpen] = useState(false);
  const count = list.data?.listed_count ?? 0;
  const note = list.error
    ? t`The list couldn’t be loaded.`
    : list.data?.customized
      ? plural(count, {
          one: '# available to suggest, chosen by you',
          other: '# available to suggest, chosen by you',
        })
      : list.data
        ? plural(count, { one: '# available to suggest', other: '# available to suggest' })
        : t`Loading…`;
  return (
    <div className="mb-3" data-slot="offer-list-row">
      <SettingsRow
        description={t`Which installed plugins and connectors can be suggested when a conversation needs them.`}
        note={note}
        title={t`Suggested plugins`}
      >
        <Button
          className="shrink-0"
          disabled={!list.data}
          onClick={() => setOpen(true)}
          size="sm"
          data-hint={list.error?.message}
          variant="outline"
        >
          {t`Choose…`}
        </Button>
      </SettingsRow>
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
  return (
    <>
      <IconButton
        disabled={!list.data}
        icon={<ConfigureIcon />}
        label={t`Choose suggested plugins`}
        onClick={() => setOpen(true)}
      />
      {open && list.data ? (
        <OfferListDialog list={list.data} onOpenChange={setOpen} open={open} />
      ) : null}
    </>
  );
}
