import { SearchIcon } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { HelpIcon } from '@clio/view-kit/react/icon-vocabulary';
import { cn } from '@clio/view-kit/react/cn';
import { identifierInputProps } from '@clio/view-kit/react/identifier-input';
import { KeyCap } from '@clio/view-kit/react/key-cap';
import { ChoicePicker } from '@clio/view-kit/react/option-picker';
import { modeLabel } from './plugin-tool-settings-text';
import { SESSION_APPROVAL_OPTIONS } from './session-behavior-options';
import { t } from '@lingui/core/macro';

/** "Outcomes in [Ask first]": which approval mode's outcomes the table shows. */
export function OutcomeModeField({
  modes,
  value,
  onChange,
  className,
}: {
  modes: readonly string[];
  value: string;
  onChange: (mode: string) => void;
  className?: string;
}) {
  const id = useId();
  const known = SESSION_APPROVAL_OPTIONS.filter((option) => modes.includes(option.value));
  const other = modes
    .filter((mode) => !known.some((option) => option.value === mode))
    .map((mode) => ({ value: mode, label: mode, description: '', icon: HelpIcon }));
  const options = [...known, ...other];
  const current = options.find((option) => option.value === value);
  return (
    // Capped at its row: when the label and picker don't fit side by side, the
    // picker moves under the label instead of pushing the page wider.
    <span
      className={cn(
        'flex max-w-full min-w-0 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1',
        className,
      )}
    >
      <span className="text-xs whitespace-nowrap text-muted-foreground" id={id}>
        {t`Approval mode`}
      </span>
      <ChoicePicker
        className="h-[1.875rem] w-44 max-w-full pl-2.5"
        icon={current?.icon ?? HelpIcon}
        label={modeLabel(value)}
        name={t`Approval mode`}
        onChoose={onChange}
        options={options}
        search={t`Approval mode`}
        selected={value}
      />
    </span>
  );
}

/** "Filter tools" with its `/` key. */
export function ToolFilterField({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      event.preventDefault();
      input.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <label
      className={cn(
        'flex h-[1.875rem] min-w-0 items-center gap-2 rounded-md border border-input bg-input/30 pr-1 pl-2.5 text-menu focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30',
        className,
      )}
      // With text in the field, the first Esc clears it; the window closes only on the next.
      data-escape-scope={value ? '' : undefined}
    >
      <SearchIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      <input
        {...identifierInputProps}
        aria-label={t`Filter tools`}
        className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-faint [&::-webkit-search-cancel-button]:appearance-none"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape' && value) {
            event.stopPropagation();
            onChange('');
          }
        }}
        placeholder={t`Filter tools`}
        ref={input}
        type="search"
        value={value}
      />
      <span aria-hidden="true" data-hint={t`Press / to filter`}>
        <KeyCap>/</KeyCap>
      </span>
    </label>
  );
}
