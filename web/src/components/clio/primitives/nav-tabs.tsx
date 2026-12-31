import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type SVGProps,
} from 'react';
import { ChevronDownIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { cn } from '@clio/view-kit/react/cn';
import { interfaceScale, useInterfaceScale } from '@clio/view-kit/react/theme-values';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { MenuRow } from './menu-row';
import {
  CLOSED_TAB,
  LIST_TRIGGER,
  OPEN_TAB_CHROME,
  OPEN_TAB_ICON,
  nameFloor,
  oneLineWidth,
} from './nav-tabs-measure';
import { t, ph } from '@lingui/core/macro';

export interface NavTab {
  id: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  to: string;
  /** Router state carried to the tab (where to return to). */
  state?: unknown;
}

/**
 * Places within one page, as links: icon only, and the open tab adds its
 * name over a 2px primary underline; tabs fill the bar's height. When the bar has room
 * for every name on one line, every tab shows its name. Every closed tab keeps its name on hover and as its accessible name,
 * so the strip never wraps and nothing is unexplained. When the strip is squeezed,
 * closed tabs furthest from the open one go into an "N ▾" list at its end, so the
 * open tab keeps its whole name (spec: "Icons past the edge go into a list. The
 * open tab stays"). Only when even the folded strip is too narrow does the name
 * wrap, whole, between its words, with the list under it; it never gets narrower
 * than its longest word. Pair it with the catalog's previous-tab and next-tab keys
 * on the page that owns it.
 */
export const NavTabs = memo(function NavTabs({
  label,
  tabs,
  active,
  className,
}: {
  /** Names the strip for assistive technology ("Infrastructure sections"). */
  label: string;
  tabs: readonly NavTab[];
  active: string;
  className?: string;
}) {
  const navRef = useRef<HTMLElement>(null);
  const activeIndex = tabs.findIndex((tab) => tab.id === active);
  const closedCount = tabs.length - (activeIndex >= 0 ? 1 : 0);
  const [fit, setFit] = useState(closedCount);
  // Every tab shows its name when the whole strip fits with names.
  const [labelled, setLabelled] = useState(false);
  // Re-measures when Interface size changes; the measure reads the live size itself.
  const scaleKey = useInterfaceScale();
  // Closed tabs nearest the open one stay longest; the earlier one wins a tie.
  const priority = useMemo(
    () =>
      tabs
        .map((_, index) => index)
        .filter((index) => index !== activeIndex)
        .sort((a, b) => Math.abs(a - activeIndex) - Math.abs(b - activeIndex) || a - b),
    [tabs, activeIndex],
  );
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => {
      const width = nav.clientWidth;
      if (!width) {
        setLabelled(false);
        return setFit(closedCount);
      }
      const name = nav.querySelector<HTMLElement>('[data-tab-name]');
      const scale = interfaceScale();
      const closed = CLOSED_TAB * scale;
      // The name wraps between words, never letter by letter. When it cannot stay on one
      // line beside the "N ▾" list, the list goes under it and the name has the width.
      const open = name ? OPEN_TAB_CHROME * scale + oneLineWidth(name) + 1 : 0;
      const wraps = closedCount > 0 && open + LIST_TRIGGER * scale > width;
      nav.toggleAttribute('data-name-wraps', wraps);
      let tight = false;
      if (name) {
        const chrome =
          OPEN_TAB_CHROME * scale + 1 + (wraps || !closedCount ? 0 : LIST_TRIGGER * scale);
        const floor = nameFloor(name);
        // A longest word that cannot fit beside the open tab's icon takes the icon's room.
        tight = floor > width - chrome;
        const room = width - chrome + (tight ? OPEN_TAB_ICON * scale : 0);
        name.style.minWidth = `${Math.min(floor, Math.max(0, room))}px`;
      }
      nav.toggleAttribute('data-name-tight', tight);
      const names = [...nav.querySelectorAll<HTMLElement>('[data-tab-ruler] > span')];
      const named =
        open +
        names
          .filter((_, index) => index !== activeIndex)
          .reduce((sum, item) => sum + OPEN_TAB_CHROME * scale + item.getBoundingClientRect().width + 3, 0);
      setLabelled(Boolean(name) && closedCount > 0 && named <= width);
      if (open + closedCount * closed <= width) return setFit(closedCount);
      setFit(Math.max(0, Math.floor((width - open - LIST_TRIGGER * scale) / closed)));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    // The open tab's name resizes with the root font size even when the bar does not.
    const name = nav.querySelector<HTMLElement>('[data-tab-name]');
    if (name) observer.observe(name);
    return () => observer.disconnect();
  }, [tabs, active, activeIndex, closedCount, scaleKey]);
  const shown = new Set(priority.slice(0, fit));
  const listed = tabs.filter((_, index) => index !== activeIndex && !shown.has(index));
  return (
    <nav
      aria-label={label}
      data-slot="nav-tabs"
      ref={navRef}
      className={cn(
        'relative flex min-w-0 shrink-0 items-center gap-1 self-stretch whitespace-nowrap data-name-wraps:flex-wrap',
        className,
      )}
    >
      {tabs.map(({ id, label: tabLabel, icon: Icon, to, state }, index) => {
        const current = index === activeIndex;
        if (!current && !shown.has(index)) return null;
        const link = (
          <Link
            aria-current={current ? 'page' : undefined}
            aria-label={tabLabel}
            className={cn(
              'relative flex min-h-8 shrink-0 items-center gap-1.5 rounded-[7px] border border-transparent px-2 text-menu font-normal text-muted-foreground transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/70',
              !current &&
                'hover:bg-menu-highlight/65 hover:text-foreground dark:hover:bg-muted/85',
              !current && labelled && 'pr-2.5',
              current &&
                'min-w-0 shrink border-input bg-popover pr-2.5 font-semibold text-foreground shadow-xs dark:bg-menu-highlight dark:shadow-none',
            )}
            key={id}
            state={state}
            to={to}
          >
            <Icon
              aria-hidden="true"
              className={cn('size-3.5 shrink-0', current && 'in-data-name-tight:hidden')}
            />
            {current ? (
              <span
                className="min-w-0 py-1 leading-tight break-words whitespace-normal [word-break:auto-phrase] [line-break:strict]"
                data-tab-name=""
              >
                {tabLabel}
              </span>
            ) : labelled ? (
              <span className="py-1 leading-tight">{tabLabel}</span>
            ) : null}
          </Link>
        );
        return current || labelled ? (
          link
        ) : (
          <NamedTooltip key={id} label={tabLabel}>
            {link}
          </NamedTooltip>
        );
      })}
      {/* Measures each name on one line, so the strip knows when every tab can be named. */}
      <span
        aria-hidden="true"
        className="invisible absolute top-0 left-0 flex h-0 w-max overflow-hidden text-menu whitespace-nowrap"
        data-tab-ruler=""
      >
        {tabs.map((tab) => (
          <span className="font-medium" key={tab.id}>
            {tab.label}
          </span>
        ))}
      </span>
      {listed.length ? (
        <DropdownMenu modal={false}>
          <NamedTooltip label={t`${ph({ count: listed.length })} more`}>
            <DropdownMenuTrigger
              data-tab-list=""
              aria-label={t`${ph({ count: listed.length })} more: ${ph({ tabs: listed.map((tab) => tab.label).join(', ') })}`}
              className="ml-auto flex h-[26px] shrink-0 items-center gap-[3px] self-center rounded-md px-1.5 text-label text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring data-[state=open]:bg-accent data-[state=open]:text-foreground"
            >
              {listed.length}
              <ChevronDownIcon aria-hidden="true" className="size-3" />
            </DropdownMenuTrigger>
          </NamedTooltip>
          <DropdownMenuContent align="end" className="min-w-48">
            {listed.map(({ id, label: tabLabel, icon: Icon, to, state }) => (
              <DropdownMenuItem asChild key={id}>
                <Link state={state} to={to}>
                  <MenuRow icon={<Icon aria-hidden="true" />} label={tabLabel} />
                </Link>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </nav>
  );
});
