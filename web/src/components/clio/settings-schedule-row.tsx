import type { ScheduledTurn } from '@clio/core/v3';
import { Clock3Icon, PauseIcon, PlayIcon, ZapIcon } from 'lucide-react';
import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Switch } from '@/components/ui/switch';
import { DeleteIcon, EditIcon, MoreIcon } from '@/lib/icon-vocabulary';
import { IconButton, NamedTooltip } from './primitives/icon-button';
import { ItemRow, ItemRowTrigger } from './primitives/item-row';
import { ShortcutKeys } from './primitives/key-chip';
import { JumpLabel, menuAcceleratorKeyDown } from './primitives/menu-row';
import { StatusIndicator } from './primitives/status-indicator';
import { MetaGap, ScheduleWords } from './settings-schedule-fields';
import { formatDateTime, scheduleStatus } from './settings-schedule-time';
import { ph, plural, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';

const STATUS_WIDTH = 158;
const ACTIONS_WIDTH = 84;
const COMPACT_ACTIONS_WIDTH = 32;
const SWITCH_SLOT_WIDTH = 40;
const CONFIRM_BUTTON = 'h-[1.625rem] px-2.5 text-xs';

/** The facts a row has no room for, shown at the top of its ⋯ menu. */
function scheduleDetails(schedule: ScheduledTurn, serviceTimezone: string) {
  const timezone = schedule.timezone || serviceTimezone;
  const next = schedule.next_fire_at || schedule.run_at;
  const lines = [
    next
      ? t`Next run ${ph({ time: formatDateTime(next, timezone) })}, ${timezone}`
      : t`Next run not scheduled`,
  ];
  if (schedule.fire_count) {
    const count = schedule.fire_count;
    lines.push(
      schedule.last_fired_at
        ? plural(count, {
            one: `Completed # run, last ${ph({ last: formatDateTime(schedule.last_fired_at, timezone) })}`,
            other: `Completed # runs, last ${ph({ last: formatDateTime(schedule.last_fired_at, timezone) })}`,
          })
        : plural(count, { one: 'Completed # run', other: 'Completed # runs' }),
    );
  }
  lines.push(
    schedule.overlap_policy === 'skip'
      ? t`Skips a run while the last is still going`
      : t`Queues a run while the last is still going`,
  );
  if (schedule.recurring && schedule.cron) lines.push(t`Expression ${ph({ cron: schedule.cron })}`);
  return lines;
}

/** One scheduled instruction (D): clock, instruction, timing and next run, on/off switch, menu. */
export const ScheduleRow = memo(function ScheduleRow({
  schedule,
  place,
  serviceTimezone,
  busy,
  compact = false,
  onSelect,
  onRunNow,
  onToggle,
  onEdit,
  onDelete,
}: {
  schedule: ScheduledTurn;
  /** Where it runs: the session's workspace or conversation name. */
  place: string;
  serviceTimezone: string;
  busy: boolean;
  /** Compact workbench layout: omits the wide status column and folds actions into the ⋯ menu. */
  compact?: boolean;
  onSelect?: (schedule: ScheduledTurn) => void;
  onRunNow?: (schedule: ScheduledTurn) => void;
  /** Absent when the service cannot pause or replace this schedule. */
  onToggle?: (schedule: ScheduledTurn) => void;
  onEdit?: (schedule: ScheduledTurn) => void;
  onDelete: (schedule: ScheduledTurn) => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (confirming) keepRef.current?.focus();
  }, [confirming]);
  const status = scheduleStatus(schedule);
  const timezone = schedule.timezone || serviceTimezone;
  const nextFire = schedule.enabled ? schedule.next_fire_at || schedule.run_at : undefined;
  const keep = () => {
    setConfirming(false);
    rowRef.current?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) {
      if (confirming && event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        keep();
      }
      return;
    }
    if (event.key === 'Enter' && (onSelect || onEdit)) {
      event.preventDefault();
      if (onSelect) onSelect(schedule);
      else onEdit?.(schedule);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      setConfirming(true);
    } else if ((event.key === 'F10' && event.shiftKey) || event.key === 'ContextMenu') {
      event.preventDefault();
      setMenuOpen(true);
    }
  };
  const nextLabel =
    nextFire && schedule.recurring
      ? t`Next ${ph({ time: formatDateTime(nextFire, timezone) })}`
      : !schedule.enabled
        ? t`Paused`
        : '';
  const meta = compact ? (
    <span className="flex min-w-0 flex-col gap-0.5">
      <span className="min-w-0 truncate">
        {place}
        {place ? <MetaGap /> : null}
        <ScheduleWords schedule={schedule} />
      </span>
      {nextLabel ? <span className="min-w-0 truncate">{nextLabel}</span> : null}
    </span>
  ) : (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
      {place ? <span className="min-w-0 break-words">{place}</span> : null}
      <span className="shrink-0">
        <ScheduleWords schedule={schedule} />
      </span>
      {nextLabel ? <span className="shrink-0 whitespace-nowrap">{nextLabel}</span> : null}
    </span>
  );
  const pauseLabel = schedule.enabled ? t`Pause` : t`Resume`;
  const titleNode = onSelect ? (
    <ItemRowTrigger onClick={() => onSelect(schedule)}>{schedule.question}</ItemRowTrigger>
  ) : (
    <span>{schedule.question}</span>
  );
  if (confirming)
    return (
      <ItemRow
        aria-label={schedule.question}
        confirm={
          <>
            <span
              className="shrink-0 text-menu text-destructive"
              role="alert"
              data-hint={t`Future runs are removed. Completed work stays in the conversation history.`}
            >
              {t`Delete this automation?`}
            </span>
            {/* At phone width the question keeps its words and the button drops "schedule". */}
            <Button
              aria-label={t`Keep automation`}
              className={CONFIRM_BUTTON}
              onClick={keep}
              ref={keepRef}
              size="sm"
              variant="ghost"
            >
              <span>
                <Trans>
                  Keep<span className="@max-sm:hidden"> schedule</span>
                </Trans>
              </span>
            </Button>
            <Button
              className={CONFIRM_BUTTON}
              disabled={busy}
              onClick={() => onDelete(schedule)}
              size="sm"
              variant="destructive"
            >
              {t`Delete`}
            </Button>
          </>
        }
        data-escape-scope=""
        icon={<Clock3Icon />}
        meta={meta}
        onKeyDown={onKeyDown}
        ref={rowRef}
        role="group"
        // Focusable so Keep can hand focus back to the row before it re-renders.
        tabIndex={-1}
        title={<span>{schedule.question}</span>}
      />
    );
  return (
    <ItemRow
      actions={
        <>
          {!compact ? (
            <>
              {onEdit ? (
                <IconButton
                  icon={<EditIcon />}
                  label={t`Edit`}
                  onClick={() => onEdit(schedule)}
                  size="sm"
                />
              ) : null}
              <IconButton
                icon={<DeleteIcon />}
                label={t`Delete`}
                onClick={() => setConfirming(true)}
                size="sm"
              />
            </>
          ) : null}
          <DropdownMenu modal={false} onOpenChange={setMenuOpen} open={menuOpen}>
            {/* The tooltip wraps the trigger so the menu's trigger props reach the button. */}
            <NamedTooltip label={t`Actions for ${ph({ name: schedule.question })}`}>
              <DropdownMenuTrigger asChild>
                <IconButton
                  icon={<MoreIcon />}
                  label={t`Actions for ${ph({ name: schedule.question })}`}
                  size="sm"
                  tooltip={false}
                />
              </DropdownMenuTrigger>
            </NamedTooltip>
            <DropdownMenuContent
              align="end"
              className="max-w-80"
              onKeyDown={menuAcceleratorKeyDown}
            >
              <DropdownMenuLabel className="grid gap-0.5 font-normal">
                {scheduleDetails(schedule, serviceTimezone).map((line) => (
                  <span className="truncate" key={line}>
                    {line}
                  </span>
                ))}
                {status.detail ? <span className="truncate">{status.detail}</span> : null}
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {onRunNow ? (
                <DropdownMenuItem
                  data-accelerator="R"
                  disabled={busy}
                  onSelect={() => onRunNow(schedule)}
                >
                  <ZapIcon aria-hidden="true" />
                  <JumpLabel label={t`Run now`} letter="R" />
                </DropdownMenuItem>
              ) : null}
              {onToggle ? (
                <DropdownMenuItem
                  data-accelerator={pauseLabel[0]}
                  disabled={busy}
                  onSelect={() => onToggle(schedule)}
                >
                  {schedule.enabled ? (
                    <PauseIcon aria-hidden="true" />
                  ) : (
                    <PlayIcon aria-hidden="true" />
                  )}
                  <JumpLabel label={pauseLabel} letter={pauseLabel[0]} />
                </DropdownMenuItem>
              ) : null}
              {onEdit ? (
                <DropdownMenuItem data-accelerator="E" onSelect={() => onEdit(schedule)}>
                  <EditIcon aria-hidden="true" />
                  <JumpLabel label={t`Edit`} letter="E" />
                  {!onSelect ? (
                    <DropdownMenuShortcut>
                      <ShortcutKeys keys={['Enter']} variant="menu" />
                    </DropdownMenuShortcut>
                  ) : null}
                </DropdownMenuItem>
              ) : null}
              {onRunNow || onToggle || onEdit ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem data-accelerator="D" onSelect={() => setConfirming(true)}>
                <DeleteIcon aria-hidden="true" />
                <JumpLabel label={t`Delete`} letter="D" />
                <DropdownMenuShortcut>
                  <ShortcutKeys keys={['Delete']} mac={['Backspace']} variant="menu" />
                </DropdownMenuShortcut>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
      actionsVisible={compact || menuOpen}
      actionsWidth={compact ? COMPACT_ACTIONS_WIDTH : ACTIONS_WIDTH}
      aria-label={schedule.question}
      icon={<Clock3Icon />}
      meta={meta}
      onKeyDown={onKeyDown}
      ref={rowRef}
      role="group"
      slot={
        onToggle ? (
          <NamedTooltip label={pauseLabel}>
            <span className="inline-flex items-center">
              <Switch
                aria-label={pauseLabel}
                checked={schedule.enabled}
                className="cursor-pointer"
                disabled={busy}
                onCheckedChange={() => onToggle(schedule)}
                size="sm"
              />
            </span>
          </NamedTooltip>
        ) : undefined
      }
      slotWidth={SWITCH_SLOT_WIDTH}
      status={
        compact ? undefined : (
          <span className="flex min-w-0" data-hint={status.detail || undefined}>
            <StatusIndicator label={status.label} tone={status.tone} />
          </span>
        )
      }
      statusWidth={compact ? 0 : STATUS_WIDTH}
      tabIndex={0}
      title={titleNode}
      wrapMeta
    />
  );
});
