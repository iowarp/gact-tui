import { useQuery } from '@tanstack/react-query';
import { useKeyPlatform } from '@/lib/shortcuts/hooks';
import { gestureModifiers } from '@/lib/shortcuts/keys';
import { MinusIcon, MousePointerSquareDashedIcon, ZoomInIcon } from 'lucide-react';
import { AddIcon, RetryIcon } from '@/lib/icon-vocabulary';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import type { ArtifactRasterQueryResult } from '@clio/core/v3';
import { Button } from '@/components/ui/button';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { queryKeys } from '@/lib/query-keys';
import { buildZoneReference, type DataZoneReference } from './data-zone-reference';
import { downloadBlob, filenameStemFromTitle } from './surface-export';
import { SurfaceFullScreenHost, useSurfaceFullScreen } from './surface-full-screen';
import { SurfaceToolbar, type SurfaceCapabilities } from './surface-toolbar';
import { COLORMAP_STOPS, DATA_SCALE_EXEMPTION, type Colormap } from '@/theme/data-scales';
import { useThemeKey } from '@/theme/runtime';
import { t, ph } from '@lingui/core/macro';
import {
  DEFAULT_OVERLAY_OPACITY,
  overlayCategories,
  overlayCategoryRgb,
  paintRaster,
  rasterCsv,
} from './raster-overlay';
import { RasterOverlayLegend } from './raster-overlay-legend';

type Extent = [number, number, number, number];
type Box = { x0: number; y0: number; x1: number; y1: number };

function drawRaster(
  canvas: HTMLCanvasElement,
  sample: ArtifactRasterQueryResult,
  map: Colormap,
  overlayOpacity: number,
): void {
  canvas.width = sample.width;
  canvas.height = sample.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return;
  const pixels = context.createImageData(sample.width, sample.height);
  paintRaster(
    pixels.data,
    sample,
    map,
    sample.overlay
      ? { values: sample.overlay.values, opacity: overlayOpacity, colorOf: overlayCategoryRgb }
      : undefined,
  );
  context.putImageData(pixels, 0, 0);
}

function rangeForBox(extent: Extent, box: Box): Extent {
  const [left, top, right, bottom] = extent;
  return [
    left + Math.min(box.x0, box.x1) * (right - left),
    top + Math.min(box.y0, box.y1) * (bottom - top),
    left + Math.max(box.x0, box.x1) * (right - left),
    top + Math.max(box.y0, box.y1) * (bottom - top),
  ];
}

/** What the pointer is over: the grid value, and the overlay category drawn on it. */
function hoverText(value: number | null, category: number | null, unit: string): string {
  const drawn = category !== null && category !== 0;
  if (value === null) return drawn ? t`No data, category ${category}` : t`No data`;
  const reading = `${value.toPrecision(5)} ${unit}`.trim();
  return drawn ? t`${reading}, category ${category}` : reading;
}

/**
 * The frame to draw along this view's `field` (a time, say): the first value of the
 * shared selection, or the bound value itself when the path holds one coordinate
 * (a slider's). Like the chart and map, the view reads the shared values through its
 * own field, whatever field name the view that wrote them used.
 */
export function selectedFrame(
  selection: unknown,
  field: string | undefined,
): string | number | undefined {
  if (!field) return undefined;
  if (typeof selection === 'string' || typeof selection === 'number') return selection;
  if (typeof selection !== 'object' || selection === null) return undefined;
  const state = selection as { values?: unknown };
  const first = Array.isArray(state.values) ? state.values[0] : undefined;
  return typeof first === 'string' || typeof first === 'number' ? first : undefined;
}

