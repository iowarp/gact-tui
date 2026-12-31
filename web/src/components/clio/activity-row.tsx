import {
  forwardRef,
  memo,
  useCallback,
  useState,
  type FocusEvent,
  type HTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { ChevronRightIcon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { canDeferHoverControls } from '@/lib/hover-deferral';
import { InfoIcon } from '@clio/view-kit/react/icon-vocabulary';
import { cn } from '@clio/view-kit/react/cn';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { ListRow } from './primitives/list-row';
import { t } from '@lingui/core/macro';

export type ActivityOutcomeTone = 'error' | 'warning' | 'muted';

export interface ActivityRowProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  /** The leading chevron (ActivityDisclosure); the 12px column stays when absent. */
  disclosure?: ReactNode;
  icon: ReactNode;
  /** What happened, in words: "Run command", "Delegate", "Thought for 6 seconds". */
  name: ReactNode;
  /** What it happened to, in the spec's argument style (`.ag`: 11.5px mono, muted). */
  argument?: ReactNode;
  /** Full argument on hover when it is cut. */
  argumentTitle?: string;
  /** An agent or entity the row opens (accent, underlined). */
  link?: ReactNode;
  /**
   * A count or extent recap ("1 file matches", "Lines 1-40"): muted, after
   * the argument. It takes what the argument leaves and drops out of a narrow
   * row; outcome words never shrink.
   */
  recap?: ReactNode;
  recapTitle?: string;
  /**
   * The recap is the row's result (what a script called, whether the model saw an
   * image): it keeps its words and the argument gives up its room first.
   */
  recapLeads?: boolean;
  /** A short result word: "exit 1", "12 hits", "waiting for you". */
  outcome?: ReactNode;
  outcomeTone?: ActivityOutcomeTone;
  outcomeTitle?: string;
  /** Extra marks between the text and the badge (an attention share). */
  marks?: ReactNode;
  /** Fixed 58px: a Tag such as Sandbox or Blocked. */
  badge?: ReactNode;
  /** Hover actions (44px): copy and open in the right pocket. */
  actions?: ReactNode;
  /** Fixed 44px mono, right-aligned. */
  elapsed?: ReactNode;
  /** Fixed 16px: StatusIndicator with `mark="glyph"`. */
  status?: ReactNode;
  /** Fixed 26px ⓘ; rows without one (thinking) keep the space. */
  info?: ReactNode;
  /** Allow the row's name and trailing outcome to wrap at narrow widths (run summaries). */
  wrapName?: boolean;
  /** Opening or closing from the row (click on empty space, → and ←). */
  onOpenChange?: (open: boolean) => void;
  open?: boolean;
}

const OUTCOME_TONE: Record<ActivityOutcomeTone, string> = {
  error: 'text-destructive',
  warning: 'text-warning',
  muted: 'text-muted-foreground',
};

const ROW_SELECTOR = '[data-activity-row]';

/**
 * One 28px line of agent activity in the transcript: a tool call, a delegate,
 * a thought, a task. Name, argument and outcome read left to right; badge,
 * hover actions, elapsed, status and ⓘ sit in fixed columns at the right edge
 * so rows line up and hover never moves anything. Nothing wraps; the argument
 * ends in an ellipsis.
 *
 * Keys with a row focused: ↑ ↓ move, → ← open and close, I technical details,
 * Alt+Enter the right pocket, Ctrl+C copy.
 */
export const ActivityRow = memo(
  forwardRef<HTMLDivElement, ActivityRowProps>(function ActivityRow(
    {
      disclosure,
      icon,
      name,
      argument,
      argumentTitle,
      link,
      recap,
      recapTitle,
      recapLeads = false,
      outcome,
      outcomeTone = 'error',
      outcomeTitle,
      marks,
      badge,
      actions,
      elapsed,
      status,
      info,
      wrapName = false,
      onOpenChange,
      open,
      className,
      onKeyDown,
      onClick,
      onPointerEnter,
      onFocus,
      // The row is no button; its disclosure carries the expanded state. On the
      // row itself aria-expanded is a critical axe violation (aria-allowed-attr).
      'aria-expanded': _expanded,
      ...rest
    },
    ref,
  ) {
    // Hover actions mount when the pointer or focus first reaches the row, so a long
    // transcript does not carry every row's hidden buttons. Focus arms them before a
    // key press, so Ctrl+C and Alt+Enter still find them.
    const [armed, setArmed] = useState(() => !canDeferHoverControls());
    const hasOutcome = outcome !== undefined && outcome !== null && outcome !== '';
    const hasRecap = recap !== undefined && recap !== null && recap !== '';
    const hasTarget =
      Boolean(link) || (argument !== undefined && argument !== null && argument !== '');
    const handlePointerEnter = useCallback(
      (event: PointerEvent<HTMLDivElement>) => {
        onPointerEnter?.(event);
        setArmed(true);
      },
      [onPointerEnter],
    );
    const handleFocus = useCallback(
      (event: FocusEvent<HTMLDivElement>) => {
        onFocus?.(event);
        setArmed(true);
      },
      [onFocus],
    );
    const handleKeyDown = useCallback(
      (event: KeyboardEvent<HTMLDivElement>) => {
        onKeyDown?.(event);
        if (event.defaultPrevented) return;
        const row = event.currentTarget;
        const fromRow = event.target === row;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          const rows = Array.from(
            (row.closest('[role="log"]') ?? document).querySelectorAll<HTMLElement>(ROW_SELECTOR),
          );
          const next = rows[rows.indexOf(row) + (event.key === 'ArrowDown' ? 1 : -1)];
          if (next) {
            event.preventDefault();
            next.focus();
          }
        } else if ((event.key === 'ArrowRight' || event.key === 'ArrowLeft') && onOpenChange) {
          if (open === (event.key === 'ArrowRight')) return;
          event.preventDefault();
          onOpenChange(event.key === 'ArrowRight');
        } else if (
          fromRow &&
          (event.key === 'i' || event.key === 'I') &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.altKey
        ) {
          const button = row.querySelector<HTMLElement>('[data-slot="activity-info"]');
          if (button) {
            event.preventDefault();
            button.click();
          }
        } else if (fromRow && event.key === 'Enter' && event.altKey) {
          const button = row.querySelector<HTMLElement>('[data-activity-action="open"]');
          if (button) {
            event.preventDefault();
            button.click();
          }
        } else if (fromRow && event.key === 'Enter' && onOpenChange) {
          event.preventDefault();
          onOpenChange(!open);
        } else if (fromRow && event.key === 'c' && (event.ctrlKey || event.metaKey)) {
          if (window.getSelection()?.toString()) return;
          const button = row.querySelector<HTMLElement>('[data-activity-action="copy"]');
          if (button) {
            event.preventDefault();
            button.click();
          }
        }
      },
      [onKeyDown, onOpenChange, open],
    );
    const handleClick = useCallback(
      (event: MouseEvent<HTMLDivElement>) => {
        onClick?.(event);
        if (event.defaultPrevented || !onOpenChange) return;
        // Empty space on the row opens it; its links and buttons do their own thing.
        const target = event.target as HTMLElement;
        if (target.closest('button, a, [role="button"], [role="link"], input')) return;
        if (window.getSelection()?.toString()) return;
        onOpenChange(!open);
      },
      [onClick, onOpenChange, open],
    );
    return (
      <TooltipProvider>
        <ListRow
          ref={ref}
          variant="activity"
          tabIndex={-1}
          data-activity-row=""
          data-slot="activity-row"
          leading={disclosure}
          icon={icon}
          title={name}
          titleCollapses={false}
          titleHolds={hasTarget}
          wrapTitle={wrapName}
          description={
            hasTarget || hasRecap || hasOutcome ? (
              <>
                {link ? (
                  // The agent name stays whole when it fits; if the row is narrower, it ends in …
                  // It takes the room before the argument does.
                  <span className="flex w-0 min-w-0 max-w-fit grow-[100] items-center [&>*]:min-w-0 [&>*]:max-w-[16rem]">
                    {link}
                  </span>
                ) : null}
                {argument !== undefined && argument !== null && argument !== '' ? (
                  <span
                    data-slot="activity-argument"
                    data-hint={argumentTitle}
                    // Every row splits function and input the same way: the name in the
                    // foreground, the input in the spec's argument style, with no separator.
                    // The target takes the room before a count recap beside it does.
                    className="w-0 min-w-0 max-w-fit grow-[100] truncate font-mono text-label text-muted-foreground has-[[data-long-label]]:min-w-[min(11ch,50%)]"
                  >
                    {argument}
                  </span>
                ) : null}
                {hasRecap ? (
                  <span
                    data-slot="activity-metadata"
                    data-hint={recapTitle}
                    // Secondary detail folds first (conversation-states, "When space is
                    // narrow"): it takes what the target leaves, and a narrow row drops it.
                    // A leading recap keeps its natural width (up to most of the row).
                    className={cn(
                      'min-w-0 truncate text-label text-muted-foreground @max-[480px]/activity:hidden',
                      // A trailing recap keeps a few readable letters and its …, never a sliver of a glyph.
                      recapLeads ? 'max-w-[75%] shrink-0' : 'w-0 min-w-[min(8ch,30%)] max-w-fit grow',
                    )}
                  >
                    {recap}
                  </span>
                ) : null}
                {hasOutcome ? (
                  <span
                    data-slot="activity-outcome"
                    data-hint={outcomeTitle}
                    className={cn(
                      'flex shrink-0 items-center gap-2 text-label',
                      OUTCOME_TONE[outcomeTone],
                    )}
                  >
                    {outcome}
                  </span>
                ) : null}
              </>
            ) : undefined
          }
          columns={
            marks ? <span className="flex shrink-0 items-center gap-1">{marks}</span> : undefined
          }
          badge={badge ?? null}
          actions={armed ? (actions ?? null) : null}
          meta={elapsed ?? null}
          metaYields={hasOutcome}
          status={status}
          info={info}
          onKeyDown={handleKeyDown}
          onClick={handleClick}
          onPointerEnter={actions && !armed ? handlePointerEnter : onPointerEnter}
          onFocus={actions && !armed ? handleFocus : onFocus}
          className={cn(
            onOpenChange && 'cursor-pointer',
            // Tab lands on the chevron; the spec draws that focus on the whole row.
            'has-[[data-slot=activity-disclosure]:focus-visible]:bg-hover has-[[data-slot=activity-disclosure]:focus-visible]:ring-[1.5px] has-[[data-slot=activity-disclosure]:focus-visible]:ring-ring has-[[data-slot=activity-disclosure]:focus-visible]:ring-inset',
            className,
          )}
          {...rest}
        />
      </TooltipProvider>
    );
  }),
);

