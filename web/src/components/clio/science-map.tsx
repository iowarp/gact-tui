import { MapIcon, Maximize2Icon, MinusIcon } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { AddIcon } from '@clio/view-kit/react/icon-vocabulary';
import { hintProps } from '@clio/view-kit/react/hover-hint';
import { cn } from '@clio/view-kit/react/cn';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { entryState } from './science-log-model';
import {
  layoutStudyMap,
  verticalSpaceLimits,
  type MapCard,
  type MapLayout,
  type ScienceVerticalSpace,
  type VerticalSpaceLimits,
} from './science-map-layout';
import { OutcomeMark } from './science-marks';
import {
  answerFacts,
  answerText,
  answeredByText,
  checkShortName,
  notCheckedLines,
  originText,
  plainProse,
  stopReasonText,
  stopTitle,
  supportingClaimsOf,
  TONE_BORDER,
  toneText,
  verdictLabel,
  type CheckView,
  type StudyView,
} from './science-study-view';
import { plural, t } from '@lingui/core/macro';

const ZOOMS = [0.15, 0.2, 0.25, 0.33, 0.4, 0.5, 0.65, 0.8, 0.9, 1, 1.25, 1.5] as const;
const MINIMAP_WIDTH = 176;

export interface ScienceMapProps {
  view: StudyView;
  selected?: string;
  /** Open an entry in the detail drawer. */
  onSelectEntry: (entryId: string) => void;
  /** A stop or decision card was chosen. */
  onSelectStop?: (stopId: string) => void;
  /** Ask the map to bring an entry's card into view. */
  reveal?: { id: string; at: number };
  builtOn?: ReactNode;
  verticalSpace?: ScienceVerticalSpace;
}

/**
 * The study drawn from its recorded links, in a pane that scrolls both ways.
 * It opens at a readable zoom with the answer and its path in view (or the
 * most recently written card), while Fit offers a whole-study overview.
 */
