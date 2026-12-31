import { behaviorModes, type BehaviorMode } from '@clio/core/v3';
import type { ReactNode } from 'react';
import { usePluginNames } from '@/hooks/use-plugin-names';
import type { BehaviorModeControl } from '@/hooks/use-behaviors';
import { isAdministrators, MODE_LABELS, MODE_SENTENCES } from '@/lib/behavior-modes';
import { behaviorName } from '@/lib/plugin-card-text';
import { settingSourceText } from '@/lib/session-settings';
import { SegmentedControl } from './primitives/segmented-control';
import { StateView } from './primitives/state-view';
import { TechnicalDetails } from './technical-details';
import { plural, t } from '@lingui/core/macro';

const OPTIONS = behaviorModes.map((value) => ({ value, label: MODE_LABELS[value] }));

/** A few are read at once. */
const OPEN_AT_ONCE = 4;

/** The quieter of two modes counts. */
const QUIET: Record<BehaviorMode, number> = { on: 0, watch: 1, off: 2 };
const quieter = (one: BehaviorMode, other: BehaviorMode) =>
  QUIET[one] >= QUIET[other] ? one : other;

/**
 * On, Watch or Off for everything plugins do by themselves in a conversation, for one plugin,
 * and for one behavior. The quietest that covers a behavior is what it does.
 */
export function BehaviorModeList({
  control,
  runs,
}: {
  control: BehaviorModeControl;
  /** How often each behavior ran, by its id. */
  runs: Readonly<Record<string, number>>;
}) {
  const { nameOf } = usePluginNames();
  const { groups, own, effective, locked, pending, loading, error, refused, retry, set } = control;
  if (loading) {
    return <StateView kind="loading" size="row" title={t`Reading what its plugins do…`} />;
  }
  if (error) {
    return (
      <StateView
        action={{ label: t`Try again`, onClick: retry }}
        detail={error.message}
        kind="error"
        title={t`What its plugins do by themselves could not be read`}
      />
    );
  }
  if (!groups.length) {
    return (
      <p className="text-muted-foreground">
        {t`No plugin of this conversation does anything by itself.`}
      </p>
    );
  }
  const disabled = pending || Boolean(locked);
  const all = effective.conversation;
  // The service can keep them quieter than this conversation asks for.
  const byService = !locked && all !== own.conversation;
  return (
    <div className="grid min-w-0 gap-3" data-slot="behavior-modes">
      <div className="grid min-w-0 gap-1">
        <Row
          disabled={disabled}
          label={t`All of them`}
          mode={locked || byService ? all : own.conversation}
          onChange={(mode) => set({}, mode)}
          strong
        />
        <p className="text-muted-foreground">
          {behaviorModes.map((mode) => MODE_SENTENCES[mode]).join(' ')}
        </p>
        {locked ? <p className="text-muted-foreground">{settingSourceText(locked)}</p> : null}
        {byService ? (
          <p className="text-muted-foreground">
            {t`The service was started with this. It holds whatever is chosen here.`}
          </p>
        ) : null}
        {refused ? (
          <p className="text-destructive" role="alert">
            {t`It was not changed: ${refused.message}`}
          </p>
        ) : null}
      </div>
      <ul aria-label={t`Behaviors by plugin`} className="grid min-w-0 gap-3">
        {groups.map(({ plugin, behaviors }) => {
          const name = plugin ? nameOf(plugin) : t`From your own settings`;
          const chosen = own.plugins[plugin] ?? 'on';
          const covers = quieter(all, effective.plugins[plugin] ?? 'on');
          return (
            <li className="grid min-w-0 gap-1" data-slot="behavior-group" key={plugin || '$file'}>
              {plugin ? (
                <Row
                  disabled={disabled}
                  label={name}
                  mode={chosen}
                  onChange={(mode) => set({ plugin }, mode)}
                  strong
                  under={all}
                />
              ) : (
                <h3 className="font-medium">{name}</h3>
              )}
              <Behaviors
                count={behaviors.length}
                open={
                  behaviors.length <= OPEN_AT_ONCE ||
                  behaviors.some(({ id }) => (own.behaviors[id] ?? 'on') !== 'on')
                }
              >
                {behaviors.map((behavior) => {
                  const title = behaviorName({ title: behavior.title, name: behavior.id });
                  const count = runs[behavior.id] ?? 0;
                  return (
                    <li className="min-w-0" key={behavior.id}>
                      {isAdministrators(behavior) ? (
                        <p className="break-words">
                          {title}{' '}
                          <span className="text-muted-foreground">
                            {t`Your administrator's: it always acts.`}
                          </span>
                        </p>
                      ) : (
                        <Row
                          disabled={disabled}
                          label={title}
                          mode={own.behaviors[behavior.id] ?? 'on'}
                          note={
                            !behavior.enabled
                              ? t`Switched off in its file`
                              : count
                                ? t({
                                    message: `Ran ${count} times here`,
                                    comment: 'How often a behavior ran in this conversation',
                                  })
                                : t`Did not run here yet`
                          }
                          onChange={(mode) => set({ behavior: behavior.id }, mode)}
                          under={covers}
                        />
                      )}
                    </li>
                  );
                })}
              </Behaviors>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The behaviors of one plugin; a long list opens on demand. */
function Behaviors({
  count,
  open,
  children,
}: {
  count: number;
  open: boolean;
  children: ReactNode;
}) {
  const list = <ul className="grid min-w-0 gap-1.5 border-l pl-3">{children}</ul>;
  return open ? (
    list
  ) : (
    <TechnicalDetails title={plural(count, { one: '# behavior', other: '# behaviors' })}>
      {list}
    </TechnicalDetails>
  );
}

function Row({
  label,
  mode,
  onChange,
  disabled,
  under = 'on',
  note,
  strong = false,
}: {
  label: string;
  mode: BehaviorMode;
  onChange: (mode: BehaviorMode) => void;
  disabled: boolean;
  /** The mode of what holds it: a quieter one counts instead. */
  under?: BehaviorMode;
  note?: string;
  strong?: boolean;
}) {
  const overruled = QUIET[under] > QUIET[mode];
  const said = overruled
    ? under === 'off'
      ? t`Does not run: what is above it is Off`
      : t`Only watched: what is above it is on Watch`
    : note;
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <div className="min-w-0 flex-1 basis-40">
        <span className={strong ? 'font-medium break-words' : 'break-words'}>{label}</span>
        {said ? <span className="block text-xs text-muted-foreground">{said}</span> : null}
      </div>
      <SegmentedControl
        label={t`Mode of ${label}`}
        onValueChange={onChange}
        options={disabled ? OPTIONS.map((option) => ({ ...option, disabled })) : OPTIONS}
        radiogroup
        value={mode}
      />
    </div>
  );
}
