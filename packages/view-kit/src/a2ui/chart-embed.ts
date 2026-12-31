import { loader as createLoader, type Loader } from 'vega';
import embed, { type Result, type VisualizationSpec } from 'vega-embed';
import { expressionInterpreter } from 'vega-interpreter';
import { Handler } from 'vega-tooltip';
import { DATA_SOURCE_NAME, isJsonObject } from './chart-spec-guard.js';
import { chartPresentationConfig } from './chart-presentation.js';

/**
 * Vega-Lite embedding for `clio.chart.v1`, locked down to the chart contract:
 *
 * - rows arrive only as the named dataset `source` (set by the renderer after
 *   it read them), so the loader refuses every URL, file, and link — a spec
 *   has no way to make a request, open a page, or load an image;
 * - expressions run in `vega-interpreter` (`ast: true`), never `new Function`,
 *   so the desktop CSP (`script-src 'self'`) holds;
 * - tooltips are text only: every key and value is HTML-escaped, and an
 *   `image` entry (which vega-tooltip would load) is dropped;
 * - no actions menu (export/source/editor links).
 */

export type ChartRenderer = 'canvas' | 'svg';

/** A Vega loader whose every entry point rejects; the chart's rows never come from it. */
export function refusingLoader(): Loader {
  const refuse = (what: string) => () =>
    Promise.reject(new Error(`A chart cannot load ${what}; its rows come from its data source.`));
  return Object.assign(createLoader(), {
    // i18n-ignore: developer error, not shown as copy
    load: refuse('a URL or file'),
    sanitize: refuse('a link or image'),
    http: refuse('a URL'),
    file: refuse('a file'),
  });
}

export function escapeHtml(value: unknown): string {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function tooltipText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return '[unprintable]';
    }
  }
  return String(value);
}

/** Text-only tooltip markup: a title line and a key/value table, all escaped; no images. */
export function formatChartTooltip(value: unknown): string {
  if (!isJsonObject(value)) return `<span>${escapeHtml(tooltipText(value))}</span>`;
  const { title, image: _image, ...entries } = value;
  const heading = title === undefined ? '' : `<h2>${escapeHtml(tooltipText(title))}</h2>`;
  const rows = Object.entries(entries)
    .filter(([, entry]) => entry !== undefined)
    .map(
      ([key, entry]) =>
        `<tr><td class="key">${escapeHtml(key)}</td><td class="value">${escapeHtml(tooltipText(entry))}</td></tr>`,
    )
    .join('');
  return `${heading}${rows ? `<table>${rows}</table>` : ''}`;
}

const COMPOSITION_KEYS = ['facet', 'repeat', 'concat', 'hconcat', 'vconcat'];
const SPEC_ARRAY_KEYS = ['layer', 'concat', 'hconcat', 'vconcat'] as const;

/**
 * Default discrete (`nominal` / `ordinal`) encoding channels without an
 * explicit `sort` to `sort: null` so Vega-Lite preserves the category order
 * supplied in the data instead of sorting alphabetically.
 */
function preserveDiscreteChannelOrder(channel: unknown): unknown {
  if (!isJsonObject(channel)) return channel;
  if (
    (channel.type === 'nominal' || channel.type === 'ordinal') &&
    'field' in channel &&
    !('sort' in channel)
  ) {
    return { ...channel, sort: null };
  }
  return channel;
}

function preserveCategoryOrder(spec: Record<string, unknown>): Record<string, unknown> {
  let next: Record<string, unknown> | undefined;
  const assign = (key: string, value: unknown) => {
    if (!next) next = { ...spec };
    next[key] = value;
  };

  if (isJsonObject(spec.encoding)) {
    let updatedEncoding: Record<string, unknown> | undefined;
    for (const [channelName, channel] of Object.entries(spec.encoding)) {
      const preserved = preserveDiscreteChannelOrder(channel);
      if (preserved !== channel) {
        if (!updatedEncoding) updatedEncoding = { ...spec.encoding };
        updatedEncoding[channelName] = preserved;
      }
    }
    if (updatedEncoding) assign('encoding', updatedEncoding);
  }

  if (isJsonObject(spec.facet)) {
    const direct = preserveDiscreteChannelOrder(spec.facet);
    if (direct !== spec.facet) {
      assign('facet', direct);
    } else {
      let updatedFacet: Record<string, unknown> | undefined;
      for (const axis of ['row', 'column'] as const) {
        const channel = spec.facet[axis];
        const preserved = preserveDiscreteChannelOrder(channel);
        if (preserved !== channel) {
          if (!updatedFacet) updatedFacet = { ...spec.facet };
          updatedFacet[axis] = preserved;
        }
      }
      if (updatedFacet) assign('facet', updatedFacet);
    }
  }

  if (isJsonObject(spec.spec)) {
    const preserved = preserveCategoryOrder(spec.spec);
    if (preserved !== spec.spec) assign('spec', preserved);
  }

  for (const key of SPEC_ARRAY_KEYS) {
    const items = spec[key];
    if (!Array.isArray(items)) continue;
    let updatedItems: unknown[] | undefined;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!isJsonObject(item)) continue;
      const preserved = preserveCategoryOrder(item);
      if (preserved !== item) {
        if (!updatedItems) updatedItems = [...items];
        updatedItems[i] = preserved;
      }
    }
    if (updatedItems) assign(key, updatedItems);
  }

  return next ?? spec;
}