/** Interactive registered-grid viewer with a bounded server sample per visible extent. */
export function ClioRasterViewport({
  rasterUri,
  componentId,
  title,
  variable,
  band = 1,
  overlay,
  selection: sharedSelection,
  selectionField,
  colormap = 'viridis',
  unit = '',
  weight,
  height,
}: {
  rasterUri: string;
  componentId?: string;
  title?: string;
  variable?: string;
  band?: number;
  /** A second, integer variable of the same store drawn over the grid by category. */
  overlay?: { variable: string; opacity?: number };
  /** The shared selection's value; its first value picks the frame along `selectionField`. */
  selection?: unknown;
  selectionField?: string;
  colormap?: Colormap;
  unit?: string;
  weight?: number;
  height?: number;
}) {
  const keys = gestureModifiers(useKeyPlatform());
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const artifactId = /^artifact:\/\/(artifact_[A-Za-z0-9_-]+)$/u.exec(rasterUri)?.[1];
  const heading = title || variable || t`Raster`;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number; extent: Extent } | null>(null);
  const [fullscreen, setFullscreen] = useSurfaceFullScreen();
  const [extent, setExtent] = useState<Extent>();
  const [boxMode, setBoxMode] = useState(false);
  const [selectedExtent, setSelectedExtent] = useState<Extent>();
  const [draft, setDraft] = useState<Box>();
  const [hover, setHover] = useState<{
    x: number;
    y: number;
    value: number | null;
    category: number | null;
  }>();
  const themeKey = useThemeKey();
  const overlayVariable = overlay?.variable;
  const overlayOpacity = overlay?.opacity ?? DEFAULT_OVERLAY_OPACITY;
  const frameValue = selectedFrame(sharedSelection, selectionField);
  const select =
    selectionField && frameValue !== undefined ? { [selectionField]: frameValue } : undefined;
  const sample = useQuery({
    enabled: Boolean(artifactId),
    queryKey: queryKeys.key(
      'artifact-raster',
      settings.endpoint,
      artifactId,
      variable,
      band,
      overlayVariable,
      frameValue,
      extent?.join(','),
      fullscreen,
    ),
    queryFn: ({ signal }) =>
      repository.artifactRasterQuery(
        artifactId!,
        {
          width: fullscreen ? 768 : 512,
          height: fullscreen ? 768 : 512,
          ...(extent ? { extent } : {}),
          variable,
          band,
          ...(select ? { select } : {}),
          ...(overlayVariable ? { overlay: { variable: overlayVariable } } : {}),
        },
        signal,
      ),
    staleTime: 60_000,
  });
  const data = sample.data;
  useEffect(() => {
    if (data && canvasRef.current) drawRaster(canvasRef.current, data, colormap, overlayOpacity);
  }, [data, colormap, fullscreen, overlayOpacity, themeKey]);
  const categories = useMemo(
    () => (data?.overlay ? overlayCategories(data.overlay.values) : []),
    [data],
  );
  // The grid is drawn either way; the person is told why the overlay is not on it.
  const overlayMissing =
    overlayVariable && data && !data.overlay
      ? (data.overlayError?.message ??
        t`This service did not return ${ph({ variable: overlayVariable })}. It may need an update.`)
      : undefined;
  const activeExtent = (data?.extent ?? extent) as Extent | undefined;
  const point = (event: PointerEvent<HTMLElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!activeExtent) return;
    const start = point(event);
    dragRef.current = { ...start, extent: activeExtent };
    if (boxMode) setDraft({ x0: start.x, y0: start.y, x1: start.x, y1: start.y });
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const current = point(event);
    if (data) {
      const ix = Math.min(data.width - 1, Math.floor(current.x * data.width));
      const iy = Math.min(data.height - 1, Math.floor(current.y * data.height));
      const cell = iy * data.width + ix;
      setHover({
        x: current.x,
        y: current.y,
        value: data.values[cell] ?? null,
        category: data.overlay?.values[cell] ?? null,
      });
    }
    const drag = dragRef.current;
    if (!drag) return;
    if (boxMode) {
      setDraft({ x0: drag.x, y0: drag.y, x1: current.x, y1: current.y });
    } else {
      setDraft(undefined);
      // Panning commits on release, so dragging does not issue one query per frame.
    }
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    const current = point(event);
    if (Math.abs(current.x - drag.x) + Math.abs(current.y - drag.y) < 0.006) return;
    if (boxMode) {
      setSelectedExtent(
        rangeForBox(drag.extent, { x0: drag.x, y0: drag.y, x1: current.x, y1: current.y }),
      );
      setDraft(undefined);
    } else {
      const [left, top, right, bottom] = drag.extent;
      setExtent([
        left - (current.x - drag.x) * (right - left),
        top - (current.y - drag.y) * (bottom - top),
        right - (current.x - drag.x) * (right - left),
        bottom - (current.y - drag.y) * (bottom - top),
      ]);
    }
  };
  const zoom = (factor: number) => {
    if (!activeExtent) return;
    const [left, top, right, bottom] = activeExtent;
    const centerX = (left + right) / 2;
    const centerY = (top + bottom) / 2;
    setExtent([
      centerX + (left - centerX) * factor,
      centerY + (top - centerY) * factor,
      centerX + (right - centerX) * factor,
      centerY + (bottom - centerY) * factor,
    ]);
    setSelectedExtent(undefined);
  };
  // Native and non-passive: React listens for wheel passively, so a JSX
  // `onWheel` cannot stop the browser zooming the page on ctrl+wheel or a pinch.
  const wheelZoomRef = (node: HTMLDivElement | null) => {
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoom(event.deltaY > 0 ? 1.25 : 0.8);
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  };
  const selectedBox =
    selectedExtent && activeExtent
      ? {
          x0: (selectedExtent[0] - activeExtent[0]) / (activeExtent[2] - activeExtent[0]),
          y0: (selectedExtent[1] - activeExtent[1]) / (activeExtent[3] - activeExtent[1]),
          x1: (selectedExtent[2] - activeExtent[0]) / (activeExtent[2] - activeExtent[0]),
          y1: (selectedExtent[3] - activeExtent[1]) / (activeExtent[3] - activeExtent[1]),
        }
      : undefined;
  const reference = (): DataZoneReference =>
    buildZoneReference({
      componentLabel: heading,
      datasetLabel: artifactId ?? rasterUri,
      filters: [],
      previewColumns: [],
      previewRows: [],
      query: {
        rasterUri,
        variable,
        band,
        ...(data?.overlay ? { overlay: data.overlay.variable } : {}),
        extent: selectedExtent ?? activeExtent,
        selection: selectedExtent ? 'region' : 'visible view',
      },
      zoneDescription: selectedExtent
        ? 'the selected rectangular region'
        : 'the current visible extent',
    });
  const csv = () => {
    if (!data) return;
    downloadBlob(
      new Blob([rasterCsv(data, selectedExtent)], { type: 'text/csv' }),
      `${filenameStemFromTitle(heading)}-${selectedExtent ? 'selected-' : ''}sampled.csv`,
    );
  };
  const capabilities: SurfaceCapabilities = {
    captureComponentId: componentId,
    buildReference: data ? reference : undefined,
    onReferenced: () => setBoxMode(false),
    fullScreen: { isOpen: fullscreen, onToggle: () => setFullscreen(!fullscreen) },
    exportFormats: [
      {
        id: 'png',
        label: t`PNG image`,
        disabled: !data,
        run: () =>
          canvasRef.current?.toBlob((blob) => {
            if (blob) downloadBlob(blob, `${filenameStemFromTitle(heading)}.png`);
          }),
      },
      {
        id: 'csv',
        label: selectedExtent ? t`CSV sampled selection` : t`CSV sampled view`,
        disabled: !data,
        run: csv,
      },
    ],
  };
  const selection = draft ?? selectedBox;
  const selectionFrame = selection
    ? {
        left: `${Math.min(selection.x0, selection.x1) * 100}%`,
        top: `${Math.min(selection.y0, selection.y1) * 100}%`,
        width: `${Math.abs(selection.x1 - selection.x0) * 100}%`,
        height: `${Math.abs(selection.y1 - selection.y0) * 100}%`,
      }
    : undefined;
  const legend = useMemo(
    // i18n-ignore: CSS gradient value
    () => `linear-gradient(to right, ${COLORMAP_STOPS[colormap].join(', ')})`,
    [colormap],
  );
  const controls = (insideDialog: boolean) => (
    <>
      <Button
        aria-label={t`Box select raster region`}
        aria-pressed={boxMode}
        className={`size-7 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 max-sm:opacity-100 ${boxMode ? 'opacity-100' : ''}`}
        onClick={() => setBoxMode(!boxMode)}
        size="icon"
        title={t`Box select. Drag a rectangle to select a region.`}
        variant={boxMode ? 'secondary' : 'ghost'}
      >
        <MousePointerSquareDashedIcon aria-hidden="true" className="size-3.5" />
      </Button>
      {selectedExtent ? (
        <Button
          aria-label={t`Zoom to selection`}
          className="size-7"
          onClick={() => {
            setExtent(selectedExtent);
            setSelectedExtent(undefined);
            setBoxMode(false);
          }}
          size="icon"
          title={t`Zoom to selection`}
          variant="ghost"
        >
          <ZoomInIcon className="size-3.5" />
        </Button>
      ) : null}
      {extent ? (
        <Button
          aria-label={t`Reset zoom`}
          className="size-7"
          onClick={() => {
            setExtent(undefined);
            setSelectedExtent(undefined);
          }}
          size="icon"
          title={t`Reset zoom`}
          variant="ghost"
        >
          <RetryIcon className="size-3.5" />
        </Button>
      ) : null}
      <SurfaceToolbar
        capabilities={insideDialog ? { ...capabilities, fullScreen: undefined } : capabilities}
        floating={false}
      />
    </>
  );
  return (
    <section
      className="group min-w-0"
      data-slot="a2ui-raster-viewport"
      style={weight ? { flex: weight } : undefined}
    >
      <div className="mb-2 flex items-center gap-2">
        <h3
          className="min-w-0 flex-1 line-clamp-2 text-sm font-medium leading-snug"
          title={heading}
        >
          {heading}
        </h3>
        {data?.frame?.length ? (
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {data.frame
              .map(
                (part) =>
                  t`${ph({ dimension: part.dim })} ${ph({ value: part.value })} (${ph({ position: part.index + 1 })} of ${ph({ count: part.count })})`,
              )
              .join(', ')}
          </span>
        ) : null}
        {controls(false)}
      </div>
      <SurfaceFullScreenHost
        fullscreen={fullscreen}
        headerExtra={controls(true)}
        onOpenChange={setFullscreen}
        title={heading}
      >
        <div
          className="relative"
          data-a2ui-component-id={componentId}
          data-slot="a2ui-raster-surface"
          ref={surfaceRef}
        >
          {sample.isError ? (
            <p className="p-4 text-sm text-destructive">
              {t`Raster unavailable: ${ph({ error: sample.error instanceof Error ? sample.error.message : String(sample.error) })}`}
            </p>
          ) : null}
          <div
            className={
              fullscreen
                ? 'relative h-[calc(100dvh-8rem)] min-h-64 cursor-grab overflow-hidden bg-muted/30'
                : height
                  ? 'relative cursor-grab overflow-hidden bg-muted/30'
                  : 'relative h-80 min-h-64 cursor-grab overflow-hidden bg-muted/30'
            }
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={() => setHover(undefined)}
            ref={wheelZoomRef}
            style={{
              cursor: boxMode ? 'crosshair' : undefined,
              ...(!fullscreen && height ? { height } : {}),
            }}
          >
            <canvas
              aria-label={t`${heading} raster image`}
              className="size-full"
              ref={canvasRef}
              role="img"
              style={{ imageRendering: 'pixelated' }}
            />
            {selectionFrame ? (
              <div
                className="pointer-events-none absolute border-2 border-primary bg-primary/10"
                style={selectionFrame}
              />
            ) : null}
            {sample.isFetching ? (
              <span className="absolute left-2 top-2 rounded bg-background/80 px-2 py-1 text-xs">
                {t`Sampling…`}
              </span>
            ) : null}
            {hover && data ? (
              <span className="pointer-events-none absolute bottom-2 left-2 rounded bg-background/85 px-2 py-1 font-mono text-xs">
                {hoverText(hover.value, hover.category, unit)}
              </span>
            ) : null}
            <div className="absolute right-2 top-2 flex flex-col rounded bg-background/80">
              <Button
                aria-label={t`Zoom in`}
                className="size-7"
                onClick={() => zoom(0.8)}
                size="icon"
                variant="ghost"
              >
                <AddIcon className="size-4" />
              </Button>
              <Button
                aria-label={t`Zoom out`}
                className="size-7"
                onClick={() => zoom(1.25)}
                size="icon"
                variant="ghost"
              >
                <MinusIcon className="size-4" />
              </Button>
            </div>
          </div>
          <div className="mt-2 flex items-center gap-2 text-xs text-muted-foreground">
            <span>{data?.min?.toPrecision(4) ?? '—'}</span>
            <span
              aria-label={t`${colormap} colour scale`}
              className="h-2 flex-1 rounded"
              style={{ background: legend }}
              {...DATA_SCALE_EXEMPTION}
            />
            <span>
              {data?.max?.toPrecision(4) ?? '—'} {unit}
            </span>
          </div>
          {overlayVariable && data ? (
            <RasterOverlayLegend
              categories={categories}
              opacity={overlayOpacity}
              unavailable={overlayMissing}
              variable={overlayVariable}
            />
          ) : null}
          <p className="mt-1 text-xs text-muted-foreground">
            {selectedExtent
              ? t`Region selected. Use Zoom to selection or Reference this.`
              : t`Drag to pan, ${ph({ primary: keys.primary })}-scroll to zoom`}
          </p>
        </div>
      </SurfaceFullScreenHost>
    </section>
  );
}
