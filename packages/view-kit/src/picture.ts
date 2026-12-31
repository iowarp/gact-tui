import { toCanvas } from 'html-to-image';

/** A PNG of a view, its size on screen in CSS pixels, and what it leaves out. */
export interface ViewPicture {
  image: ArrayBuffer;
  width: number;
  height: number;
  /** Image pixels for one CSS pixel. */
  scale: number;
  skipped?: { what: string; reason: string; count?: number }[];
}

/** What a transparent page is drawn on. */
function ground(element: Element): string {
  for (let at: Element | null = element; at; at = at.parentElement) {
    const color = getComputedStyle(at).backgroundColor;
    if (color && color !== 'transparent' && !/,\s*0\)$|\/\s*0\)$/u.test(color)) return color;
  }
  return getComputedStyle(document.documentElement).colorScheme === 'dark' ? '#000' : '#fff';
}

/**
 * A picture of `root` as the person sees it, for the handler `look`.
 *
 * It has the canvases from their live pixels, and the HTML over them. A WebGL canvas is empty once the browser has shown it, so a page that has one
 * draws its scene in the same task, right before this.
 */
export async function drawView(
  root: HTMLElement,
  { maxSide, scale }: { maxSide: number; scale: number },
): Promise<ViewPicture> {
  const frame = root.getBoundingClientRect();
  const width = Math.min(frame.width, innerWidth);
  const height = Math.min(frame.height, innerHeight);
  if (!width || !height) throw new Error('The view has no size on screen.');
  const fit = Math.min(scale, maxSide / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * fit));
  canvas.height = Math.max(1, Math.round(height * fit));
  const paint = canvas.getContext('2d');
  if (!paint) throw new Error('The browser could not make an image.');
  const skipped: NonNullable<ViewPicture['skipped']> = [];
  paint.fillStyle = ground(root);
  paint.fillRect(0, 0, canvas.width, canvas.height);
  paint.scale(fit, fit);
  for (const source of root.querySelectorAll('canvas')) {
    const at = source.getBoundingClientRect();
    if (!at.width || !at.height || !source.width || !source.height) continue;
    try {
      paint.drawImage(source, at.left, at.top, at.width, at.height);
    } catch {
      skipped.push({ what: 'canvas', reason: 'canvas_not_readable', count: 1 });
    }
  }
  // The copy keeps the canvases too: without them, what is laid out around them would move.
  try {
    const overlay = await toCanvas(root, {
      pixelRatio: fit,
      skipFonts: true,
      // The ground is painted already; in the copy it would cover the canvases.
      style: { background: 'transparent' },
    });
    paint.drawImage(overlay, frame.left, frame.top, frame.width, frame.height);
  } catch {
    skipped.push({ what: 'html', reason: 'html_not_drawn', count: 1 });
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The browser could not make an image.');
  return { image: await blob.arrayBuffer(), width, height, scale: fit, skipped };
}
