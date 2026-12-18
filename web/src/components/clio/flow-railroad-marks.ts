import { parallelLabel, type RailroadDiagram } from './flow-railroad';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Room between a boxed flow's nodes and its box, and above them for a "parallel" label. */
const BOX_PAD = 8;
const BOX_PAD_PARALLEL = 22;
/** The box's name tab: text of this size on a squared tab this tall. */
const TAB_FONT = 11;
const TAB_HEIGHT = 18;

/**
 * Mark each drawn node with its state class, a tooltip and its key, and make
 * it a button that names its state (`selectable`); label each parallel group
 * with how many may run at once; box each flow a step runs, its step's name on the box; and drop
 * the rule's name (the card already names the flow).
 */
export function markRailroad(svg: SVGElement, diagram: RailroadDiagram, selectable = false) {
  const nodes = [...svg.querySelectorAll('g.pele-node:not(.pele-special)')];
  nodes.forEach((node, index) => {
    const mark = diagram.marks[index];
    if (!mark) return;
    node.classList.add(`st-${mark.tone}`);
    if (mark.chosen) node.classList.add('is-chosen');
    if (mark.fork) node.classList.add('is-fork');
    if (mark.muted) node.classList.add('is-muted');
    node.setAttribute('data-key', mark.key);
    const title = document.createElementNS(SVG_NS, 'title');
    title.textContent = mark.title;
    node.prepend(title);
    if (!selectable) return;
    node.setAttribute('role', 'button');
    node.setAttribute('tabindex', '0');
    node.setAttribute('aria-label', mark.title);
  });
  // Draw parallel branch labels first so subtexts can route around them cleanly.
  const placedLabels: Array<{ left: number; right: number; top: number; bottom: number }> = [];
  for (const group of diagram.parallels) {
    const { from, to } = group;
    const boxes = nodes.slice(from, to).flatMap((node) => {
      const rect = node.querySelector('rect');
      const x = Number(rect?.getAttribute('x'));
      const y = Number(rect?.getAttribute('y'));
      return rect && !Number.isNaN(x) && !Number.isNaN(y) ? [{ x, y, node }] : [];
    });
    if (boxes.length < 2) continue;
    const left = Math.min(...boxes.map((box) => box.x));
    const parallelTop = Math.min(...boxes.map((box) => box.y));
    const text = parallelLabel(group);
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('class', 'clio-flow-parallel');
    label.setAttribute('x', String(left + 2));
    label.setAttribute('y', String(parallelTop - 4));
    label.setAttribute('text-anchor', 'start');
    label.textContent = text;
    boxes[0]!.node.parentElement?.append(label);
    placedLabels.push({
      left: left + 2,
      right: left + 2 + text.length * 5.8,
      top: parallelTop - 15,
      bottom: parallelTop - 1,
    });
  }
  // Draw compact subtext below replaced / replacement nodes, falling back above when below collides.
  const nodeBoxes = nodes.flatMap((node, index) => {
    const rect = node.querySelector('rect');
    const x = Number(rect?.getAttribute('x'));
    const y = Number(rect?.getAttribute('y'));
    const w = Number(rect?.getAttribute('width'));
    const h = Number(rect?.getAttribute('height'));
    return rect && ![x, y, w, h].some(Number.isNaN) ? [{ index, node, x, y, w, h }] : [];
  });
  let subtextTop = Infinity;
  let subtextBottom = -Infinity;
  let subtextLeft = Infinity;
  let subtextRight = -Infinity;
  const collides = (
    boxIndex: number,
    rectBox: { left: number; right: number; top: number; bottom: number },
  ) =>
    nodeBoxes.some(
      (other) =>
        other.index !== boxIndex &&
        other.x < rectBox.right &&
        other.x + other.w > rectBox.left &&
        other.y < rectBox.bottom &&
        other.y + other.h > rectBox.top,
    ) ||
    placedLabels.some(
      (other) =>
        other.left < rectBox.right + 4 &&
        other.right + 4 > rectBox.left &&
        other.top < rectBox.bottom &&
        other.bottom > rectBox.top,
    );
  for (const box of nodeBoxes) {
    const subtext = diagram.marks[box.index]?.subtext;
    if (!subtext) continue;
    const displayText = subtext.length > 34 ? `${subtext.slice(0, 33)}…` : subtext;
    const cx = box.x + box.w / 2;
    const estHalf = Math.min(displayText.length * 3.15, 114);
    const candidates = [
      { top: box.y + box.h + 2, bottom: box.y + box.h + 16, textY: box.y + box.h + 12 },
      { top: box.y - 16, bottom: box.y - 2, textY: box.y - 5 },
      { top: box.y - 28, bottom: box.y - 14, textY: box.y - 17 },
    ];
    const chosen = candidates.find(
      (c) =>
        !collides(box.index, { left: cx - estHalf, right: cx + estHalf, top: c.top, bottom: c.bottom }),
    );
    if (!chosen) continue;
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('class', 'clio-flow-subtext');
    label.setAttribute('x', String(cx));
    label.setAttribute('y', String(chosen.textY));
    label.setAttribute('text-anchor', 'middle');
    label.textContent = displayText;
    box.node.parentElement?.append(label);
    placedLabels.push({
      left: cx - estHalf,
      right: cx + estHalf,
      top: chosen.top,
      bottom: chosen.bottom,
    });
    subtextTop = Math.min(subtextTop, chosen.top - 2);
    subtextBottom = Math.max(subtextBottom, chosen.bottom + 2);
    subtextLeft = Math.min(subtextLeft, cx - estHalf - 4);
    subtextRight = Math.max(subtextRight, cx + estHalf + 4);
  }
  let top = subtextTop;
  for (const flow of diagram.boxes) {
    const rects = nodes.slice(flow.from, flow.to).flatMap((node) => {
      const rect = node.querySelector('rect');
      const bounds = ['x', 'y', 'width', 'height'].map((name) => Number(rect?.getAttribute(name)));
      return rect && !bounds.some(Number.isNaN) ? [{ bounds, node }] : [];
    });
    if (!rects.length) continue;
    const left = Math.min(...rects.map(({ bounds }) => bounds[0]!)) - BOX_PAD;
    const right = Math.max(...rects.map(({ bounds }) => bounds[0]! + bounds[2]!)) + BOX_PAD;
    const parallel = diagram.parallels.some(
      (group) => group.from >= flow.from && group.to <= flow.to,
    );
    const boxTop =
      Math.min(...rects.map(({ bounds }) => bounds[1]!)) - (parallel ? BOX_PAD_PARALLEL : BOX_PAD);
    const bottom = Math.max(...rects.map(({ bounds }) => bounds[1]! + bounds[3]!)) + BOX_PAD;
    top = Math.min(top, boxTop - TAB_HEIGHT / 2 - 2);
    const parent = rects[0]!.node.parentElement;
    const frame = document.createElementNS(SVG_NS, 'rect');
    frame.setAttribute('class', 'clio-flow-box');
    frame.setAttribute('data-tone', flow.mark.tone);
    frame.setAttribute('x', String(left));
    frame.setAttribute('y', String(boxTop));
    frame.setAttribute('width', String(right - left));
    frame.setAttribute('height', String(bottom - boxTop));
    frame.setAttribute('rx', '10');
    parent?.prepend(frame);
    // The step's name sits on the box's top edge, like a tab, and selects the step.
    const tab = document.createElementNS(SVG_NS, 'g');
    tab.setAttribute('class', 'clio-flow-box-label');
    tab.setAttribute('data-tone', flow.mark.tone);
    tab.setAttribute('data-key', flow.mark.key);
    const title = document.createElementNS(SVG_NS, 'title');
    title.textContent = flow.mark.title;
    const text = document.createElementNS(SVG_NS, 'text');
    text.setAttribute('x', String(left + 14));
    text.setAttribute('y', String(boxTop));
    text.setAttribute('font-size', String(TAB_FONT));
    text.setAttribute('text-anchor', 'start');
    const name = boxName(flow.label);
    text.textContent = name;
    const backing = document.createElementNS(SVG_NS, 'rect');
    backing.setAttribute('x', String(left + 6));
    backing.setAttribute('y', String(boxTop - TAB_HEIGHT / 2));
    backing.setAttribute('width', String(name.length * TAB_FONT * 0.6 + 16));
    backing.setAttribute('height', String(TAB_HEIGHT));
    backing.setAttribute('rx', '3');
    tab.append(title, backing, text);
    if (selectable) {
      tab.setAttribute('role', 'button');
      tab.setAttribute('tabindex', '0');
      tab.setAttribute('aria-label', flow.mark.title);
    }
    parent?.append(tab);
  }
  const names = [...svg.querySelectorAll('.pele-rule-name')];
  const box = svg.getAttribute('viewBox')?.split(/\s+/u).map(Number);
  if (names.length !== 1 || !box || box.length !== 4 || box.some(Number.isNaN)) return;
  names[0]!.remove();
  // Keep room above the track for a "parallel" label on its first row, and for a box's name.
  const [x, y, width, height] = box as [number, number, number, number];
  const trim = Math.min(diagram.parallels.length ? 12 : 22, height / 2, top - y);
  const extraLeft = subtextLeft < x ? Math.ceil(x - subtextLeft) : 0;
  const extraRight = subtextRight > x + width ? Math.ceil(subtextRight - (x + width)) : 0;
  const extraBottom = subtextBottom > y + height ? Math.ceil(subtextBottom - (y + height)) : 0;
  const nextX = x - extraLeft;
  const nextWidth = width + extraLeft + extraRight;
  const nextHeight = height - trim + extraBottom;
  svg.setAttribute('viewBox', `${nextX} ${y + trim} ${nextWidth} ${nextHeight}`);
  svg.setAttribute('width', String(nextWidth));
  svg.setAttribute('height', String(nextHeight));
}

