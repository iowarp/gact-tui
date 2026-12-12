import type { McpAppSnapshot } from '@clio/core/v3';
import type { TakeSnapshot } from './mcp-app-look';

/**
 * Whether a view that finished `ui/initialize` has drawn anything (FP-D9).
 *
 * A view can initialize before its first frame lands (a local or remote renderer starting
 * up, a large dataset, a slow link). "Ready" would then be untrue, so after the view
 * initializes the host looks at it with the same snapshot `look_at_view` uses, at a small
 * size, while it settles. The probes stop at the first answer that shows something, or
 * that cannot be read; they never close, expire or reload the view (rule 6).
 *
 * For a view that reports no state of its own, the host never declares a final failure on
 * a fixed clock: after the initial probes it reports `waiting` (still in progress) and
 * keeps checking with backoff. A frame that resizes, or a view that reports a new state,
 * is looked at again sooner.
 */
export type PaintVerdict = 'pending' | 'waiting' | 'drawn' | 'unknown';

/** What one snapshot look says about the view's paint. */
export type SnapshotPaintVerdict = 'drawn' | 'blank' | 'unknown';

/**
 * What a view itself reports about its drawing state in `ui/update-model-context`.
 * When present, the host believes the view and never overrides it with a pixel probe.
 */
export type ReportedPaint =
  | { state: 'drawing'; detail: string }
  | { state: 'drawn' }
  | { state: 'stopped'; detail: string };

/**
 * When the host looks first, in milliseconds after `initialized`: soon for a local view,
 * then at growing intervals while a slower first frame settles. After the last offset the
 * host keeps checking with exponential backoff rather than giving up.
 */
export const FIRST_PAINT_PROBES_MS = [
  800, 2500, 6000, 10_000, 15_000, 20_000, 30_000,
] as const;
/** Initial backoff interval after `FIRST_PAINT_PROBES_MS` when the view is still blank. */
export const FIRST_PAINT_BACKOFF_INITIAL_MS = 5_000;
/** Maximum backoff interval between ongoing first-paint checks. */
export const FIRST_PAINT_BACKOFF_MAX_MS = 30_000;
/** How long after a resize or state report a view is looked at again. */
export const RESIZE_RECHECK_MS = 800;

/** Gaps that mean something is drawn that the host cannot read. */
const UNREADABLE = new Set(['cross_origin_pixels', 'frame_cross_origin', 'not_drawable']);
/** Gaps that mean a WebGL canvas, usually the view's main drawing, drew nothing. */
const GL_SILENT = new Set(['webgl_frame_not_redrawn', 'webgl_canvas_idle']);
/**
 * Under this share of differing pixels a picture is empty: an icon or two on a blank page.
 * Measured live: a molecule viewer that drew nothing at phone width, 0.8% to 1.04% (its
 * axes widget and menu button); the same viewer with the molecule drawn, about 6%.
 */
const EMPTY_SHARE = 0.015;
/** Under this share, with its WebGL drawing silent, the view shows only its chrome. */
const CHROME_SHARE = 0.03;

/**
 * What one snapshot says about the view's paint. `coverage` is the share of the picture's
 * pixels that differ from its most common colour, when the browser could measure it: a
 * view whose main WebGL canvas drew nothing can still paint a toolbar icon or an axes
 * widget, which is not a drawn view.
 */
export function paintVerdict(
  snapshot: McpAppSnapshot,
  coverage?: number,
): SnapshotPaintVerdict {
  if ('error' in snapshot) {
    // No size on screen draws nothing; any other refusal cannot tell.
    return snapshot.error.reason === 'view_not_laid_out' ? 'blank' : 'unknown';
  }
  if (coverage !== undefined) {
    if (coverage < EMPTY_SHARE) return 'blank';
    const silent = snapshot.skipped.some((gap) => GL_SILENT.has(gap.reason));
    if (silent && coverage < CHROME_SHARE) return 'blank';
  }
  const drawn = Object.values(snapshot.painted).reduce((sum, count) => sum + (count || 0), 0);
  if (drawn > 0) return 'drawn';
  return snapshot.skipped.some((gap) => UNREADABLE.has(gap.reason)) ? 'unknown' : 'blank';
}

/**
 * The share of `image`'s pixels away from its most common colour. Undefined when the
 * browser cannot measure it (no 2D canvas, an image it cannot decode): the verdict then
 * rests on what the snapshot counted.
 */
