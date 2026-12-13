import { useLayoutEffect, useState } from 'react';

export interface HostRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

/**
 * Tracks a live app region (such as the conversation column or side-panel pane)
 * so an in-place practice stage overlays that exact rectangle without mutating
 * the live host DOM.
 */
export function useHostArea(selector: string): HostRect | null {
  const [rect, setRect] = useState<HostRect | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const element = document.querySelector<HTMLElement>(selector);
      if (!element) {
        setRect(null);
        return;
      }
      const box = element.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) {
        setRect(null);
        return;
      }
      setRect((prev) =>
        prev &&
        Math.round(prev.top) === Math.round(box.top) &&
        Math.round(prev.left) === Math.round(box.left) &&
        Math.round(prev.width) === Math.round(box.width) &&
        Math.round(prev.height) === Math.round(box.height)
          ? prev
          : { top: box.top, left: box.left, width: box.width, height: box.height },
      );
    };

    measure();
    const element = document.querySelector<HTMLElement>(selector);
    const observer = new ResizeObserver(measure);
    if (element) observer.observe(element);
    window.addEventListener('resize', measure);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [selector]);

  return rect;
}
