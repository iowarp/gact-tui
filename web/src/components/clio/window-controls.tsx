import { Maximize2Icon, Minimize2Icon, MinusIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { NamedTooltip } from '@/components/clio/primitives/icon-button';
import { CloseIcon } from '@clio/view-kit/react/icon-vocabulary';
import { cn } from '@clio/view-kit/react/cn';
import {
  drawsWindowControls,
  requestClosePrompt,
  runWindowAction,
  useWindowMaximized,
} from '@/tauri/window-chrome';
import { t } from '@lingui/core/macro';

function WindowButton({
  children,
  danger = false,
  label,
  onClick,
}: {
  children: ReactNode;
  danger?: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <NamedTooltip label={label}>
      <button
        aria-label={label}
        className="group/window-button grid h-14 w-10 place-items-center text-muted-foreground outline-none"
        onClick={onClick}
        type="button"
      >
        <span
          className={cn(
            'grid size-7 place-items-center rounded-md transition-colors group-focus-visible/window-button:ring-2 group-focus-visible/window-button:ring-ring [&_svg]:size-[17px]',
            danger
              ? 'group-hover/window-button:bg-destructive/22 group-hover/window-button:text-destructive-text'
              : 'group-hover/window-button:bg-muted group-hover/window-button:text-foreground',
          )}
        >
          {children}
        </span>
      </button>
    </NamedTooltip>
  );
}

/**
 * Minimize, maximize and close for the frameless window on Windows and Linux,
 * fixed over the band's right end; bands under them leave
 * `--window-controls-width` free. Close asks whether to keep running.
 */
export function WindowControls() {
  const maximized = useWindowMaximized();
  if (!drawsWindowControls()) return null;
  return (
    <div
      aria-label={t`Window`}
      className="fixed top-0 right-0 z-[90] flex h-14 items-stretch pr-1.5"
      data-slot="window-controls"
      role="group"
    >
      <WindowButton label={t`Minimize`} onClick={() => void runWindowAction('minimize')}>
        <MinusIcon aria-hidden="true" />
      </WindowButton>
      <WindowButton
        label={maximized ? t`Restore` : t`Maximize`}
        onClick={() => void runWindowAction('toggleMaximize')}
      >
        {maximized ? <Minimize2Icon aria-hidden="true" /> : <Maximize2Icon aria-hidden="true" />}
      </WindowButton>
      <WindowButton danger label={t`Close`} onClick={requestClosePrompt}>
        <CloseIcon aria-hidden="true" />
      </WindowButton>
    </div>
  );
}