export async function pictureCoverage(image: string): Promise<number | undefined> {
  try {
    const picture = new Image();
    picture.src = image;
    await picture.decode();
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.min(128, picture.naturalWidth));
    canvas.height = Math.max(
      1,
      Math.round((canvas.width * picture.naturalHeight) / Math.max(1, picture.naturalWidth)),
    );
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    const counts = new Map<number, number>();
    for (let i = 0; i < data.length; i += 4) {
      // Colours quantized to 4 bits a channel, so antialiasing does not split the background.
      const key = ((data[i]! >> 4) << 8) | ((data[i + 1]! >> 4) << 4) | (data[i + 2]! >> 4);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const total = data.length / 4;
    return total ? (total - Math.max(...counts.values())) / total : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Whether the view says its service stopped or disconnected, from the context it reported
 * to the model: a `structuredContent.stopped` that is true or non-empty text, or
 * `structuredContent.link_state === 'stopped'`. Such a view may still show its last
 * picture (`drawn: true`), so the header must not read Ready over it. Returns the view's
 * own words (its `stopped` text, else its text for the model, else ''), or null when it
 * claims nothing; any later report without `stopped` withdraws it.
 */
export function reportedStopped(context: Record<string, unknown>): string | null {
  const structured = structuredOf(context);
  const stopped = structured?.stopped;
  if (typeof stopped === 'string' && stopped.trim()) return stopped.trim();
  if (stopped === true || structured?.link_state === 'stopped') return contextText(context);
  return null;
}

/**
 * What a view itself says about its drawing state, from `ui/update-model-context`.
 * A view that reports its own state is believed: the host's pixel probe never overrides
 * it. Terminal `stopped` outranks `drawn` (a stopped view may still show its last frame).
 * `drawn: false` without `stopped` means the view is still working (Drawing) with its own
 * words as detail; `drawn: true` without `stopped` means Ready. Returns null when the
 * view makes no claim, so the host falls back to its own look.
 */
export function reportedPaint(context: Record<string, unknown>): ReportedPaint | null {
  const stopped = reportedStopped(context);
  if (stopped !== null) return { state: 'stopped', detail: stopped };
  const structured = structuredOf(context);
  if (structured?.drawn === false) return { state: 'drawing', detail: contextText(context) };
  if (structured?.drawn === true) return { state: 'drawn' };
  return null;
}

function structuredOf(context: Record<string, unknown>): Record<string, unknown> | null {
  const structured = context.structuredContent;
  return structured && typeof structured === 'object'
    ? (structured as Record<string, unknown>)
    : null;
}

function contextText(context: Record<string, unknown>): string {
  const content = Array.isArray(context.content) ? context.content : [];
  return content
    .map((part) =>
      part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string'
        ? (part as { text: string }).text
        : '',
    )
    .filter(Boolean)
    .join(' ')
    .trim();
}

/**
 * Watch one mounted view's first paint; returns `recheck` (on resize or a new state) and
 * `stop`. A recheck inside the initial probe window looks sooner without shortening it.
 * Once the initial window passes with nothing drawn, emits `waiting` (still in progress)
 * and keeps checking with exponential backoff until the view draws, becomes unreadable,
 * or stops.
 */
export function watchFirstPaint(
  take: TakeSnapshot,
  onVerdict: (verdict: PaintVerdict) => void,
): { recheck: () => void; stop: () => void } {
  const started = Date.now();
  let stopped = false;
  let settled = false;
  let looking = false;
  let again = false;
  let waitingEmitted = false;
  let backoffMs = FIRST_PAINT_BACKOFF_INITIAL_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const scheduleIn = (delayMs: number) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void look(), Math.max(0, delayMs));
  };
  const nextInitialProbe = () => {
    const elapsed = Date.now() - started;
    return FIRST_PAINT_PROBES_MS.find((offset) => offset > elapsed);
  };
  const look = async () => {
    timer = undefined;
    looking = true;
    let verdict: SnapshotPaintVerdict;
    try {
      const snapshot = await take({ scale: 0.25, maxSide: 256 });
      const coverage = 'image' in snapshot ? await pictureCoverage(snapshot.image) : undefined;
      verdict = paintVerdict(snapshot, coverage);
    } catch {
      verdict = 'unknown';
    }
    looking = false;
    if (stopped) return;
    if (verdict !== 'blank') {
      settled = true;
      onVerdict(verdict);
      return;
    }
    if (again) {
      again = false;
      scheduleIn(RESIZE_RECHECK_MS);
      return;
    }
    const next = nextInitialProbe();
    if (next !== undefined) {
      scheduleIn(next - (Date.now() - started));
      return;
    }
    if (!waitingEmitted) {
      waitingEmitted = true;
      onVerdict('waiting');
    }
    const delay = backoffMs;
    backoffMs = Math.min(backoffMs * 2, FIRST_PAINT_BACKOFF_MAX_MS);
    scheduleIn(delay);
  };
  onVerdict('pending');
  scheduleIn(FIRST_PAINT_PROBES_MS[0]);
  return {
    recheck: () => {
      if (stopped || settled) return;
      backoffMs = FIRST_PAINT_BACKOFF_INITIAL_MS;
      if (looking) {
        again = true;
        return;
      }
      const next = nextInitialProbe();
      const delay =
        next === undefined
          ? RESIZE_RECHECK_MS
          : Math.min(RESIZE_RECHECK_MS, Math.max(0, next - (Date.now() - started)));
      scheduleIn(delay);
    },
    stop: () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    },
  };
}
