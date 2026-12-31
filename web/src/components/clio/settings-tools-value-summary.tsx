import { cn } from '@clio/view-kit/react/cn';
import type { Icon } from './settings-tools-options';
import { ValueMark } from './settings-tools-picker';
import { t } from '@lingui/core/macro';

/** A value a summary row shows in its sub line: the mark, D for a default, and the word. */
export function ValueSummary({
  icon,
  label,
  isDefault,
  chosen,
  markBeside = false,
  className,
  title,
}: {
  icon: Icon;
  label: string;
  isDefault: boolean;
  chosen: boolean;
  /** The D goes beside the icon rather than on its corner (see ValueMark). */
  markBeside?: boolean;
  className?: string;
  title?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-2',
        chosen ? 'text-primary' : 'text-muted-foreground',
        className,
      )}
      data-hint={title}
    >
      <ValueMark beside={markBeside && isDefault} icon={icon} isDefault={isDefault} />
      {label}
      {isDefault ? <span className="sr-only">{t`, default`}</span> : null}
    </span>
  );
}