/** Whether the spec draws one plot (a unit or a layer) that can take the container's width. */
export function isSingleViewSpec(spec: Record<string, unknown>): boolean {
  if (COMPOSITION_KEYS.some((key) => key in spec)) return false;
  const encoding = spec.encoding;
  return !(
    isJsonObject(encoding) &&
    ('facet' in encoding || 'row' in encoding || 'column' in encoding)
  );
}

const DENSE_LINE_POINT_LIMIT = 30;

function unescapeVegaField(field: string): string {
  return field.replace(/\\([.[\]\\])/gu, '$1');
}

function seriesFieldFromEncoding(encoding: Record<string, unknown> | undefined): string | undefined {
  if (!encoding) return undefined;
  for (const channelName of ['detail', 'color'] as const) {
    const channel = encoding[channelName];
    if (isJsonObject(channel) && typeof channel.field === 'string' && channel.field.length > 0) {
      return unescapeVegaField(channel.field);
    }
  }
  return undefined;
}

function maxPointsPerSeries(
  rows: readonly Record<string, unknown>[],
  encoding: Record<string, unknown> | undefined,
): number {
  const seriesField = seriesFieldFromEncoding(encoding);
  if (!seriesField) return rows.length;
  const counts = new Map<string, number>();
  let maxCount = 0;
  for (const row of rows) {
    const key = String(row[seriesField] ?? '');
    const next = (counts.get(key) ?? 0) + 1;
    counts.set(key, next);
    if (next > maxCount) maxCount = next;
  }
  return maxCount;
}

/**
 * Drop point overlays on dense line marks so hundreds of adjacent timestamps
 * render as crisp lines instead of overlapping dot bands.
 */
function suppressDenseLinePoints(
  spec: Record<string, unknown>,
  rows: readonly Record<string, unknown>[],
  inheritedEncoding?: Record<string, unknown>,
): Record<string, unknown> {
  const ownEncoding = isJsonObject(spec.encoding) ? spec.encoding : undefined;
  const effectiveEncoding =
    inheritedEncoding && ownEncoding
      ? { ...inheritedEncoding, ...ownEncoding }
      : (ownEncoding ?? inheritedEncoding);

  let next: Record<string, unknown> | undefined;
  const assign = (key: string, value: unknown) => {
    if (!next) next = { ...spec };
    next[key] = value;
  };

  if (
    isJsonObject(spec.mark) &&
    spec.mark.type === 'line' &&
    Boolean(spec.mark.point) &&
    maxPointsPerSeries(rows, effectiveEncoding) > DENSE_LINE_POINT_LIMIT
  ) {
    assign('mark', { ...spec.mark, point: false });
  }

  if (isJsonObject(spec.spec)) {
    const updated = suppressDenseLinePoints(spec.spec, rows, effectiveEncoding);
    if (updated !== spec.spec) assign('spec', updated);
  }

  for (const key of SPEC_ARRAY_KEYS) {
    const items = spec[key];
    if (!Array.isArray(items)) continue;
    let updatedItems: unknown[] | undefined;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (!isJsonObject(item)) continue;
      const updated = suppressDenseLinePoints(item, rows, effectiveEncoding);
      if (updated !== item) {
        if (!updatedItems) updatedItems = [...items];
        updatedItems[i] = updated;
      }
    }
    if (updatedItems) assign(key, updatedItems);
  }

  return next ?? spec;
}

/**
 * The spec as embedded: its rows supplied as the `source` dataset (added
 * here, after the guard, which refuses a producer's own `datasets`), and —
 * for a single plot — fitted to the actual panel. Authoring dimensions describe
 * a standalone export, not the size of a docked or full-screen viewer.
 */
export function prepareChartSpec(
  spec: Record<string, unknown>,
  {
    height,
    rows,
    width,
  }: { height: number; rows: readonly Record<string, unknown>[]; width: number | undefined },
): Record<string, unknown> {
  // Presets declare the v5 schema URL; v6 compiles them unchanged, and the
  // mode is set explicitly, so the URL would only raise a version warning.
  const { $schema: _schema, ...rest } = spec;
  const prepared = { ...suppressDenseLinePoints(preserveCategoryOrder(rest), rows) };
  if (!('data' in prepared)) prepared.data = { name: DATA_SOURCE_NAME };
  prepared.datasets = { [DATA_SOURCE_NAME]: rows };
  if (isSingleViewSpec(spec)) {
    prepared.autosize = { type: 'fit', contains: 'padding', resize: true };
    if (width) prepared.width = width;
    prepared.height = height;
  }
  return prepared;
}

export function canvasAvailable(): boolean {
  try {
    return Boolean(document.createElement('canvas').getContext('2d'));
  } catch {
    return false;
  }
}

export interface ChartEmbedOptions {
  renderer: ChartRenderer;
}

/** Embed a prepared Vega-Lite spec into `element` under the restrictions above. */
export function embedChart(
  element: HTMLElement,
  spec: Record<string, unknown>,
  { renderer }: ChartEmbedOptions,
): Promise<Result> {
  const tooltip = new Handler({
    formatTooltip: (value) => formatChartTooltip(value),
    sanitize: escapeHtml,
    // Styled from theme tokens in index.css (`#vg-tooltip-element.custom-theme`).
    theme: 'custom',
  });
  // A producer's top-level background overrides embed config. Keep the entire
  // plot on the same surface as the theme-aware labels, including custom specs.
  return embed(element, { ...spec, background: 'transparent' } as VisualizationSpec, {
    actions: false,
    ast: true,
    config: chartPresentationConfig(),
    defaultStyle: false,
    expr: expressionInterpreter,
    loader: refusingLoader(),
    mode: 'vega-lite',
    renderer,
    tooltip: tooltip.call,
  });
}
