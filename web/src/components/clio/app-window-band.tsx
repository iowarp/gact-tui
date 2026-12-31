import { brand } from '@brand';
import { NamedTooltip } from '@/components/clio/primitives/icon-button';
import { ExternalLink } from '@/components/ui/external-link';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { cn } from '@clio/view-kit/react/cn';
import { drawsWindowControls, hasTrafficLights } from '@/tauri/window-chrome';
import { AppMenu } from './app-menu';
import { BrandIcon } from './brand-icon';
import { HistoryButtons } from './history-buttons';
import { useShellDrawsBand } from './window-band-store';
import { ph, t } from '@lingui/core/macro';

/*
 * The desktop window has no title bar of its own: the app shell's bands (the
 * left pocket's, the main bar and the workbench's tab row) are its 56px top
 * band. A page without the shell gets `AppWindowBand` instead.
 */

/** The owl, linking to the brand's site; its name and line show on hover. */
function BandMark() {
  const label = brand.tagline
    ? t`${ph({ wordmark: brand.wordmark })}, ${ph({ tagline: brand.tagline })}`
    : brand.wordmark;
  const mark = <BrandIcon className="size-[26px] text-primary" />;
  return (
    <NamedTooltip label={label}>
      {brand.homeUrl ? (
        <ExternalLink
          aria-label={label}
          className="grid size-[30px] shrink-0 place-items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          href={brand.homeUrl}
        >
          {mark}
        </ExternalLink>
      ) : (
        <span
          aria-label={label}
          className="grid size-[30px] shrink-0 place-items-center"
          role="img"
        >
          {mark}
        </span>
      )}
    </NamedTooltip>
  );
}

/**
 * The window's leading controls: on Windows and Linux the mark (when `mark`),
 * ☰ and back and forward; on macOS the traffic lights' room, then back and
 * forward. The web build shows none of them.
 */
export function WindowBandLead({
  mark = false,
  overRail = false,
  className,
}: {
  mark?: boolean;
  /** The folded left pocket's strip is under the traffic lights; only their overhang is left. */
  overRail?: boolean;
  className?: string;
}) {
  if (!inTauri()) return null;
  return (
    <div
      className={cn('flex shrink-0 items-center gap-0.5', className)}
      data-slot="window-band-lead"
    >
      {hasTrafficLights() ? (
        <span
          aria-hidden="true"
          className={cn('shrink-0', overRail ? 'w-5' : 'w-[var(--traffic-lights-width)]')}
        />
      ) : null}
      {mark && drawsWindowControls() ? <BandMark /> : null}
      {drawsWindowControls() ? <AppMenu /> : null}
      <HistoryButtons />
    </div>
  );
}

/** The top band for a desktop page the app shell does not draw (connect, runs, infrastructure). */
export function AppWindowBand() {
  const shellDrawsBand = useShellDrawsBand();
  if (!inTauri() || shellDrawsBand) return null;
  return (
    <header
      className="flex h-14 shrink-0 select-none items-center border-b bg-background pr-[var(--window-controls-width)] pl-2.5"
      data-slot="window-band"
      data-tauri-drag-region="deep"
    >
      <WindowBandLead mark />
    </header>
  );
}
