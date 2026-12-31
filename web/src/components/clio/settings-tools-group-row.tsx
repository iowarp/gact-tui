import type { ToolCallers, ToolPermission } from '@clio/core/v3';
import { ChevronDownIcon, ChevronRightIcon } from 'lucide-react';
import { memo, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { Button } from '@clio/view-kit/react/button';
import { AdjustIcon, MoreIcon, RetryIcon } from '@clio/view-kit/react/icon-vocabulary';
import { moveAcrossCells } from '@clio/view-kit/a2ui/settings-row-keys';
import { cn } from '@clio/view-kit/react/cn';
import {
  CALLERS_TEXT,
  PERMISSION_TEXT,
  callersChoice,
  permissionChoice,
} from './plugin-tool-settings-text';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { ChoicePicker, SummaryPicker } from '@clio/view-kit/react/option-picker';
import {
  CALLERS_ICON,
  COLUMNS,
  NARROW_ONLY,
  PERMISSION_ICON,
  WIDE,
} from './settings-tools-columns';
import { callersOptions, permissionOptions, type RowEditor } from './settings-tools-options';
import type { ToolTableSection } from './settings-tools-section';
import { ValueSummary } from '@clio/view-kit/a2ui/settings-tools-value-summary';
import { ph, plural, t } from '@lingui/core/macro';

function shared<T extends string>(values: T[]): T | 'mixed' {
  return values.length && values.every((value) => value === values[0]) ? values[0]! : 'mixed';
}

function bulkTitle(choice: string, label: string): string {
  if (choice === 'mixed')
    return t`Some tools differ from their default. Choose a value to set them all.`;
  if (choice === 'default') return t`Every tool uses its default. Choose a value to set them all.`;
  return t`Every tool is set to ${ph({ value: label })}. Choose Per tool to return each to its default.`;
}

const PER_TOOL = {
  value: 'default' as const,
  label: t`Per tool`,
  description: t`Each tool uses its own default.`,
  icon: AdjustIcon,
};

export const GroupRow = memo(function GroupRow({
  section,
  open,
  onToggle,
  editor,
  busy,
  index,
  measure,
}: {
  section: ToolTableSection;
  open: boolean;
  onToggle: (id: string) => void;
  editor: RowEditor;
  busy: boolean;
  index?: number;
  measure?: (element: Element | null) => void;
}) {
  const names = section.tools.map((tool) => tool.name);
  const permission = shared(section.tools.map(permissionChoice));
  const callers = shared(section.tools.map(callersChoice));
  const permissionLabel =
    permission === 'mixed'
      ? t`Mixed`
      : permission === 'default'
        ? t`Per tool`
        : PERMISSION_TEXT[permission].label;
  const callersLabel =
    callers === 'mixed'
      ? t`Mixed`
      : callers === 'default'
        ? t`Per tool`
        : CALLERS_TEXT[callers].label;
  const hasTools = names.length > 0;
  const meta =
    section.meta ??
    (section.count === undefined
      ? []
      : [plural(section.count, { one: '# tool', other: '# tools' })]);
  const changed = section.tools.some((tool) => tool.permission || tool.configured_callers);
  const permissionIcon =
    permission === 'mixed' || permission === 'default' ? AdjustIcon : PERMISSION_ICON[permission];
  const callersIcon =
    callers === 'mixed' || callers === 'default' ? AdjustIcon : CALLERS_ICON[callers];
  const choosePermission = (value: ToolPermission | 'default') =>
    editor.save({ tools: names, permission: value === 'default' ? null : value });
  const chooseCallers = (value: ToolCallers | 'default') =>
    editor.save({ tools: names, callers: value === 'default' ? null : value });
  const summary = hasTools && !section.notice;
  const technicalText = section.notice?.technical ?? section.technical;
  const [showTechnical, setShowTechnical] = useState(false);
  return (
    <div
      // Padding, not margin, above the group: a windowed table measures each row's box.
      className={cn(COLUMNS, 'group/group relative min-h-[2.875rem] pt-2.5 pb-1')}
      data-index={index}
      data-tool-group={section.id}
      onKeyDown={moveAcrossCells}
      ref={measure}
    >
      {hasTools ? (
        <button
          aria-expanded={open}
          aria-label={
            open
              ? t`Collapse ${ph({ group: section.title })}`
              : t`Expand ${ph({ group: section.title })}`
          }
          className="relative z-10 grid size-5 place-items-center rounded text-muted-foreground outline-none hover:bg-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring"
          onClick={() => onToggle(section.id)}
          type="button"
        >
          {open ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )}
        </button>
      ) : (
        <span aria-hidden="true" className="grid place-items-center text-faint">
          {section.reserveRows ? (
            <ChevronDownIcon className="size-3.5" />
          ) : (
            <ChevronRightIcon className="size-3.5" />
          )}
        </span>
      )}
      <span
        className={cn(
          'grid min-w-0 gap-0.5',
          section.notice && 'col-[2/-1] flex flex-wrap items-center justify-between gap-x-4 gap-y-1',
        )}
      >
        <span className="grid min-w-0 gap-0.5">
          <h3 className="truncate text-ui font-semibold text-foreground" data-hint={section.hint}>
            {section.title}
          </h3>
          {section.notice || meta.length || summary ? (
            <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
              {section.notice ? (
                <>
                  <StatusIndicator
                    className={cn(
                      'shrink-0 text-xs',
                      section.notice.tone === 'idle' && 'text-muted-foreground',
                    )}
                    label={section.notice.status}
                    tone={section.notice.tone}
                  />
                  {section.notice.text ? (
                    <span
                      className="min-w-0 truncate"
                      data-hint={section.notice.title ?? section.notice.text}
                    >
                      {section.notice.text}
                    </span>
                  ) : null}
                </>
              ) : (
                <>
                  {meta.map((part, index) => (
                    <span
                      className={cn(
                        // The count stays whole; a long server name gives way first.
                        index === 0 && meta.length > 1 ? 'max-w-full min-w-0 truncate' : 'shrink-0',
                      )}
                      key={part}
                    >
                      {part}
                    </span>
                  ))}
                  {section.technical ? (
                    <Button
                      aria-expanded={showTechnical}
                      className="h-auto shrink-0 px-1 py-0 text-xs text-muted-foreground"
                      onClick={() => setShowTechnical((current) => !current)}
                      size="xs"
                      variant="ghost"
                    >
                      {t`Technical details`}
                    </Button>
                  ) : null}
                </>
              )}
              {summary && permissionLabel === callersLabel ? (
                // Both settings read the same ("Per tool", "Mixed"): one summary, not a repeat.
                <ValueSummary
                  chosen={false}
                  className={NARROW_ONLY}
                  icon={permissionIcon}
                  isDefault={false}
                  label={permissionLabel}
                  title={t`Permission and callers: ${permissionLabel}`}
                />
              ) : summary ? (
                <>
                  <ValueSummary
                    chosen={permission !== 'mixed' && permission !== 'default'}
                    className={NARROW_ONLY}
                    icon={permissionIcon}
                    isDefault={false}
                    label={permissionLabel}
                    title={t`Permission: ${permissionLabel}`}
                  />
                  <ValueSummary
                    chosen={callers !== 'mixed' && callers !== 'default'}
                    className={NARROW_ONLY}
                    icon={callersIcon}
                    isDefault={false}
                    label={callersLabel}
                    title={t`Called by: ${callersLabel}`}
                  />
                </>
              ) : null}
            </span>
          ) : null}
        </span>
        {section.notice?.technical || section.notice?.action || section.notice?.retry ? (
          <span className="flex shrink-0 items-center gap-1.5">
            {section.notice?.technical ? (
              <Button
                aria-expanded={showTechnical}
                className="shrink-0 text-muted-foreground"
                onClick={() => setShowTechnical((current) => !current)}
                size="xs"
                variant="ghost"
              >
                {t`Technical details`}
              </Button>
            ) : null}
            {section.notice?.action ? (
              <Button
                className="shrink-0 rounded-[7px] border-input text-foreground"
                onClick={section.notice.action.onClick}
                size="xs"
                variant="outline"
              >
                {section.notice.action.label}
              </Button>
            ) : null}
            {section.notice?.retry ? (
              <Button
                className="shrink-0 rounded-[7px] border-input text-foreground"
                onClick={section.notice.retry}
                size="xs"
                variant="outline"
              >
                <RetryIcon aria-hidden="true" className="size-3.5" />
                {t`Retry`}
              </Button>
            ) : null}
          </span>
        ) : null}
        {showTechnical && technicalText ? (
          <pre className="w-full whitespace-pre-wrap break-words font-mono text-[11px] text-muted-foreground">
            {technicalText}
          </pre>
        ) : null}
      </span>
      {section.notice ? null : hasTools ? (
        <>
          <ChoicePicker<ToolPermission | 'default'>
            bulk
            chosen={permission !== 'mixed' && permission !== 'default'}
            className={WIDE}
            disabled={busy}
            icon={permissionIcon}
            label={permissionLabel}
            name={t`Permission: ${ph({ group: section.bulkLabel })}`}
            onChoose={choosePermission}
            options={[PER_TOOL, ...permissionOptions()]}
            search={t`Permission for ${ph({ group: section.bulkPhrase })}`}
            selected={permission === 'mixed' ? undefined : permission}
            title={bulkTitle(permission, permissionLabel)}
          />
          <ChoicePicker<ToolCallers | 'default'>
            bulk
            chosen={callers !== 'mixed' && callers !== 'default'}
            className={WIDE}
            disabled={busy}
            icon={callersIcon}
            label={callersLabel}
            name={t`Called by: ${ph({ group: section.bulkLabel })}`}
            onChoose={chooseCallers}
            options={[PER_TOOL, ...callersOptions()]}
            search={t`Called by for ${ph({ group: section.bulkPhrase })}`}
            selected={callers === 'mixed' ? undefined : callers}
            title={bulkTitle(callers, callersLabel)}
          />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton
                className="invisible group-hover/group:visible focus-visible:visible data-[state=open]:visible @max-[32rem]/tools:hidden"
                icon={<MoreIcon />}
                label={t`More for ${ph({ group: section.bulkPhrase })}`}
              />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              <DropdownMenuItem
                disabled={busy || !changed}
                onSelect={() => editor.save({ tools: names, permission: null, callers: null })}
              >
                {t`Reset all to defaults`}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <SummaryPicker
            actions={[
              {
                label: t`Reset all to defaults`,
                disabled: busy || !changed,
                onSelect: () => editor.save({ tools: names, permission: null, callers: null }),
              },
            ]}
            className={NARROW_ONLY}
            disabled={busy}
            groups={[
              {
                heading: t`Permission`,
                options: [PER_TOOL, ...permissionOptions()],
                selected: permission === 'mixed' ? undefined : permission,
                onChoose: (value) => choosePermission(value as ToolPermission | 'default'),
              },
              {
                heading: t`Called by`,
                options: [PER_TOOL, ...callersOptions()],
                selected: callers === 'mixed' ? undefined : callers,
                onChoose: (value) => chooseCallers(value as ToolCallers | 'default'),
              },
            ]}
            name={t`Permission and callers: ${ph({ group: section.bulkLabel })}`}
            search={t`Choices for ${ph({ group: section.bulkPhrase })}`}
          />
        </>
      ) : null}
    </div>
  );
});