export function ScienceMap({
  view,
  selected,
  onSelectEntry,
  onSelectStop,
  reveal,
  verticalSpace = 'normal',
}: ScienceMapProps) {
  const [scopePref, setScopePref] = useState<boolean | null>(null);
  const [minimapPref, setMinimapPref] = useState<boolean | null>(null);
  const [posture, setPosture] = useState<'readable' | 'overview' | 'custom'>('readable');
  const [customZoom, setCustomZoom] = useState(1);
  const [frameRevision, setFrameRevision] = useState(0);
  const framedKeyRef = useRef('');
  const prevScaleRef = useRef<{ height: number; top: number } | null>(null);
  const revealed = useRef<typeof reveal>(undefined);
  const anchor = useRef<{ x: number; y: number; left: number; top: number } | null>(null);
  const pan = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
  const dragged = useRef(false);
  const [dragging, setDragging] = useState(false);
  const studyKey = view.questions[0]?.id ?? 'empty';
  const hasAnswer = view.questions.some((question) => question.answer);
  const limits = useMemo(() => verticalSpaceLimits(verticalSpace), [verticalSpace]);
  const wholeLayout = useMemo(
    () => layoutStudyMap(view, { behindAnswer: false, verticalSpace }),
    [view, verticalSpace],
  );
  const behindLayout = useMemo(
    () => (hasAnswer ? layoutStudyMap(view, { behindAnswer: true, verticalSpace }) : wholeLayout),
    [hasAnswer, verticalSpace, view, wholeLayout],
  );
  const scroller = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ left: 0, top: 0, width: 0, height: 0 });
  const [paneSize, setPaneSize] = useState({ width: 0, height: 0 });
  const hasPaneSize = paneSize.width > 0 && paneSize.height > 0;

  const wholeFit = useMemo(() => {
    if (!hasPaneSize) return 1;
    return Math.min(
      (paneSize.width - 16) / Math.max(1, wholeLayout.width),
      (paneSize.height - 16) / Math.max(1, wholeLayout.height),
      1,
    );
  }, [hasPaneSize, paneSize.height, paneSize.width, wholeLayout.height, wholeLayout.width]);

  // Pick an initial scope once. A drawer changing the pane dimensions is not navigation.
  if (hasPaneSize && scopePref === null) {
    const canReveal = !reveal || behindLayout.cards.some((card) => card.entry?.id === reveal.id);
    setScopePref(hasAnswer && wholeFit < 0.85 && canReveal);
  }
  const behindAnswer = Boolean(scopePref && hasAnswer);
  const layout = behindAnswer ? behindLayout : wholeLayout;

  const activeChain = useMemo(() => {
    const focus = layout.focus;
    if (!focus) return { top: 0, bottom: layout.height };
    let top = 0;
    for (const card of layout.cards) {
      if (card.kind === 'question' && card.y <= focus.y && card.y >= top) {
        top = card.y;
      }
    }
    return { top, bottom: focus.y + focus.h };
  }, [layout.cards, layout.focus, layout.height]);

  const zoom = posture === 'overview' ? Math.max(0.001, wholeFit) : customZoom;

  // A vertical-only study fits the width; don't obscure its question with an overlay.
  const showMinimap = minimapPref ??
    (layout.width * zoom > paneSize.width + 8 && paneSize.width >= 560 && paneSize.height >= 240);

  const readViewport = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    prevScaleRef.current = { height: layout.height, top: el.scrollTop };
    setViewport({
      left: el.scrollLeft / zoom,
      top: el.scrollTop / zoom,
      width: el.clientWidth / zoom,
      height: el.clientHeight / zoom,
    });
  }, [layout.height, zoom]);

  const bringIntoView = useCallback(
    (card: MapCard | undefined, nextZoom = zoom) => {
      const el = scroller.current;
      if (!el || !card) return;
      const maxLeft = Math.max(0, layout.width * nextZoom - el.clientWidth);
      const centeredLeft = (card.x + card.w / 2) * nextZoom - el.clientWidth / 2;
      const readableStartLeft = card.x * nextZoom - 12;
      const nextLeft = Math.min(
        maxLeft,
        Math.max(0, card.w * nextZoom > el.clientWidth - 24 ? readableStartLeft : centeredLeft),
      );
      el.scrollLeft = nextLeft;

      const extraBottomPad = activeChain.top > 36 && posture !== 'overview' ? 72 : 0;
      const maxTop = Math.max(0, layout.height * nextZoom + extraBottomPad - el.clientHeight);
      const chainFits = (activeChain.bottom - activeChain.top + 24) * nextZoom <= el.clientHeight;
      let nextTop = Math.min(
        maxTop,
        Math.max(
          0,
          chainFits && card === layout.focus
            ? (activeChain.top - 12) * nextZoom
            : card.h * nextZoom > el.clientHeight - 40
              ? card.y * nextZoom - 16
              : (card.y + card.h) * nextZoom - el.clientHeight + 24,
        ),
      );
      if (card.h * nextZoom <= el.clientHeight - 40 && nextTop > 0) {
        const viewLeft = nextLeft / nextZoom + 4;
        const viewRight = (nextLeft + el.clientWidth) / nextZoom - 4;
        const viewHeight = el.clientHeight / nextZoom;
        const topY = nextTop / nextZoom;
        const sliced = layout.cards.filter(
          (candidate) =>
            candidate.x + candidate.w > viewLeft &&
            candidate.x < viewRight &&
            candidate.y < topY + 6 &&
            candidate.y + candidate.h > topY - 2,
        );
        if (sliced.length > 0) {
          const pullUpY = Math.max(0, Math.min(...sliced.map((candidate) => candidate.y)) - 12);
          const pushDownY = Math.max(...sliced.map((candidate) => candidate.y + candidate.h)) + 10;
          if (card.y + card.h <= pullUpY + viewHeight - 12) {
            nextTop = Math.min(maxTop, pullUpY * nextZoom);
          } else if (pushDownY <= card.y - 8) {
            nextTop = Math.min(maxTop, pushDownY * nextZoom);
          }
        }
      }
      el.scrollTop = nextTop;
      readViewport();
    },
    [activeChain.bottom, activeChain.top, layout.cards, layout.focus, layout.height, layout.width, posture, readViewport, zoom],
  );

  // Frame at readable zoom on the answer/focus card (or origin in overview mode)
  // once on open or explicit scope/zoom-mode resets — never when resizing drawers.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || !hasPaneSize) return;
    const frameKey = `${studyKey}:${frameRevision}:${behindAnswer}`;
    const target = reveal && reveal !== revealed.current
      ? layout.cards.find((candidate) => candidate.entry?.id === reveal.id)
      : undefined;
    if (target) {
      revealed.current = reveal;
      framedKeyRef.current = frameKey;
      bringIntoView(target);
      return;
    }
    if (framedKeyRef.current !== frameKey) {
      framedKeyRef.current = frameKey;
      if (
        posture === 'overview' ||
        (layout.width * zoom <= paneSize.width + 4 && layout.height * zoom <= paneSize.height + 4)
      ) {
        el.scrollLeft = 0;
        el.scrollTop = 0;
        readViewport();
      } else {
        bringIntoView(layout.focus, zoom);
      }
      return;
    }
    const point = anchor.current;
    const prev = prevScaleRef.current;
    if (point) {
      anchor.current = null;
      el.scrollLeft = point.x * zoom - point.left;
      el.scrollTop = point.y * zoom - point.top;
      readViewport();
    } else if (prev && prev.height !== layout.height && prev.height > 0) {
      el.scrollTop = prev.top * layout.height / prev.height;
      readViewport();
    }
  }, [
    activeChain.top,
    behindAnswer,
    bringIntoView,
    frameRevision,
    hasPaneSize,
    layout.focus,
    layout.cards,
    layout.height,
    layout.width,
    paneSize.height,
    paneSize.width,
    posture,
    readViewport,
    reveal,
    studyKey,
    zoom,
  ]);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const sync = () => {
      setPaneSize({ width: el.clientWidth, height: el.clientHeight });
      readViewport();
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, [readViewport]);

  const zoomAt = useCallback((next: number | undefined, event?: WheelEvent) => {
    const el = scroller.current;
    if (!el || !next || next === zoom) return;
    const rect = el.getBoundingClientRect();
    const left = event ? event.clientX - rect.left : el.clientWidth / 2;
    const top = event ? event.clientY - rect.top : el.clientHeight / 2;
    const inset = Math.max(0, (el.clientWidth - layout.width * zoom) / 2);
    anchor.current = {
      x: (el.scrollLeft + left - inset) / zoom,
      y: (el.scrollTop + top) / zoom,
      left,
      top,
    };
    setCustomZoom(next);
    setPosture('custom');
  }, [layout.width, zoom]);
  const smaller = ZOOMS.findLast((value) => value < zoom);
  const larger = ZOOMS.find((value) => value > zoom);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const wheel = (event: WheelEvent) => {
      if (!(event.ctrlKey || event.metaKey) || !event.deltaY) return;
      event.preventDefault();
      zoomAt(event.deltaY > 0 ? smaller : larger, event);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [larger, smaller, zoomAt]);

  const endPan = (event: PointerEvent<HTMLDivElement>) => {
    if (pan.current?.id !== event.pointerId) return;
    pan.current = null;
    setDragging(false);
  };
  const resetReadable = () => {
    setCustomZoom(1);
    setPosture('readable');
    setFrameRevision((n) => n + 1);
  };
  const fitAll = () => {
    setScopePref(false);
    setPosture('overview');
    setFrameRevision((n) => n + 1);
  };

  const scopes: { value: boolean; label: string }[] = [
    { value: false, label: t`Whole study` },
    { value: true, label: t`Behind the answer` },
  ];
  const percent = Math.round(zoom * 100);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-slot="science-map">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-4 py-1.5">
        <div
          aria-label={t`How much of the study to draw`}
          className="inline-flex items-center gap-0.5 rounded-md border border-border bg-background/60 p-0.5"
          role="radiogroup"
        >
          {scopes.map((scope) => {
            const disabled = scope.value && !hasAnswer;
            return (
              <button
                aria-checked={behindAnswer === scope.value}
                className={cn(
                  'rounded px-2.5 py-1 text-xs font-medium transition-colors',
                  behindAnswer === scope.value
                    ? 'bg-accent text-accent-foreground'
                    : 'text-muted-foreground hover:bg-hover hover:text-foreground',
                  disabled && 'cursor-not-allowed opacity-60',
                )}
                data-map-scope={scope.value ? 'behind' : 'whole'}
                disabled={disabled}
                key={scope.label}
                onClick={() => {
                  setScopePref(scope.value);
                  resetReadable();
                }}
                role="radio"
                {...hintProps(disabled ? t`The study has no answer yet` : undefined)}
                type="button"
              >
                {scope.label}
              </button>
            );
          })}
        </div>
        <span className="flex-1" />
        <span className="text-xs text-muted-foreground tabular-nums" data-map-count>
          {plural(layout.cards.length, { one: '# card', other: '# cards' })}
        </span>
        <div className="inline-flex shrink-0 items-center gap-1">
          <IconButton
            className="[&_svg]:size-3.5"
            icon={<MinusIcon aria-hidden="true" />}
            label={t`Zoom out`}
            disabled={!smaller}
            onClick={() => zoomAt(smaller)}
          />
          <button
            className="w-11 rounded px-1 py-0.5 text-center text-meta text-muted-foreground tabular-nums transition-colors hover:bg-hover hover:text-foreground"
            data-map-zoom-reset
            onClick={resetReadable}
            type="button"
            {...hintProps(t`Focus on the answer at readable zoom`)}
          >
            {percent}%
          </button>
          <IconButton
            className="[&_svg]:size-3.5"
            icon={<AddIcon aria-hidden="true" />}
            label={t`Zoom in`}
            disabled={!larger}
            onClick={() => zoomAt(larger)}
          />
          <button
            aria-pressed={posture === 'overview'}
            className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-meta hover:bg-hover aria-pressed:bg-accent"
            data-map-fit={posture === 'overview' ? 'overview' : 'readable'}
            onClick={fitAll}
            type="button"
            {...hintProps(t`Fit the whole study`)}
          >
            <Maximize2Icon aria-hidden="true" className="size-3.5" />
            {t`Fit all`}
          </button>
          <IconButton
            aria-pressed={showMinimap}
            className={cn('[&_svg]:size-3.5', showMinimap && 'bg-accent/60 text-foreground')}
            icon={<MapIcon aria-hidden="true" />}
            label={showMinimap ? t`Hide overview map` : t`Show overview map`}
            onClick={() => setMinimapPref(!showMinimap)}
          />
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        <div
          aria-label={t`Map of the study. Drag to pan. Ctrl or ⌘ + scroll to zoom.`}
          className={cn('clio-scrollbar absolute inset-0 overflow-auto select-none [overflow-anchor:none]',
            dragging ? 'cursor-grabbing [&_*]:cursor-grabbing' : 'cursor-grab')}
          data-slot="science-map-scroll"
          onPointerDown={(event) => {
            if (event.button !== 0 || !event.isPrimary || event.pointerType === 'touch') return;
            const el = event.currentTarget;
            const rect = el.getBoundingClientRect();
            if (event.clientX >= rect.left + el.clientWidth || event.clientY >= rect.top + el.clientHeight) return;
            dragged.current = false;
            pan.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop };
            (event.target as Element).setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            const start = pan.current;
            if (!start || event.pointerId !== start.id) return;
            const dx = event.clientX - start.x;
            const dy = event.clientY - start.y;
            if (!dragged.current && Math.hypot(dx, dy) <= 5) return;
            dragged.current = true;
            setDragging(true);
            event.currentTarget.scrollLeft = start.left - dx;
            event.currentTarget.scrollTop = start.top - dy;
          }}
          onPointerUp={endPan}
          onPointerCancel={endPan}
          onLostPointerCapture={endPan}
          onClickCapture={(event) => {
            if (!dragged.current || event.detail === 0) return;
            dragged.current = false;
            event.preventDefault();
            event.stopPropagation();
          }}
          onScroll={readViewport}
          ref={scroller}
          role="region"
          tabIndex={0}
        >
          <div
            className="mx-auto overflow-clip"
            style={{
              width: layout.width * zoom,
              height: layout.height * zoom + (activeChain.top > 36 && posture !== 'overview' ? 72 : 0),
            }}
          >
            <div
              className="relative origin-top-left"
              style={{ width: layout.width, height: layout.height, transform: `scale(${zoom})` }}
            >
              <svg
                aria-hidden="true"
                className="absolute top-0 left-0 fill-none"
                height={layout.height}
                strokeLinejoin="round"
                strokeWidth={1.25}
                viewBox={`0 0 ${layout.width} ${layout.height}`}
                width={layout.width}
              >
                {layout.paths.map((path, index) => (
                  <path
                    className={path.tone === 'warn' ? 'stroke-warning/70' : 'stroke-muted-foreground/60'}
                    d={path.d}
                    data-map-line={path.tone}
                    key={index}
                  />
                ))}
              </svg>
              {layout.cards.map((card) => (
                <MapCardView
                  card={card}
                  key={card.key}
                  limits={limits}
                  onFocusCard={() => {
                    const el = scroller.current;
                    if (!el) return;
                    if (zoom < 1) {
                      anchor.current = { x: card.x + card.w / 2, y: card.y, left: el.clientWidth / 2, top: 16 };
                      setCustomZoom(1);
                      setPosture('custom');
                    } else {
                      el.scrollTo({
                        left: (card.x + card.w / 2) * zoom - el.clientWidth / 2,
                        top: card.y * zoom - 16,
                        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
                      });
                    }
                  }}
                  zoomedOut={zoom < 0.85}
                  onSelectEntry={onSelectEntry}
                  onSelectStop={onSelectStop}
                  selected={Boolean(card.entry && card.entry.id === selected)}
                  view={view}
                />
              ))}
            </div>
          </div>
        </div>
        {showMinimap ? (
          <Minimap
            layout={layout}
            onMove={(left, top) => {
              const el = scroller.current;
              if (!el) return;
              el.scrollLeft = left * zoom;
              el.scrollTop = top * zoom;
            }}
            paneWidth={paneSize.width}
            viewport={viewport}
            zoom={zoom}
          />
        ) : null}
      </div>
    </div>
  );
}

