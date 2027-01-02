import { toSvg } from 'html-to-image';
import { pageFonts } from './picture-fonts.js';
import { keepScroll } from './picture-scroll.js';

/** A PNG of a view, its size on screen in CSS pixels, and what it leaves out. */
export interface ViewPicture {
  image: ArrayBuffer;
  width: number;
  height: number;
  /** Image pixels for one CSS pixel. */
  scale: number;
  skipped?: { what: string; reason: string; count?: number }[];
}

type Skipped = NonNullable<ViewPicture['skipped']>;

/** What the copy of the page cannot read as it is; a second try leaves all of it out. */
const MEDIA = 'img, picture, video, canvas, svg, iframe, object, embed';
/** What XML has no way to write, and a page may hold: an escape of a terminal, say. */
// oxlint-disable-next-line no-control-regex
const NOT_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/gu;

/** What a transparent page is drawn on. */
function ground(element: Element): string {
  for (let at: Element | null = element; at; at = at.parentElement) {
    const color = getComputedStyle(at).backgroundColor;
    if (color && color !== 'transparent' && !/,\s*0\)$|\/\s*0\)$/u.test(color)) return color;
  }
  return getComputedStyle(document.documentElement).colorScheme === 'dark' ? '#000' : '#fff';
}

/** Every element of a page, and of the shadow roots in it. */
function* elementsOf(root: ParentNode): Generator<Element> {
  for (const element of root.querySelectorAll('*')) {
    yield element;
    if (element.shadowRoot) yield* elementsOf(element.shadowRoot);
  }
}

/** Whether the pixels of a canvas or video may be read; drawing one that may not spoils the image. */
function readable(source: HTMLCanvasElement | HTMLVideoElement): boolean {
  const probe = document.createElement('canvas');
  probe.width = probe.height = 1;
  const paint = probe.getContext('2d');
  try {
    paint?.drawImage(source, 0, 0, 1, 1);
    paint?.getImageData(0, 0, 1, 1);
    return true;
  } catch {
    return false;
  }
}

/** Whether the page has nothing on it, as before its first data: then a blank picture is right. */
const isEmpty = (root: HTMLElement) =>
  !root.innerText.trim() &&
  ![...elementsOf(root)].some(
    (element) =>
      (element.shadowRoot || element.matches(`${MEDIA}, input, textarea, select, button`)) &&
      element.getBoundingClientRect().width > 0,
  );

const hasFrame = (video: HTMLVideoElement) =>
  video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
  video.clientWidth > 0 &&
  video.clientHeight > 0;

