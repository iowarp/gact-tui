import type { ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import { cn } from '@clio/view-kit/react/cn';
import { CALLERS_TEXT, modeLabel } from './plugin-tool-settings-text';
import { CALLERS, CALLERS_ICON, COLUMNS } from './settings-tools-columns';
import { ValueMark } from '@clio/view-kit/react/option-picker';
import { ph, t } from '@lingui/core/macro';

const COLUMN_HELP = {
  tool: t`The tool, what it does, and any exception to its permission in the mode chosen above.`,
};

function IoHelp() {
  const rows: [ReactNode, string, string][] = CALLERS.map(
    (value) =>
      [
        <ValueMark icon={CALLERS_ICON[value]} isDefault={false} key={value} />,
        CALLERS_TEXT[value].label,
        CALLERS_TEXT[value].detail,
      ] as [ReactNode, string, string],
  );
  return (
    <span className="grid gap-1.5 py-0.5">
      <b className="font-medium">{t`Programmatic tool calling: who calls the tool`}</b>
      {rows.map(([mark, label, detail]) => (
        <span className="grid grid-cols-[16px_3.25rem_max-content] items-center gap-2" key={label}>
          {mark}
          <span>{label}</span>
          <span className="opacity-80">{detail}</span>
        </span>
      ))}
      <span className="text-xs opacity-80">
        {t`Muted values use the plugin default. Choose a value to override it.`}
      </span>
    </span>
  );
}

function ColumnTitle({ title, help }: { title: string; help: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className="min-w-0 cursor-help truncate underline decoration-faint decoration-dotted underline-offset-4 outline-none focus-visible:ring-1 focus-visible:ring-ring"
          tabIndex={0}
        >
          {title}
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-none">{help}</TooltipContent>
    </Tooltip>
  );
}

/** The sticky column titles, each naming its column on hover. */
export function HeaderRow({ mode }: { mode: string }) {
  return (
    <div
      className={cn(
        COLUMNS,
        'sticky top-0 z-20 hidden min-h-[34px] border-b border-border bg-background text-label text-muted-foreground @min-[32rem]/tools:grid',
      )}
      data-slot="tools-table-header"
    >
      <span aria-hidden="true" />
      <ColumnTitle help={COLUMN_HELP.tool} title={t`Tool`} />
      <ColumnTitle
        help={t`Whether the agent runs this tool without asking in ${ph({ mode: modeLabel(mode) })}. Choose a value to override the default.`}
        title={t`Permission`}
      />
      <ColumnTitle help={<IoHelp />} title={t`Called by`} />
      <span />
    </div>
  );
}