const MINIMAP_FILL = {
  good: 'fill-primary',
  bad: 'fill-destructive',
  warn: 'fill-warning',
  muted: 'fill-muted-foreground/60',
  plain: 'fill-muted-foreground/60',
} as const;

/** Every card as a block in its state's colour, with the part in view outlined. */
function Minimap({
  layout,
  viewport,
  paneWidth,
  zoom,
  onMove,
}: {
  layout: MapLayout;
  viewport: { left: number; top: number; width: number; height: number };
  paneWidth: number;
  zoom: number;
  onMove: (left: number, top: number) => void;
}) {
  const k = MINIMAP_WIDTH / layout.width;
  const height = Math.max(52, Math.min(128, layout.height * k));
  const ky = height / layout.height;
  const cornerClass = useMemo(() => {
    if (viewport.width <= 0 || viewport.height <= 0 || zoom <= 0) return 'bottom-3 right-4';
    const mw = MINIMAP_WIDTH / zoom;
    const mh = height / zoom;
    const padX = 16 / zoom;
    const padY = 12 / zoom;
    const inset = Math.max(0, (paneWidth - layout.width * zoom) / 2) / zoom;
    const candidates = [
      { cls: 'bottom-3 right-4', x: viewport.left + viewport.width - padX - mw, y: viewport.top + viewport.height - padY - mh },
      { cls: 'top-3 right-4', x: viewport.left + viewport.width - padX - mw, y: viewport.top + padY },
      { cls: 'bottom-3 left-4', x: viewport.left + padX, y: viewport.top + viewport.height - padY - mh },
      { cls: 'top-3 left-4', x: viewport.left + padX, y: viewport.top + padY },
    ] as const;
    let best: (typeof candidates)[number]['cls'] = candidates[0].cls;
    let bestOverlap = Number.POSITIVE_INFINITY;
    for (const c of candidates) {
      let overlap = 0;
      for (const card of layout.cards) {
        const cx = card.x + inset;
        const ox = Math.max(0, Math.min(c.x + mw, cx + card.w) - Math.max(c.x, cx));
        const oy = Math.max(0, Math.min(c.y + mh, card.y + card.h) - Math.max(c.y, card.y));
        overlap += ox * oy;
      }
      if (overlap < bestOverlap - 0.5) {
        bestOverlap = overlap;
        best = c.cls;
      }
    }
    return best;
  }, [height, layout.cards, layout.width, paneWidth, viewport.height, viewport.left, viewport.top, viewport.width, zoom]);
  const moveTo = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width * layout.width;
    const y = (event.clientY - box.top) / box.height * layout.height;
    onMove(Math.max(0, x - viewport.width / 2), Math.max(0, y - viewport.height / 2));
  };
  return (
    <div
      className={cn(
        'absolute cursor-crosshair touch-none rounded-lg border border-border bg-popover/95 shadow-sm backdrop-blur-xs',
        cornerClass,
      )}
      data-slot="science-map-minimap"
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        moveTo(event);
      }}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) moveTo(event);
      }}
    >
      <svg
        aria-label={t`The whole study, with the part in view outlined. Drag to move the view.`}
        className="block"
        height={height}
        role="img"
        viewBox={`0 0 ${MINIMAP_WIDTH} ${height}`}
        width={MINIMAP_WIDTH}
      >
        {layout.cards.map((card) => (
          <rect
            className={MINIMAP_FILL[card.tone]}
            data-minimap-card
            height={Math.max(2, card.h * ky)}
            key={card.key}
            rx={1}
            width={card.w * k}
            x={card.x * k}
            y={card.y * ky}
          />
        ))}
        <rect
          className="fill-none stroke-foreground"
          data-minimap-view
          height={Math.min(height, viewport.height * ky)}
          strokeWidth={1}
          width={Math.min(MINIMAP_WIDTH, viewport.width * k)}
          x={viewport.left * k}
          y={viewport.top * ky}
        />
      </svg>
    </div>
  );
}

