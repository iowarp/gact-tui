import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useShellDrawsBand } from './window-band-store';

function syncBannerOffset(element: HTMLElement | null) {
  const offset =
    element && element.offsetHeight > 0
      ? Math.max(0, Math.ceil(element.getBoundingClientRect().bottom))
      : 0;
  document.documentElement.style.setProperty('--app-banner-offset', `${offset}px`);
}

/**
 * Wraps top-of-app notice banners and publishes their bottom viewport edge as
 * `--app-banner-offset` on `<html>`, so dialogs, sheets, and overlays sit below
 * active banners without covering, dimming, or clipping them.
 */
export function AppTopBanners({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const shellDrawsBand = useShellDrawsBand();

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;

    const sync = () => syncBannerOffset(element);
    sync();

    const observer = new ResizeObserver(sync);
    observer.observe(element);
    window.addEventListener('resize', sync);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', sync);
      document.documentElement.style.setProperty('--app-banner-offset', '0px');
    };
  }, []);

  useLayoutEffect(() => {
    syncBannerOffset(ref.current);
  }, [shellDrawsBand]);

  return (
    <div ref={ref} className="shrink-0" data-slot="app-top-banners">
      {children}
    </div>
  );
}
