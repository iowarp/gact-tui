import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { FileTextIcon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import { Dialog, DialogTrigger } from '@clio/view-kit/react/dialog';
import { cn } from '@clio/view-kit/react/cn';

import { displayLineBottoms } from './display-line-geometry';
import { ResultDialogContent } from './result-dialog-content';
import { t } from '@lingui/core/macro';

/** Keep a bounded preview; reveal short results once, and open large results separately. */
export function BoundedResult({
  children,
  lines,
  hasMore = false,
  loadMore,
  running = false,
  title = t`Complete result`,
  fullContent,
  separateViewer = false,
  unit = 'lines',
  inlineExpansion = false,
}: {
  children: ReactNode;
  lines: number;
  hasMore?: boolean;
  loadMore?: (signal: AbortSignal) => Promise<void>;
  running?: boolean;
  title?: string;
  fullContent?: ReactNode;
  separateViewer?: boolean;
  unit?: 'lines' | 'items';
  /** Chat operations reveal retained content in place rather than nesting a viewer. */
  inlineExpansion?: boolean;
}) {
  const id = useId();
  const body = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState(false);
  const [bottoms, setBottoms] = useState<number[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    const measure = () => {
      if (unit === 'items') {
        // Clipped task rows must not remain keyboard stops or screen-reader
        // content. inert preserves their geometry for the measured preview.
        element.querySelectorAll<HTMLElement>(':scope > ul > li').forEach((item, index) => {
          item.toggleAttribute('inert', !expanded && index >= lines);
        });
      }
      setBottoms(
        unit === 'items'
          ? Array.from(
              element.querySelectorAll(':scope > ul > li'),
              (item) => item.getBoundingClientRect().bottom - element.getBoundingClientRect().top,
            )
          : displayLineBottoms(element),
      );
      if (running && following.current && viewport.current)
        viewport.current.scrollTop = viewport.current.scrollHeight;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [children, running, unit, expanded, lines]);
  const hidden = bottoms.length > lines || hasMore;
  const separate =
    separateViewer ||
    hasMore ||
    (!inlineExpansion && bottoms.length > Math.max(unit === 'items' ? 10 : 30, lines * 2));
  // Keep the first paint bounded too, including when a hidden activity panel
  // has not yet supplied measurable text rows. Short results still shrink.
  const height = running
    ? lines * 24
    : expanded
      ? undefined
      : (bottoms[lines - 1] ?? bottoms.at(-1) ?? lines * 24);
  const expand = async () => {
    setError('');
    if (hasMore && loadMore) {
      if (request.current && !request.current.signal.aborted) return;
      const controller = new AbortController();
      request.current = controller;
      setLoading(true);
      try {
        await loadMore(controller.signal);
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : t`Unable to load result`);
        return;
      } finally {
        if (request.current === controller) {
          setLoading(false);
          request.current = null;
        }
      }
    }
  };
  return (
    <div className="min-w-0">
      <div
        id={id}
        ref={viewport}
        className={running ? 'overflow-auto' : 'overflow-hidden'}
        role={running ? 'region' : undefined}
        aria-label={running ? t`Live terminal output` : undefined}
        tabIndex={running ? 0 : undefined}
        style={{ maxHeight: height === undefined ? undefined : `${height}px` }}
        onScroll={(event) => {
          const node = event.currentTarget;
          following.current = node.scrollHeight - node.scrollTop - node.clientHeight < 8;
        }}
      >
        <div ref={body} className="tool-presentation-body text-sm leading-6">
          {children}
        </div>
      </div>
      {!running && hidden && !separate ? (
        <Button
          variant="ghost"
          size="sm"
          className={cn(
            'h-7 font-medium text-primary hover:text-primary/80',
            unit === 'items' ? 'border-0 px-0' : 'px-2',
          )}
          aria-controls={id}
          aria-expanded={expanded}
          disabled={loading}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? t`Show less` : t`Show more`}
        </Button>
      ) : null}
      {!running && ((hidden && separate) || open) ? (
        <Dialog
          open={open}
          onOpenChange={(value) => {
            setOpen(value);
            if (!value) request.current?.abort();
          }}
        >
          <DialogTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              className={cn(
                'h-7 font-medium text-primary hover:text-primary/80',
                unit === 'items' ? 'border-0 px-0' : 'px-2',
              )}
              aria-expanded={open}
              onClick={() => void expand()}
            >
              {t`Show more`}
            </Button>
          </DialogTrigger>
          <ResultDialogContent
            icon={<FileTextIcon />}
            title={title}
            footer={
              <>
                {loading ? <p role="status">{t`Loading complete result…`}</p> : null}
                {error ? (
                  <p role="alert" className="text-destructive">
                    {error}
                  </p>
                ) : null}
              </>
            }
          >
            {fullContent ?? children}
          </ResultDialogContent>
        </Dialog>
      ) : null}
      {/* A block starts its hidden text at the result's edge; inline after
          Show less, it ran past a narrow bubble's edge (#885). */}
      <span className="sr-only block" role="status">
        {expanded ? t`Complete result revealed` : ''}
      </span>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