function Kind({
  label,
  state,
  tone,
  hint,
}: {
  label: string;
  state?: string;
  tone?: MapCard['tone'];
  hint?: string;
}) {
  return (
    <span className="block text-meta leading-[18px] font-medium text-muted-foreground">
      {label}
      {state ? (
        <>
          {', '}
          <span className={toneText(tone ?? 'plain')} {...hintProps(hint)}>
            {state}
          </span>
        </>
      ) : null}
    </span>
  );
}

function clamp(lines: number): { WebkitLineClamp: number; display: string; WebkitBoxOrient: 'vertical'; overflow: string } {
  return { WebkitLineClamp: Math.max(1, lines), display: '-webkit-box', WebkitBoxOrient: 'vertical', overflow: 'hidden' };
}

function TargetMark({ check, view }: { check: CheckView; view: StudyView }) {
  const value = check.state === 'met' ? 'pass' : check.state === 'not_met' ? 'fail' : '';
  return (
    <span className="mr-3 inline-flex items-center gap-1 whitespace-nowrap" data-target-mark={check.state}>
      {checkShortName(check, 24, view.humanizeText)}
      <OutcomeMark value={value} />
    </span>
  );
}

function MapCardView({
  card,
  view,
  limits,
  selected,
  onFocusCard,
  zoomedOut,
  onSelectEntry,
  onSelectStop,
}: {
  card: MapCard;
  view: StudyView;
  limits: VerticalSpaceLimits;
  selected: boolean;
  onFocusCard: () => void;
  zoomedOut: boolean;
  onSelectEntry: (entryId: string) => void;
  onSelectStop?: (stopId: string) => void;
}) {
  const body = cardBody(card, view, limits);
  return (
    <button
      aria-pressed={selected}
      className={cn(
        'absolute cursor-pointer overflow-hidden rounded-lg border bg-card px-3 py-2 text-left font-sans text-ui leading-[18px] font-normal text-foreground transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        TONE_BORDER[card.tone],
        selected && 'ring-2 ring-primary',
      )}
      data-map-card={card.kind}
      data-map-entry={card.entry?.id}
      onClick={(event) => {
        if (zoomedOut || event.detail === 2) onFocusCard();
        if (event.detail > 1) return;
        if (card.stop) onSelectStop?.(card.stop.id);
        else if (card.entry) onSelectEntry(card.entry.id);
      }}
      style={{ left: card.x, top: card.y, width: card.w, height: card.h }}
      type="button"
    >
      {body}
    </button>
  );
}

