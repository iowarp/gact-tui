import {
  memo,
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { ArrowLeftIcon, PanelRightCloseIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { IconButton } from './icon-button';
import { t } from '@lingui/core/macro';

export interface DetailPaneProps {
  /** Glyph before the title, as in a dialog's title row. */
  icon?: ReactNode;
  title: string;
  /** Icon buttons in the title row, before the collapse-pane control. */
  actions?: ReactNode;
  /** A segmented control or text tabs under the title row. */
  tabs?: ReactNode;
  /** Close-pane control and Esc (with focus in the pane) call this. */
  onClose: () => void;
  children: ReactNode;
  className?: string;
}

/**
 * Detail pane (E): the details of one list row, opened beside the list with
 * Enter rather than over it. Same title row as a dialog. It takes focus when it
 * opens and hands it back to the opener when it closes. Esc inside the pane
 * closes the pane only; the window around it stays open.
 */
export const DetailPane = memo(function DetailPane({
  icon,
  title,
  actions,
  tabs,
  onClose,
  children,
  className,
}: DetailPaneProps) {
  const titleId = useId();
  const pane = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const node = pane.current;
    const active = document.activeElement;
    // A StrictMode re-run finds focus already in the pane; keep the first opener.
    if (active instanceof HTMLElement && !node?.contains(active)) opener.current = active;
    node?.focus({ preventScroll: true });
    return () => {
      const now = document.activeElement;
      const focusWasInside = !now || now === document.body || node?.contains(now);
      const target = opener.current;
      if (!focusWasInside || !target) return;
      // Under 40rem the list stays hidden until this commit ends, and a hidden opener can't take focus.
      queueMicrotask(() => {
        if (!node?.isConnected && target.isConnected) target.focus({ preventScroll: true });
      });
    };
  }, []);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.key !== 'Escape') return;
      // A menu portaled from inside the pane bubbles here through React; it closes itself.
      if (!event.currentTarget.contains(event.target as Node)) return;
      event.stopPropagation();
      onClose();
    },
    [onClose],
  );

  return (
    <aside
      aria-labelledby={titleId}
      className={cn('flex min-h-0 min-w-0 flex-1 flex-col bg-background outline-none', className)}
      data-escape-scope=""
      data-slot="detail-pane"
      onKeyDown={onKeyDown}
      ref={pane}
      tabIndex={-1}
    >
      {/* `--detail-gutter` matches the page's when the pane replaces its list, so they line up. */}
      <div className="flex h-12 shrink-0 items-center gap-2.5 pr-[calc(var(--detail-gutter,1rem)*0.625)] pl-[var(--detail-gutter,1rem)]">
        {/* Replacing the list on narrow screens, the pane offers Back to the list instead of a collapse button. */}
        <IconButton
          className="-ms-1.5 hidden @max-[60rem]/list-detail:group-data-[list-mode=default]/list-detail:inline-flex @max-[40rem]/list-detail:group-data-[list-mode=compact]/list-detail:inline-flex [[data-narrow-behavior=overlay]_&]:hidden"
          icon={<ArrowLeftIcon />}
          label={t`Back to the list`}
          onClick={onClose}
        />
        {icon ? (
          <span aria-hidden="true" className="flex shrink-0 text-muted-foreground [&_svg]:size-4">
            {icon}
          </span>
        ) : null}
        <h2
          className="min-w-0 flex-1 truncate text-[0.875rem] font-semibold"
          id={titleId}
          title={title}
        >
          {title}
        </h2>
        {actions}
        <IconButton
          className="@max-[60rem]/list-detail:group-data-[list-mode=default]/list-detail:hidden @max-[40rem]/list-detail:group-data-[list-mode=compact]/list-detail:hidden [[data-narrow-behavior=overlay]_&]:inline-flex"
          icon={<PanelRightCloseIcon />}
          label={t`Close details`}
          onClick={onClose}
        />
      </div>
      {tabs ? (
        <div className="flex min-w-0 shrink-0 px-[var(--detail-gutter,1rem)] pb-2">{tabs}</div>
      ) : null}
      {/* A container, so rows and lists inside size to the pane rather than the whole list-detail. */}
      <div className="clio-scrollbar @container min-h-0 flex-1 overflow-y-auto px-[var(--detail-gutter,1rem)] pb-3 text-ui">
        {children}
      </div>
    </aside>
  );
});

