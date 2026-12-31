import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import type { FlowDiagramSpec } from '@/hooks/use-flow-presentation';
import { cn } from '@clio/view-kit/react/cn';
import { useInterfaceScale } from '@clio/view-kit/react/theme-values';
import { renderPeleDiagram } from '@clio/view-kit/a2ui/diagram-renderer';
import { fitSvg, markRailroad, scaleSvg } from './flow-railroad-marks';
import { t } from '@lingui/core/macro';

/** Widths are measured in steps of this size so a resize does not redraw on every pixel. */
const WIDTH_STEP = 40;

/**
 * A flow drawn by Pele: the railroad, or the workflow graph with the visible
 * reason it is not a railroad. A railroad node's label is its name; the
 * `st-*` classes (index.css) colour it by state, a running step's outline
 * moves unless the person prefers reduced motion, and its tooltip and
 * accessible name say the state in words. With `onSelect`, each node is a
 * button that selects it. The palette follows the page's theme variables, so
 * a theme change needs no redraw. The source is redrawn whenever the run
 * changes, so steps an editor adds appear in place.
 */
export function FlowDiagram({
  spec,
  fontSize = 13,
  scale = 1,
  className,
  selected,
  openInPanel,
  onSelect,
  onClearSelection,
  active = true,
}: {
  spec: FlowDiagramSpec;
  active?: boolean;
  fontSize?: number;
  /** Draw larger than natural size, up to the available width (full screen). */
  scale?: number;
  className?: string;
  /** The key of the selected node. */
  selected?: string;
  /** The key of the node whose transcript is currently open in the side panel. */
  openInPanel?: string;
  /** Called with a node's key when the person selects it; again to clear it. */
  onSelect?: (key: string) => void;
  /** Called when the person clicks empty space on the map while a node is selected. */
  onClearSelection?: () => void;
}) {
  const id = useId().replaceAll(':', '');
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [containerWidth, setContainerWidth] = useState(0);
  const [scrollState, setScrollState] = useState({ canLeft: false, canRight: false });
  const [geometry, setGeometry] = useState<{ key: string; svg: string } | null>(null);
  const [failed, setFailed] = useState(false);
  const source = spec.kind === 'railroad' ? spec.railroad.source : spec.source;
  const railroad = spec.kind === 'railroad' ? spec.railroad : undefined;
  const selectable = Boolean(railroad && onSelect);
  const isRailroad = Boolean(railroad);
  const measured = width > 0;
  // Preserve readable type for dense graphs too. Fitting the entire SVG into
  // the card can turn a 12px label into 4px; fit modestly or scroll visibly instead.
  const renderWidth = undefined;
  // Pele lays text out in px scaled by Interface size, so a size change redraws.
  const textScale = useInterfaceScale();
  const renderKey = JSON.stringify([source, fontSize, renderWidth, textScale]);
  // Status/selection changes mark a cheap SVG clone. They do not lay out the
  // same railroad again whenever a usage or timer update changes its object.
  const svg = useMemo(() => {
    if (!geometry || geometry.key !== renderKey) return null;
    const element = new DOMParser().parseFromString(geometry.svg, 'image/svg+xml')
      .documentElement as unknown as SVGElement;
    if (railroad) markRailroad(element, railroad, selectable);
    if (scale !== 1) scaleSvg(element, scale, containerWidth || width);
    else if (containerWidth > 0) fitSvg(element, Math.max(0, containerWidth - 2));
    return new XMLSerializer().serializeToString(element);
  }, [geometry, renderKey, railroad, selectable, scale, width, containerWidth]);

  const syncScrollState = useCallback(() => {
    const element = ref.current;
    if (!element) return;
    const maxScroll = element.scrollWidth - element.clientWidth;
    const canLeft = element.scrollLeft > 2;
    const canRight = maxScroll - element.scrollLeft > 2;
    setScrollState((prev) =>
      prev.canLeft === canLeft && prev.canRight === canRight ? prev : { canLeft, canRight },
    );
  }, []);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = (next: number) => {
      setContainerWidth(Math.floor(next));
      setWidth(Math.max(WIDTH_STEP * 6, Math.floor(next / WIDTH_STEP) * WIDTH_STEP));
    };
    update(element.getBoundingClientRect().width);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        update(entry.contentRect.width);
        syncScrollState();
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [syncScrollState]);

  useEffect(() => {
    const frame = requestAnimationFrame(syncScrollState);
    return () => cancelAnimationFrame(frame);
  }, [svg, containerWidth, syncScrollState]);

  const scrollHorizontal = (direction: -1 | 1) => {
    const element = ref.current;
    if (!element) return;
    const delta = Math.max(160, Math.round(element.clientWidth * 0.6));
    element.scrollBy({ left: direction * delta, behavior: 'smooth' });
  };

  const hasGeometry = geometry !== null;
  useEffect(() => {
    if (!measured || (!active && !hasGeometry) || geometry?.key === renderKey) return;
    let cancelled = false;
    // Both forms keep their natural label size and pan on a narrow surface.
    renderPeleDiagram(source, `flow-${id}`, renderWidth, {
      fontSize,
      autoDirection: !isRailroad,
      inheritTheme: true,
      transform: (element) => {
        element.removeAttribute('role');
        // Remove Pele's inline style attribute; stylesheet rules on
        // `.clio-flow-diagram svg` supply all `--_*` palette vars and sizing so
        // Tauri Desktop's nonce-based style-src CSP never drops tracks or markers.
        element.removeAttribute('style');
      },
    })
      .then((html) => {
        if (cancelled) return;
        if (html) {
          setGeometry({ key: renderKey, svg: html });
          setFailed(false);
        } else setFailed(true);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [active, hasGeometry, measured, fontSize, id, isRailroad, renderWidth, renderKey, source, geometry?.key]);

  // The selection and open-in-panel marks are classes on the drawn node, so toggling never redraws.
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    for (const node of element.querySelectorAll('[data-key]')) {
      const key = node.getAttribute('data-key');
      const on = key === selected;
      const opened = Boolean(openInPanel) && key === openInPanel;
      node.classList.toggle('is-selected', on);
      node.classList.toggle('is-open-in-panel', opened);
      if (selectable) node.setAttribute('aria-pressed', String(on));
    }
  }, [openInPanel, selectable, selected, svg]);

  const pick = (event: MouseEvent | KeyboardEvent) => {
    const node = (event.target as Element).closest?.('[data-key]');
    const key = node?.getAttribute('data-key');
    if (!key) {
      if (event.type === 'click' && selected && onClearSelection) {
        onClearSelection();
      }
      return;
    }
    if (!onSelect) return;
    event.preventDefault();
    onSelect(key);
  };
  const html = useMemo(() => ({ __html: svg ?? '' }), [svg]);
  const scrollable = scrollState.canLeft || scrollState.canRight;
  return (
    <figure className={cn('m-0 grid min-w-0 gap-1.5', className)}>
      <div className="relative min-w-0">
        {/* Keyboard selection is on each node (a focusable button); the wrapper only delegates. */}
        {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
        <div
          aria-label={spec.label}
          className={cn(
            'clio-flow-diagram clio-scrollbar max-h-[min(32rem,55vh)] min-w-0 overflow-auto',
            railroad ? 'min-h-10' : 'min-h-24',
            scrollable && 'pb-2',
            selectable && 'is-selectable',
          )}
          onClick={selectable ? pick : undefined}
          onKeyDown={
            selectable
              ? (event) => {
                  if (event.key === 'Enter' || event.key === ' ') pick(event);
                }
              : undefined
          }
          onScroll={syncScrollState}
          ref={ref}
          role={selectable ? 'group' : 'img'}
        >
          {failed && !svg ? (
            <p className="py-2 text-xs text-muted-foreground">
              {t`The diagram could not be drawn; the workflow below carries the same steps.`}
            </p>
          ) : (
            <div aria-hidden={selectable ? undefined : true} dangerouslySetInnerHTML={html} />
          )}
        </div>
        {scrollState.canLeft ? (
          <div className="pointer-events-none absolute inset-y-0 left-0 flex items-center bg-gradient-to-r from-background/95 via-background/70 to-transparent pr-3 pl-0.5">
            <button
              aria-label={t`Scroll flow map left`}
              className="pointer-events-auto inline-flex size-6 cursor-pointer items-center justify-center rounded-full border border-border bg-card/95 text-foreground shadow-xs transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => scrollHorizontal(-1)}
              type="button"
            >
              <ChevronLeftIcon aria-hidden="true" className="size-3.5" />
            </button>
          </div>
        ) : null}
        {scrollState.canRight ? (
          <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center bg-gradient-to-l from-background/95 via-background/70 to-transparent pr-0.5 pl-3">
            <button
              aria-label={t`Scroll flow map right`}
              className="pointer-events-auto inline-flex size-6 cursor-pointer items-center justify-center rounded-full border border-border bg-card/95 text-foreground shadow-xs transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => scrollHorizontal(1)}
              type="button"
            >
              <ChevronRightIcon aria-hidden="true" className="size-3.5" />
            </button>
          </div>
        ) : null}
      </div>
      {spec.kind === 'graph' ? (
        <figcaption className="text-xs text-muted-foreground">{spec.note}</figcaption>
      ) : null}
    </figure>
  );
}