/** The leading chevron: opens and closes the row's body. */
export function ActivityDisclosure({
  open,
  label,
  disabled,
  onClick,
  asChildTrigger,
}: {
  open: boolean;
  /** "Expand Run command" / "Collapse Run command". */
  label: string;
  disabled?: boolean;
  onClick?: () => void;
  /** Wrap for a Radix CollapsibleTrigger. */
  asChildTrigger?: (button: ReactNode) => ReactNode;
}) {
  const button = (
    <Button
      variant="ghost"
      aria-label={label}
      aria-expanded={open}
      disabled={disabled}
      onClick={onClick}
      data-slot="activity-disclosure"
      className="relative size-auto h-4.5 w-3 rounded-[3px] p-0 text-faint before:absolute before:-inset-1.5 hover:bg-transparent hover:text-foreground focus-visible:border-transparent focus-visible:text-foreground focus-visible:ring-0 disabled:opacity-0 aria-expanded:bg-transparent aria-expanded:text-faint aria-expanded:hover:text-foreground dark:hover:bg-transparent"
    >
      <ChevronRightIcon
        aria-hidden="true"
        className={cn('size-3 motion-safe:transition-transform', open && 'rotate-90')}
      />
    </Button>
  );
  return asChildTrigger ? asChildTrigger(button) : button;
}

