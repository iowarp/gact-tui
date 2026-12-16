import { t } from '@lingui/core/macro';
import { SquareTerminalIcon } from 'lucide-react';

export function CodeTerminalStatus() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-meta font-medium text-action @max-sm/code:order-last @max-sm/code:w-full @max-sm/code:pl-1.5">
      <SquareTerminalIcon aria-hidden="true" className="size-3.5" />
      {t`In use by terminal`}
    </span>
  );
}
