import { useState, type ReactNode, type RefObject } from 'react';
import { OverlayContainer } from '@clio/view-kit/react/overlay-container';
import { cn } from '@clio/view-kit/react/cn';

export interface PracticeWindowProps {
  title: string;
  subtitle?: string;
  stageRef: RefObject<HTMLElement | null>;
  className?: string;
  children: ReactNode;
}

/**
 * Centered modal-sized practice surface for `placement: 'window'` tutorials
 * (Settings, Compute, Remote Deploy). Keeps Radix portals inside its own
 * overlay container so they stack properly with the school spotlight.
 */
export function PracticeWindow({
  title,
  subtitle,
  stageRef,
  className,
  children,
}: PracticeWindowProps) {
  const [overlayHost, setOverlayHost] = useState<HTMLDivElement | null>(null);

  return (
    <div
      className="fixed inset-x-0 top-[var(--app-banner-offset,0px)] bottom-0 z-[90] flex items-center justify-center p-2 sm:p-4"
      data-school-stage-backdrop=""
    >
      <section
        aria-label={title}
        className={cn(
          'relative flex h-[min(820px,calc(100dvh-var(--app-banner-offset,0px)-1rem))] w-[min(1120px,calc(100vw-1rem))] flex-col overflow-hidden rounded-xl border border-border bg-background text-foreground shadow-2xl sm:h-[min(820px,calc(100dvh-var(--app-banner-offset,0px)-2rem))] sm:w-[min(1120px,calc(100vw-2rem))]',
          className,
        )}
        data-practice-stage=""
        data-school-practice-window=""
        ref={stageRef}
      >
        <header
          className="flex shrink-0 items-baseline gap-3 border-b border-border px-4 py-2"
          data-practice-window-header=""
        >
          <h2 className="text-sm font-medium">{title}</h2>
          {subtitle ? <p className="text-xs text-muted-foreground">{subtitle}</p> : null}
        </header>
        <OverlayContainer.Provider value={overlayHost ?? undefined}>
          <div className="relative flex min-h-0 flex-1 flex-col">
            <div
              className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
              data-window-content=""
            >
              {children}
            </div>
            <div
              className="pointer-events-none absolute inset-0 z-[95] [--app-banner-offset:0px] [&>*]:pointer-events-auto"
              ref={setOverlayHost}
            />
          </div>
        </OverlayContainer.Provider>
      </section>
    </div>
  );
}
