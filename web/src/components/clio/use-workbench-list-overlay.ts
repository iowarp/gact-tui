import { useEffect, useState, type RefObject } from 'react';

// A tab's own list (a study tree) sits beside it down to the spec's laptop
// width (a 40% panel at 1280 keeps ~280px for the tab after the strip and the
// 36% list); narrower, it is a sheet over the tab body.
const LIST_OVERLAY_BELOW = 440;

/** Whether the workbench panel is too narrow for a list beside its tab; unknown until first measured. */
export function useWorkbenchListOverlay(
  asideRef: RefObject<HTMLElement | null>,
  maximized: boolean,
): boolean | undefined {
  const [narrow, setNarrow] = useState<boolean>();
  useEffect(() => {
    const aside = asideRef.current;
    if (!aside) return;
    const update = () => {
      // A hidden panel measures 0: keep the last known width class.
      if (aside.clientWidth > 0) setNarrow(aside.clientWidth < LIST_OVERLAY_BELOW);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(aside);
    return () => observer.disconnect();
  }, [asideRef, maximized]);
  return narrow;
}
