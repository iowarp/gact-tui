import { useEffect, useState, type RefObject } from 'react';

function marginPixels(margin: number | string): number {
  if (typeof margin === 'number') return margin;
  const parsed = Number.parseFloat(margin);
  if (!Number.isFinite(parsed)) return 300;
  return margin.trim().endsWith('%') && typeof window !== 'undefined'
    ? (window.innerHeight * parsed) / 100
    : parsed;
}

/**
 * Prepare nearby content without starting reads for every row in a long conversation.
 * `margin` is pixels, or any CSS root margin such as `'100%'` (one viewport height).
 */
export function useNearViewport(
  ref: RefObject<HTMLElement | null>,
  margin: number | string = 300,
): boolean {
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const element = ref.current;
    if (!element || typeof IntersectionObserver === 'undefined') return;
    const pad = marginPixels(margin);
    const checkBounds = (intersecting = false) => {
      if (intersecting) {
        setNear(true);
        return;
      }
      const rect = element.getBoundingClientRect();
      // A virtualized transcript positions rows with CSS transforms, which can move an
      // element into view before IntersectionObserver reports it on reload.
      setNear(
        rect.height > 0 && rect.top < window.innerHeight + pad && rect.bottom > -pad,
      );
    };
    const observer = new IntersectionObserver(
      ([entry]) => checkBounds(Boolean(entry?.isIntersecting)),
      { rootMargin: typeof margin === 'number' ? `${margin}px` : margin },
    );
    observer.observe(element);
    checkBounds();
    return () => observer.disconnect();
  }, [ref, margin]);
  return near;
}