/** The tags of a copy; `<` and `>` are written another way in its text and attributes. */
const TAG = /<[a-z][^<>]*>/giu;
const ATTRIBUTE = /\s([^\s="<>/]+)="[^"]*"/gu;
/** A name XML knows. A page's own (`@click`, `x-on:click`) would end the drawing. */
const XML_NAME = /^(?:xmlns:|xlink:|xml:)?[a-z_][\w.-]*$/iu;

/** Only what an SVG can have: characters and attribute names of a page that XML has not go. */
const asXml = (markup: string) =>
  markup
    .replaceAll(NOT_XML, '')
    .replaceAll(TAG, (tag) =>
      tag.replaceAll(ATTRIBUTE, (all, name: string) => (XML_NAME.test(name) ? all : '')),
    );

/** An SVG of the page's HTML as an image, or an error: never an image without the page. */
async function htmlImage(
  root: HTMLElement,
  leaveOut: (element: Element) => boolean,
  fontEmbedCSS: string,
  lost: { picture: () => void; scroll: () => void },
): Promise<HTMLImageElement> {
  // Asked for in the order the copy has them.
  const copied: Element[] = [root];
  const address = await toSvg(root, {
    filter: (node) => {
      if (!(node instanceof Element)) return true;
      if (leaveOut(node)) return false;
      copied.push(node);
      return true;
    },
    fontEmbedCSS,
    // A picture that does not load leaves its place empty; without this it ends the drawing.
    onImageErrorHandler: lost.picture,
    // The ground is painted already; in the copy it would cover the canvases.
    style: { background: 'transparent' },
  });
  const markup = asXml(decodeURIComponent(address.slice(address.indexOf(',') + 1)));
  const copy = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const place = copy.querySelector('foreignObject');
  if (!place?.firstElementChild || copy.querySelector('parsererror'))
    throw new Error('The copy of the page is not well-formed.');
  if (!keepScroll(place.firstElementChild, copied)) lost.scroll();
  // The copy scrolls nothing, and a scroll bar in it would move the lines beside it.
  const style = copy.createElementNS('http://www.w3.org/1999/xhtml', 'style');
  style.textContent = '*{scrollbar-width:none!important}';
  place.prepend(style);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
  await image.decode();
  return image;
}

/**
 * A picture of `root` as the person sees it, for the handler `look`.
 *
 * It has the canvases from their live pixels, and the HTML over them. A WebGL canvas is empty once
 * the browser has shown it, so a page that has one draws its scene in the same task, right before
 * this.
 *
 * `skipped` says what is not in it. A page whose HTML could not be drawn at all has the reason
 * `html_not_drawn` there, and the picture says it too.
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
  const skipped: Skipped = [];
  const skip = (what: string, reason: string, count: number) => {
    if (count > 0) skipped.push({ what, reason, count });
  };
  paint.fillStyle = ground(root);
  paint.fillRect(0, 0, canvas.width, canvas.height);
  paint.scale(fit, fit);

  skip('page', 'page_empty', Number(isEmpty(root)));

  const unreadable = new Set<Element>();
  let shown = 0;
  let empty = 0;
  let canvases = 0;
  let videos = 0;
  for (const element of elementsOf(root)) {
    if (element instanceof HTMLImageElement) {
      if (element.naturalWidth) shown += 1;
      else empty += 1;
    } else if (element instanceof HTMLVideoElement) {
      if (hasFrame(element) && readable(element)) continue;
      unreadable.add(element);
      if (element.clientWidth && element.clientHeight) videos += 1;
    } else if (element instanceof HTMLCanvasElement) {
      const at = element.getBoundingClientRect();
      if (!element.width || !element.height) continue;
      if (!readable(element)) {
        unreadable.add(element);
        canvases += 1;
      } else if (at.width && at.height)
        paint.drawImage(element, at.left, at.top, at.width, at.height);
    }
  }
  skip('canvas', 'canvas_not_readable', canvases);
  skip('video', 'video_not_readable', videos);

  const fonts = await pageFonts();
  skip('font', 'font_not_readable', fonts.missing);

  // The copy keeps the canvases too: without them, what is laid out around them would move.
  const draw = async (leaveOut: (element: Element) => boolean) => {
    let pictures = 0;
    let scroll = 0;
    const image = await htmlImage(root, leaveOut, fonts.css, {
      picture: () => (pictures += 1),
      scroll: () => (scroll = 1),
    });
    paint.drawImage(image, frame.left, frame.top, frame.width, frame.height);
    skip('scroll', 'scroll_not_kept', scroll);
    return pictures;
  };
  // `<source>` of a picture would be read again in the copy, where nothing can be.
  const always = (element: Element) =>
    unreadable.has(element) || element instanceof HTMLSourceElement;
  try {
    const lost = await draw(always);
    skip('picture', 'picture_not_readable', Math.min(shown, Math.max(0, lost - empty)));
  } catch {
    try {
      await draw((element) => always(element) || element.matches(MEDIA));
      skip(
        'picture',
        'media_not_drawn',
        [...elementsOf(root)].filter((element) => element.matches(MEDIA)).length,
      );
    } catch {
      skip('html', 'html_not_drawn', 1);
      paint.fillStyle = '#b3261e';
      paint.fillRect(0, 0, width, 28);
      paint.fillStyle = '#fff';
      paint.font = '13px system-ui, sans-serif';
      paint.fillText('The HTML of this page could not be drawn. It is not blank on screen.', 8, 18);
    }
  }
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('The browser could not make an image.');
  return { image: await blob.arrayBuffer(), width, height, scale: fit, skipped };
}
