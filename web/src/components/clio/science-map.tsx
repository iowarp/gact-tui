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
import { AddIcon } from '@/lib/icon-vocabulary';
import { hintProps } from '@/lib/hover-hint';
import { cn } from '@/lib/utils';
import { IconButton } from './primitives/icon-button';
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

const ZOOMS = [0.4, 0.5, 0.65, 0.8, 1, 1.25, 1.5] as const;
const MINIMAP_WIDTH = 200;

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
 * It opens with the answer in view, or the most recently written card.
 */
export function ScienceMap({
  view,
  selected,
  onSelectEntry,
  onSelectStop,
  reveal,
  verticalSpace = 'normal',
}: ScienceMapProps) {
  const [behindAnswer, setBehindAnswer] = useState(false);
  const [showMinimap, setShowMinimap] = useState(false);
  const [zoom, setZoom] = useState(1);
  const userZoomed = useRef(false);
  const hasAnswer = view.questions.some((question) => question.answer);
  const limits = useMemo(() => verticalSpaceLimits(verticalSpace), [verticalSpace]);
  const layout = useMemo(
    () => layoutStudyMap(view, { behindAnswer: behindAnswer && hasAnswer, verticalSpace }),
    [view, behindAnswer, hasAnswer, verticalSpace],
  );
  const scroller = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState({ left: 0, top: 0, width: 0, height: 0 });
  const [paneSize, setPaneSize] = useState({ width: 0, height: 0 });

  const readViewport = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    setViewport({
      left: el.scrollLeft / zoom,
      top: el.scrollTop / zoom,
      width: el.clientWidth / zoom,
      height: el.clientHeight / zoom,
    });
  }, [zoom]);

  const bringIntoView = useCallback(
    (card: MapCard | undefined, nextZoom = zoom) => {
      const el = scroller.current;
      if (!el || !card) return;
      const centeredLeft = (card.x + card.w / 2) * nextZoom - el.clientWidth / 2;
      const readableStartLeft = card.x * nextZoom - 12;
      el.scrollLeft = Math.max(
        0,
        card.w * nextZoom > el.clientWidth - 24 ? readableStartLeft : centeredLeft,
      );
      el.scrollTop = Math.max(0, (card.y + card.h) * nextZoom - el.clientHeight + 24);
      readViewport();
    },
    [readViewport, zoom],
  );

  // Auto-fit when opening or resizing the pane (unless the reader zoomed manually).
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || paneSize.width <= 0 || paneSize.height <= 0 || userZoomed.current) return;
    const fitBoth = Math.min(
      (paneSize.width - 16) / Math.max(1, layout.width),
      (paneSize.height - 16) / Math.max(1, layout.height),
      1,
    );
    const nextZoom = Math.max(0.2, Math.floor(fitBoth * 100) / 100);
    setZoom(nextZoom);
    if (layout.width * nextZoom <= paneSize.width && layout.height * nextZoom <= paneSize.height) {
      el.scrollLeft = 0;
      el.scrollTop = 0;
      readViewport();
    } else {
      bringIntoView(layout.focus, nextZoom);
    }
  }, [behindAnswer, bringIntoView, layout.focus, layout.height, layout.width, paneSize.height, paneSize.width, readViewport]);

  useEffect(() => {
    if (!reveal) return;
    const card = layout.cards.find((candidate) => candidate.entry?.id === reveal.id);
    bringIntoView(card);
  }, [bringIntoView, layout.cards, reveal]);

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

  const step = (direction: 1 | -1) => {
    userZoomed.current = true;
    const index = ZOOMS.findIndex((value) => value >= zoom);
    const next = ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, index + direction))];
    if (next) setZoom(next);
  };
  const fit = () => {
    const el = scroller.current;
    if (!el) return;
    userZoomed.current = false;
    const wanted = Math.min((el.clientWidth - 16) / layout.width, (el.clientHeight - 16) / layout.height, 1);
    setZoom(Math.max(0.2, Math.round(wanted * 100) / 100));
    el.scrollLeft = 0;
    el.scrollTop = 0;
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
                onClick={() => setBehindAnswer(scope.value)}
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
        <IconButton
          className="[&_svg]:size-3.5"
          icon={<MinusIcon aria-hidden="true" />}
          label={t`Zoom out`}
          onClick={() => step(-1)}
        />
        <span className="w-10 text-center font-mono text-xs text-muted-foreground tabular-nums">
          {percent}%
        </span>
        <IconButton
          className="[&_svg]:size-3.5"
          icon={<AddIcon aria-hidden="true" />}
          label={t`Zoom in`}
          onClick={() => step(1)}
        />
        <IconButton
          className="[&_svg]:size-3.5"
          icon={<Maximize2Icon aria-hidden="true" />}
          label={t`Fit the whole study`}
          onClick={fit}
        />
        <IconButton
          aria-pressed={showMinimap}
          className={cn('[&_svg]:size-3.5', showMinimap && 'bg-accent/60 text-foreground')}
          icon={<MapIcon aria-hidden="true" />}
          label={showMinimap ? t`Hide overview map` : t`Show overview map`}
          onClick={() => setShowMinimap((v) => !v)}
        />
      </div>
      <div className="relative min-h-0 flex-1">
        <div
          aria-label={t`Map of the study. Scroll to move around.`}
          className="clio-scrollbar absolute inset-0 overflow-auto"
          data-slot="science-map-scroll"
          onScroll={readViewport}
          ref={scroller}
          role="region"
          tabIndex={0}
        >
          <div className="mx-auto" style={{ width: layout.width * zoom, height: layout.height * zoom }}>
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
            viewport={viewport}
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
  onMove,
}: {
  layout: MapLayout;
  viewport: { left: number; top: number; width: number; height: number };
  onMove: (left: number, top: number) => void;
}) {
  const k = MINIMAP_WIDTH / layout.width;
  const height = Math.max(24, Math.min(180, layout.height * k));
  const ky = height / layout.height;
  const moveTo = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - box.left) / k;
    const y = (event.clientY - box.top) / ky;
    onMove(Math.max(0, x - viewport.width / 2), Math.max(0, y - viewport.height / 2));
  };
  return (
    <div
      className="absolute top-3 right-4 hidden rounded-lg border border-border bg-popover p-1.5 shadow-sm min-[520px]:block"
      data-slot="science-map-minimap"
    >
      <svg
        aria-label={t`The whole study, with the part in view outlined. Drag to move the view.`}
        className="block cursor-pointer touch-none"
        height={height}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          moveTo(event);
        }}
        onPointerMove={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) moveTo(event);
        }}
        onPointerUp={(event) => {
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        }}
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