/** Minimum scale factor when fitting a moderately wide diagram cleanly inside its container. */
const MIN_FIT_SCALE = 0.72;
/** Minimum readable scale factor when an extra-wide diagram scrolls horizontally instead of shrinking into tiny text. */
const OVERFLOW_READABLE_SCALE = 0.78;

/**
 * Fit a slightly wide diagram cleanly into `limit` pixels without making labels
 * unreadable; extra-wide diagrams hold readable type so the container's visible
 * horizontal scrollbar keeps every node reachable.
 */
export function fitSvg(svg: SVGElement, limit: number) {
  const width = Number(svg.getAttribute('width'));
  const height = Number(svg.getAttribute('height'));
  if (!width || !height || limit <= 0 || width <= limit) return;
  const ratio = limit / width;
  const factor = ratio >= MIN_FIT_SCALE ? ratio : OVERFLOW_READABLE_SCALE;
  svg.setAttribute('width', String(Math.round(width * factor)));
  svg.setAttribute('height', String(Math.round(height * factor)));
}

/** Enlarge a drawn diagram by `scale`, never past `limit` pixels wide. */
export function scaleSvg(svg: SVGElement, scale: number, limit: number) {
  const width = Number(svg.getAttribute('width'));
  const height = Number(svg.getAttribute('height'));
  if (!width || !height) return;
  const factor = Math.max(1, Math.min(scale, limit / width));
  svg.setAttribute('width', String(Math.round(width * factor)));
  svg.setAttribute('height', String(Math.round(height * factor)));
}

/** A step's name as a box's title: "headline" reads "Headline", "verify_hdf5" "Verify hdf5". */
export function boxName(step: string): string {
  const words = step.replace(/[_-]+/gu, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
