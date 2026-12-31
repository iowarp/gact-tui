import type { InfrastructureInventory } from '@clio/core/v3';
import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ExternalLinkIcon, SearchIcon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import { DropdownMenuItem, DropdownMenuSeparator } from '@clio/view-kit/react/dropdown-menu';
import { activityHistory, activityHosts, activityStateLabel } from './infrastructure-activity-model';
import { InfrastructureActivityRow } from './infrastructure-activity-row';
import { InfraFilterMenu, InfraSearchField } from './infrastructure-filter-menu';
import { InfraList } from './infrastructure-row';
import { InfraTabActions } from './infrastructure-tab-actions';
import { MenuRow } from './primitives/menu-row';
import { StateView } from '@clio/view-kit/react/state-view';
import { t } from '@lingui/core/macro';

type ActivityFilter = 'all' | 'active' | 'failed' | 'completed';
const activeStates = new Set(['queued', 'running']);
const completedStates = new Set(['succeeded', 'ready']);
const filterLabels: Record<ActivityFilter, string> = {
  all: t`All`,
  active: t`In progress`,
  failed: t`Failed`,
  completed: t`Completed`,
};

const SEARCH_LABEL = t`Search actions, computers or results`;
/** Recent operations in one timeline; host and result stay visible before opening details. */
export function InfrastructureActivity({ data }: { data: InfrastructureInventory }) {
  const [search, setSearch] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const narrowSearch = useRef<HTMLDivElement>(null);
  const searchShown = searchOpen || Boolean(search);
  const [filter, setFilter] = useState<ActivityFilter>('all');
  const hosts = activityHosts(data);
  const history = activityHistory(data).filter((row) =>
    `${row.title} ${activityStateLabel(row.state)} ${hosts.get(row.target)} ${row.detail}`
      .toLocaleLowerCase()
      .includes(search.trim().toLocaleLowerCase()),
  );
  const matchesFilter = (state: string, selected: ActivityFilter) =>
    selected === 'all' ||
    (selected === 'active'
      ? activeStates.has(state)
      : selected === 'completed'
        ? completedStates.has(state)
        : state === 'failed');
  const rows = history.filter((row) => matchesFilter(row.state, filter));
  const filtered = Boolean(search) || filter !== 'all';
  const filterOptions = (['all', 'active', 'failed', 'completed'] as const).map((value) => ({
    value,
    label: filterLabels[value],
    count: history.filter((row) => matchesFilter(row.state, value)).length,
  }));
  const filterMenu = (
    <InfraFilterMenu
      label={t`Activity filter`}
      onValueChange={setFilter}
      options={filterOptions}
      value={filter}
    />
  );
  const focusSearch = useRef(false);
  const openNarrowSearch = () => {
    focusSearch.current = true;
    setSearchOpen(true);
  };
  return (
    <>
      <InfraTabActions
        fold={{
          label: t`Activity actions`,
          onCloseAutoFocus: (event) => {
            if (!focusSearch.current) return;
            focusSearch.current = false;
            event.preventDefault();
            narrowSearch.current?.querySelector('input')?.focus();
          },
          verb: (
            <>
              <Button
                asChild
                className="h-7 shrink-0 cursor-pointer gap-1 px-2 text-caption text-muted-foreground hover:text-foreground"
                size="xs"
                variant="ghost"
              >
                <Link to="/activity">
                  <span>{t`All live activity`}</span>
                  <ExternalLinkIcon aria-hidden="true" className="size-3" />
                </Link>
              </Button>
              <InfraSearchField
                label={SEARCH_LABEL}
                onValueChange={setSearch}
                placeholder={SEARCH_LABEL}
                value={search}
              />
              {filterMenu}
            </>
          ),
          menu: (
            <>
              <DropdownMenuItem onSelect={openNarrowSearch}>
                <MenuRow icon={<SearchIcon aria-hidden="true" />} label={t`Search`} />
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {filterOptions.map((option) => (
                <DropdownMenuItem key={option.value} onSelect={() => setFilter(option.value)}>
                  <MenuRow
                    checked={option.value === filter}
                    label={option.label}
                    value={String(option.count)}
                  />
                </DropdownMenuItem>
              ))}
            </>
          ),
        }}
      />
      {/* Under 600px the bar holds only ⋯; an open search or a chosen filter stays visible here. */}
      {searchShown || filter !== 'all' ? (
        <div
          className="mb-1.5 hidden min-w-0 items-center gap-1.5 @max-[600px]/infra-page:flex"
          ref={narrowSearch}
        >
          {searchShown ? (
            <InfraSearchField
              className="w-auto flex-1"
              label={SEARCH_LABEL}
              onEscape={() => setSearchOpen(false)}
              onValueChange={setSearch}
              placeholder={SEARCH_LABEL}
              value={search}
            />
          ) : (
            <span className="flex-1" />
          )}
          {filterMenu}
        </div>
      ) : null}
      {rows.length ? (
        <InfraList hover={26} label={t`Infrastructure activity`}>
          {rows.map((row) => (
            <InfrastructureActivityRow
              key={row.target + ':' + row.id}
              row={row}
              host={hosts.get(row.target) || row.target}
              status={activityStateLabel(row.state)}
            />
          ))}
        </InfraList>
      ) : filtered ? (
        <StateView
          action={{
            label: t`Clear filters`,
            onClick: () => {
              setSearch('');
              setFilter('all');
            },
          }}
          kind="empty"
          size="row"
          title={t`No matching activity.`}
        />
      ) : (
        <StateView kind="empty" size="row" title={t`No infrastructure operations yet.`}>
          <div className="ml-auto flex shrink-0 gap-1.5">
            <Button asChild size="xs" variant="outline">
              <Link to="/infrastructure/services">{t`Set up a service`}</Link>
            </Button>
            <Button asChild size="xs" variant="outline">
              <Link to="/infrastructure/models">{t`Download a model`}</Link>
            </Button>
          </div>
        </StateView>
      )}
    </>
  );
}