/** The ⓘ: technical details for the row (command, input, result, timing). */
export const ActivityInfoButton = forwardRef<
  HTMLButtonElement,
  { label: string; onClick?: () => void; hint?: string }
>(function ActivityInfoButton(
  { label, onClick, hint = t`View command, input, result, and timing`, ...rest },
  ref,
) {
  return (
    <NamedTooltip label={hint} side="top">
      <Button
        ref={ref}
        variant="ghost"
        aria-label={label}
        data-slot="activity-info"
        onClick={onClick}
        className="size-[26px] rounded-[5px] p-0 text-muted-foreground hover:bg-hover hover:text-foreground [&_svg]:size-3.5"
        {...rest}
      >
        <InfoIcon aria-hidden="true" className="size-3.5" />
      </Button>
    </NamedTooltip>
  );
});

/** The activity a row started (a delegate's calls, a script's calls), one step in. */
export function ActivityNest({
  children,
  label,
  heading,
  hidden = 0,
  onShowAll,
  showAllLabel,
  flat = false,
}: {
  children: ReactNode;
  label: string;
  /** A quiet line above the rows that says where they came from ("4 calls from this script"). */
  heading?: ReactNode;
  /** Rows not shown; adds a "Show all N" line. */
  hidden?: number;
  onShowAll?: () => void;
  showAllLabel?: string;
  /**
   * Render the rows in place, not one step in. The element stays the same, so
   * rows keep their state when a parent starts or stops nesting them.
   */
  flat?: boolean;
}) {
  return (
    <div
      role={flat ? undefined : 'group'}
      aria-label={flat ? undefined : label}
      data-slot={flat ? undefined : 'activity-nest'}
      className={flat ? 'contents' : 'ml-[15px] min-w-0 border-l border-border pl-1.5'}
    >
      {heading && !flat ? (
        <p
          aria-hidden="true"
          data-slot="activity-nest-heading"
          className="flex h-6 min-w-0 items-center gap-1.5 pl-[30px] text-label whitespace-nowrap text-muted-foreground"
        >
          {heading}
        </p>
      ) : null}
      {children}
      {hidden > 0 && onShowAll ? (
        <Button
          variant="ghost"
          onClick={onShowAll}
          className="h-auto rounded-[4px] px-2 py-1 text-label font-normal text-muted-foreground hover:bg-hover hover:text-foreground"
        >
          {showAllLabel ?? t`Show all ${hidden}`}
        </Button>
      ) : null}
    </div>
  );
}

/** The opened row: a framed body under the row, aligned with its name. */
export function ActivityBody({
  children,
  label,
  framed = true,
  className,
}: {
  children: ReactNode;
  label: string;
  /** Prose (a thought) reads unframed; results and files sit in a frame. */
  framed?: boolean;
  className?: string;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      data-slot="activity-body"
      className={cn(
        'mt-0.5 mb-2 ml-[30px] min-w-0 text-ui [overflow-wrap:anywhere]',
        framed && 'overflow-hidden rounded-lg border border-border bg-background',
        className,
      )}
    >
      {children}
    </div>
  );
}