function Kind({ label, state, tone }: { label: string; state?: string; tone?: MapCard['tone'] }) {
  return (
    <span className="block truncate text-[11px] leading-[18px] text-muted-foreground">
      {label}
      {state ? (
        <>
          {', '}
          <span className={toneText(tone ?? 'plain')}>{state}</span>
        </>
      ) : null}
    </span>
  );
}

function clamp(lines: number): { WebkitLineClamp: number; display: string; WebkitBoxOrient: 'vertical'; overflow: string } {
  return { WebkitLineClamp: Math.max(1, lines), display: '-webkit-box', WebkitBoxOrient: 'vertical', overflow: 'hidden' };
}

function TargetMark({ check }: { check: CheckView }) {
  const value = check.state === 'met' ? 'pass' : check.state === 'not_met' ? 'fail' : '';
  return (
    <span className="mr-3 inline-flex items-center gap-1 whitespace-nowrap" data-target-mark={check.state}>
      {checkShortName(check, 24)}
      <OutcomeMark value={value} />
    </span>
  );
}

function MapCardView({
  card,
  view,
  limits,
  selected,
  onSelectEntry,
  onSelectStop,
}: {
  card: MapCard;
  view: StudyView;
  limits: VerticalSpaceLimits;
  selected: boolean;
  onSelectEntry: (entryId: string) => void;
  onSelectStop?: (stopId: string) => void;
}) {
  const body = cardBody(card, view, limits);
  return (
    <button
      aria-pressed={selected}
      className={cn(
        'absolute overflow-hidden rounded-lg border bg-card px-3 py-2 text-left text-[13px] leading-[18px] text-foreground transition-colors hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        TONE_BORDER[card.tone],
        selected && 'ring-2 ring-primary',
      )}
      data-map-card={card.kind}
      data-map-entry={card.entry?.id}
      onClick={() => {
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
          <span className="font-semibold break-words" style={clamp(limits.question)}>
            {plainProse(question.statement)}
          </span>
          {question.targets.length ? (
            <span className="block text-[11.5px]" style={clamp(limits.targets)}>
              <span className="text-muted-foreground">
                {t`Targets, ${met} of ${question.targets.length} met`}{' '}
              </span>
              {question.targets.map((check) => (
                <TargetMark check={check} key={check.id} />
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
          <span className="font-semibold break-words" style={clamp(limits.idea)}>
            {plainProse(idea.claim)}
          </span>
          {origin ? (
            <span className="block text-[11.5px] text-muted-foreground" style={clamp(limits.origin)}>
              {origin}
            </span>
          ) : null}
        </>
      );
    }
    case 'experiment': {
      const runs = view.runs.filter((run) => run.experiment === card.entry?.id);
      const method = typeof card.entry?.fields['method'] === 'string' ? card.entry.fields['method'] : '';
      return (
        <>
          <Kind label={method || t`Experiment`} />
          {runs.length ? (
            runs.map((run) => (
              <span className="flex items-start gap-1" data-map-run={run.id} key={run.id}>
                <span
                  className={cn('min-w-0 flex-1', limits.run <= 1 ? 'truncate' : 'break-words')}
                  style={limits.run > 1 ? clamp(limits.run) : undefined}
                  {...hintProps(t`Run ${run.number}: ${run.text}`)}
                >
                  {run.text}
                </span>
                {run.outcome ? <OutcomeMark className="mt-0.5" value={run.outcome} /> : null}
              </span>
            ))
          ) : (
            <span className="text-muted-foreground">{t`No runs yet`}</span>
          )}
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
            {idea.reason || t`No reason was recorded`}
          </span>
        </>
      );
    }
    case 'reframe':
      return (
        <>
          <Kind label={t`Question changed`} />
          <span className="break-words" style={clamp(limits.reframe)}>
            {typeof card.entry?.fields['rationale'] === 'string' ? card.entry.fields['rationale'] : ''}
          </span>
        </>
      );
    case 'conflict': {
      const open = card.entry?.status === 'open';
      return (
        <>
          <span className={cn('block text-[11px] leading-[18px]', open ? 'text-warning' : 'text-muted-foreground')}>
            {open ? t`Open conflict` : t`Conflict, resolved`}
          </span>
          <span className="break-words" style={clamp(limits.conflict)}>
            {typeof card.entry?.fields['description'] === 'string' ? card.entry.fields['description'] : ''}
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
          <span className="block text-[11px] leading-[18px] text-warning">
            {decided ? t`Decided by ${who}` : t`Stopped`}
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
          <Kind label={t`Answer`} />
          <span className="block font-voice text-[15px] leading-[22px] break-words" style={clamp(limits.answerLead)}>
            {plainProse(answerText(answer))}
          </span>
          {claims.slice(0, limits.maxClaims).map(({ claim, index }) => (
            <span
              className={cn('block', limits.claim <= 1 ? 'truncate' : 'break-words')}
              key={index}
              style={limits.claim > 1 ? clamp(limits.claim) : undefined}
            >
              {plainProse(claim.text)}
            </span>
          ))}
          <span className="block text-[11.5px] text-muted-foreground break-words" style={clamp(limits.facts)}>
            {facts.line ? `${facts.line}. ` : ''}
            {unchecked.length ? t`Not checked: ${unchecked.join('; ')}` : ''}
          </span>
        </>
      );
    }
  }
}