/**
 * A list with an optional detail pane beside it, 50% of the width. When the
 * container is under 60rem the pane replaces the list until it closes so the
 * list and detail view never squeeze into narrow columns.
 * A host that pads its page sets `--settings-gutter` to that padding: the pane
 * then runs to the host's right edge and the list keeps the room.
 */
export function ListDetailLayout({
  list,
  detail,
  narrowBehavior = 'replace',
  compactList = false,
  onCloseDetail,
  className,
}: {
  list: ReactNode;
  /** The open `DetailPane`, or nothing. */
  detail?: ReactNode;
  /**
   * Under 60rem, either replace the list (`replace`, default) or float the
   * detail pane as a right-side overlay over the list (`overlay`) so tables
   * stay visible underneath.
   */
  narrowBehavior?: 'replace' | 'overlay';
  /**
   * When true and a detail pane is open, the list narrows to a compact rail
   * (e.g. names only) and the detail pane takes the remaining width, staying
   * side-by-side down to 40rem.
   */
  compactList?: boolean;
  /** Called when clicking outside the overlay detail pane on narrow screens. */
  onCloseDetail?: () => void;
  className?: string;
}) {
  const open = Boolean(detail);
  const overlay = narrowBehavior === 'overlay';
  const compact = compactList && open;
  return (
    <div
      className={cn(
        'group/list-detail @container/list-detail relative flex min-h-0 min-w-0',
        className,
      )}
      data-list-mode={compactList ? 'compact' : 'default'}
      data-narrow-behavior={narrowBehavior}
      data-slot="list-detail"
    >
      <div
        className={cn(
          'min-w-0',
          compact ? 'w-[13.5rem] shrink-0 pe-3' : 'flex-1',
          open &&
            !overlay &&
            (compactList ? '@max-[40rem]/list-detail:hidden' : '@max-[60rem]/list-detail:hidden'),
        )}
      >
        {list}
      </div>
      {open && overlay && onCloseDetail ? (
        <div
          aria-hidden="true"
          className="fixed inset-x-0 top-[var(--window-header-height,0px)] bottom-0 z-30 hidden bg-background/15 @max-[60rem]/list-detail:block"
          data-slot="list-detail-backdrop"
          onClick={onCloseDetail}
        />
      ) : null}
      {open ? (
        <div
          className={cn(
            '-me-[var(--settings-gutter,0px)] flex min-w-0 border-l border-border',
            compact ? 'flex-1' : 'w-[42%] max-w-[30rem] shrink-0',
            overlay
              ? '@max-[60rem]/list-detail:fixed @max-[60rem]/list-detail:top-[var(--window-header-height,0px)] @max-[60rem]/list-detail:right-0 @max-[60rem]/list-detail:bottom-0 @max-[60rem]/list-detail:z-40 @max-[60rem]/list-detail:me-0 @max-[60rem]/list-detail:w-[min(23rem,calc(100%-1.5rem))] @max-[60rem]/list-detail:max-w-none @max-[60rem]/list-detail:bg-background @max-[60rem]/list-detail:shadow-xl'
              : compactList
                ? '@max-[40rem]/list-detail:-mx-[var(--settings-gutter,0px)] @max-[40rem]/list-detail:w-auto @max-[40rem]/list-detail:max-w-none @max-[40rem]/list-detail:flex-1 @max-[40rem]/list-detail:border-l-0 @max-[40rem]/list-detail:[--detail-gutter:var(--settings-gutter,1rem)]'
                : '@max-[60rem]/list-detail:-mx-[var(--settings-gutter,0px)] @max-[60rem]/list-detail:w-auto @max-[60rem]/list-detail:max-w-none @max-[60rem]/list-detail:flex-1 @max-[60rem]/list-detail:border-l-0 @max-[60rem]/list-detail:[--detail-gutter:var(--settings-gutter,1rem)]',
          )}
        >
          {detail}
        </div>
      ) : null}
    </div>
  );
}
