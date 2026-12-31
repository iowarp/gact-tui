import { useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { useBehaviorModes } from '@/hooks/use-behaviors';
import { MODE_LABELS } from '@/lib/behavior-modes';
import { PluginActivityWindow } from './plugin-activity';
import { SettingsGroupLabel, SettingsRow } from './settings-row';
import { plural, t } from '@lingui/core/macro';

/** What plugins do by themselves here, how much of it is watched or off, and what it did. */
export function BehaviorsSetting({ sessionId }: { sessionId: string }) {
  const [open, setOpen] = useState(false);
  const { groups, effective, loading, error } = useBehaviorModes(sessionId);
  const behaviors = groups.flatMap((group) => group.behaviors);
  if (loading || (!error && !behaviors.length)) return null;
  const quiet = behaviors.filter(({ mode }) => mode !== 'on').length;
  const note = error
    ? t`Could not be read: ${error.message}`
    : effective.conversation !== 'on'
      ? t`All of them: ${MODE_LABELS[effective.conversation]}`
      : quiet
        ? plural(quiet, {
            one: '# of them is on Watch or Off',
            other: '# of them are on Watch or Off',
          })
        : t`All of them act`;
  return (
    <>
      <SettingsGroupLabel>{t`Behaviors of plugins`}</SettingsGroupLabel>
      <SettingsRow
        description={t`A behavior is something a plugin does by itself: it can ask you, change, stop or add. Each can act, be only watched, or be off.`}
        inlineControl
        note={note}
        title={plural(behaviors.length, { one: '# behavior', other: '# behaviors' })}
      >
        <Button onClick={() => setOpen(true)} size="sm" type="button" variant="outline">
          {t`Plugin activity`}
        </Button>
      </SettingsRow>
      <PluginActivityWindow onOpenChange={setOpen} open={open} sessionId={sessionId} />
    </>
  );
}
