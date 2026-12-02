import { CodeXmlIcon, FlaskConicalIcon } from 'lucide-react';
import { SegmentedControl } from '../primitives/segmented-control';
import { t } from '@lingui/core/macro';

type PocketMode = 'science' | 'coding';

/** Science or Coding. Science is the only mode so far; Coding is marked WIP. */
export function PocketModeToggle({ className }: { className?: string }) {
  return (
    <SegmentedControl<PocketMode>
      className={className}
      iconOnly
      label={t`Mode`}
      onValueChange={() => undefined}
      options={[
        { value: 'science', label: t`Science mode`, icon: <FlaskConicalIcon /> },
        {
          value: 'coding',
          label: t`Coding mode`,
          icon: <CodeXmlIcon />,
          unavailable: t`Coding mode, work in progress`,
          corner: (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -top-1 -right-1.5 rounded-[3px] bg-muted-foreground px-[3px] text-[8px] leading-[10px] font-semibold text-background"
            >
              {t`WIP`}
            </span>
          ),
        },
      ]}
      radiogroup
      size="mode"
      value="science"
    />
  );
}