function cardBody(card: MapCard, view: StudyView, limits: VerticalSpaceLimits): ReactNode {
  switch (card.kind) {
    case 'question': {
      const question = card.question;
      if (!question) return null;
      const state =
        question.state === 'concluded'
          ? t`concluded`
          : question.state === 'replaced'
            ? t`replaced by a new question`
            : t`open`;
      const met = question.targets.filter((check) => check.state === 'met').length;
      return (
        <>
          <Kind label={t`Question`} state={state} tone={question.state === 'concluded' ? 'good' : 'plain'} />
          <span className="font-medium break-words" style={clamp(limits.question)}>
            {view.humanizeText(plainProse(question.statement))}
          </span>
          {question.targets.length ? (
            <span className="block text-meta leading-[18px]" style={clamp(limits.targets)}>
              <span className="text-muted-foreground">
                {t`Targets, ${met} of ${question.targets.length} met`}{' '}
              </span>
              {question.targets.map((check) => (
                <TargetMark check={check} key={check.id} view={view} />
              ))}
            </span>
          ) : null}
        </>
      );
    }
    case 'idea': {
      const idea = card.idea;
      if (!idea) return null;
      const origin = originText(view, idea);
      return (
        <>
          <Kind label={t`Idea ${idea.number}`} />
          <span className="break-words" style={clamp(limits.idea)}>
            {view.humanizeText(plainProse(idea.claim))}
          </span>
          {origin ? (
            <span className="block text-meta leading-[18px] text-muted-foreground" style={clamp(limits.origin)}>
              {origin}
            </span>
          ) : null}
        </>
      );
    }
    case 'experiment': {
      const runs = view.runsOf(card.entry?.id ?? '');
      const results = view.results.filter((result) => result.experiment === card.entry?.id);
      const method = typeof card.entry?.fields['method'] === 'string' ? view.humanizeText(card.entry.fields['method']) : '';
      const expState = card.entry ? entryState(card.entry) : undefined;
      return (
        <>
          <Kind
            hint={expState?.hint}
            label={t`Method`}
            state={expState?.label.toLowerCase()}
            tone={card.tone}
          />
          <span className="break-words" style={clamp(limits.method)} {...hintProps(method)}>
            {plainProse(method)}
          </span>
          <span className="mt-1 flex items-center gap-2 text-meta leading-[18px] text-muted-foreground tabular-nums">
            {runs.length ? plural(runs.length, { one: '# run', other: '# runs' }) : t`No runs yet`}
            {results.length ? (
              <span>{plural(results.length, { one: '# result', other: '# results' })}</span>
            ) : null}
            {['pass', 'fail', 'inconclusive'].map((value) => {
              const count = results.filter((result) => result.outcome === value).length;
              return count ? (
                <span className="inline-flex items-center gap-0.5" key={value}>
                  <OutcomeMark value={value} />{count}
                </span>
              ) : null;
            })}
          </span>
        </>
      );
    }
    case 'verdict': {
      const idea = card.idea;
      if (!idea) return null;
      return (
        <>
          <Kind label={t`Verdict`} state={verdictLabel(idea.status).toLowerCase()} tone={card.tone} />
          <span className="break-words" style={clamp(limits.verdict)}>
            {view.humanizeText(idea.reason) || t`No reason was recorded`}
          </span>
        </>
      );
    }
    case 'reframe':
      return (
        <>
          <Kind label={t`Question changed`} />
          <span className="break-words" style={clamp(limits.reframe)}>
            {typeof card.entry?.fields['rationale'] === 'string' ? view.humanizeText(card.entry.fields['rationale']) : ''}
          </span>
        </>
      );
    case 'conflict': {
      const open = card.entry?.status === 'open';
      return (
        <>
          <span className={cn('block text-meta leading-[18px]', open ? 'text-warning' : 'text-muted-foreground')}>
            {open ? t`Open conflict` : t`Conflict, resolved`}
          </span>
          <span className="break-words" style={clamp(limits.conflict)}>
            {typeof card.entry?.fields['description'] === 'string' ? view.humanizeText(card.entry.fields['description']) : ''}
          </span>
        </>
      );
    }
    case 'stop': {
      const stop = card.stop;
      if (!stop) return null;
      const decided = stop.kind === 'decision';
      const who = decided ? answeredByText(stop.answered_by) : '';
      return (
        <>
          <span className="block text-meta leading-[18px] text-warning">
            {decided ? t`Decided by ${who}` : t`Stopped here`}
          </span>
          <span className="break-words" style={clamp(limits.stop)}>
            {stopTitle(stop)}
            {decided ? '' : `, ${stopReasonText(stop)}`}
          </span>
        </>
      );
    }
    case 'answer': {
      const answer = card.entry;
      const claims = supportingClaimsOf(answer);
      const facts = answerFacts(view, answer);
      const unchecked = notCheckedLines(answer);
      return (
        <>
          <Kind label={t({ message: 'Answer', context: 'noun' })} />
          <span className="block text-ui leading-[22px] font-medium break-words" style={clamp(limits.answerLead)}>
            {view.humanizeText(plainProse(answerText(answer)))}
          </span>
          {claims.slice(0, limits.maxClaims).map(({ claim, index }) => (
            <span
              className={cn('block', limits.claim <= 1 ? 'truncate' : 'break-words')}
              key={index}
              style={limits.claim > 1 ? clamp(limits.claim) : undefined}
            >
              {view.humanizeText(plainProse(claim.text))}
            </span>
          ))}
          <span className="block text-meta leading-[18px] text-muted-foreground break-words" style={clamp(limits.facts)}>
            {facts.line ? `${facts.line}. ` : ''}
            {unchecked.length ? t`Not checked: ${view.humanizeText(unchecked.join('; '))}` : ''}
          </span>
        </>
      );
    }
  }
}
