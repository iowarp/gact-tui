import { LaptopIcon } from 'lucide-react';
import { cn } from '@clio/view-kit/react/cn';
import { RingSpinner } from '@clio/view-kit/react/ring-spinner';
import type { MachineIdentity, MachineStatus, MachineTone } from './machine-identity';

const DOT_TONE: Record<MachineTone, string> = {
  success: 'bg-success',
  running: 'bg-primary',
  warning: 'bg-warning',
  error: 'bg-destructive',
  idle: 'bg-muted-foreground/60',
};

const WORD_TONE: Partial<Record<MachineTone, string>> = {
  warning: 'text-warning',
  error: 'text-destructive-text',
};

/** The status dot, or a turning ring while connecting. The word is always said elsewhere. */
export function MachineDot({
  status,
  className,
}: {
  status: Pick<MachineStatus, 'tone'>;
  className?: string;
}) {
  if (status.tone === 'running') {
    return <RingSpinner className={cn('size-2.5 border-[1.5px]', className)} />;
  }
  return (
    <span
      aria-hidden="true"
      data-slot="machine-dot"
      data-tone={status.tone}
      className={cn('block size-2.5 shrink-0 rounded-full', DOT_TONE[status.tone], className)}
    />
  );
}

/** The status word with its dot after it, as the machine rows draw it. */
export function MachineStatusWord({
  status,
  className,
}: {
  status: MachineStatus;
  className?: string;
}) {
  return (
    <span
      data-slot="machine-status"
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 text-caption whitespace-nowrap text-muted-foreground',
        WORD_TONE[status.tone],
        className,
      )}
    >
      <MachineDot status={status} className="size-2" />
      {status.word}
    </span>
  );
}

/** A machine's 24px tile: a laptop for this computer, two letters for any other. */
export function MachineTile({
  machine,
  className,
}: {
  machine: Pick<MachineIdentity, 'local' | 'initials'>;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      data-slot="machine-tile"
      className={cn(
        'grid size-6 shrink-0 place-items-center rounded-[6px] border border-border bg-muted text-[11px] leading-none font-semibold text-muted-foreground',
        className,
      )}
    >
      {machine.local ? <LaptopIcon className="size-3.5" /> : machine.initials}
    </span>
  );
}
