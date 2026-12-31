import type { AgentDelta, AgentResolution, PluginEntry, ResolvedPlugin } from '@clio/core/v3';
import { BoxesIcon, ChevronDownIcon, ChevronRightIcon, EyeIcon, PackageIcon } from 'lucide-react';

import { useMemo, useState, type KeyboardEvent } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { useInstalledAgents } from '@/hooks/use-session-agent';
import { AddIcon, RemoveIcon } from '@clio/view-kit/react/icon-vocabulary';
import {
  agentDisplayName,
  capabilitySummary,
  packMembersLabel,
  pluginContributions,
  provenanceDetail,
  resolvedPluginName,
  resolvedPluginOrigin,
} from '@/lib/plugin-presentation';
import { AgentPluginMenu } from './agent-plugin-menu';
import { ConnectorLogo } from './connector-need-rows';
import { PackageItemRow } from './agent-package-item-row';
import {
  bringsLabel,
  countOf,
  noneBringsLabel,
  packageCategoryLabel,
  packageItems,
  presentCategories,
  type PackageCategory,
  type PackageItem,
  type PackageItems,
} from './agent-package-items';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { ItemList, ItemRow, ItemRowTrigger } from './primitives/item-row';
import { AgentPackageFilter } from './agent-package-filter';
import { StateView } from '@clio/view-kit/react/state-view';
import { SettingsGroupLabel } from './settings-row';
import { plural, t, ph } from '@lingui/core/macro';

/** Which category the list shows and which package is open; kept by the host across item details. */
export interface AgentPackagesView {
  category?: PackageCategory;
  open?: string;
}

export interface AgentPackagesProps {
  resolution: AgentResolution;
  delta: AgentDelta;
  readOnly: boolean;
  pending: boolean;
  plugins?: readonly PluginEntry[];
  pluginsError?: string;
  view: AgentPackagesView;
  onViewChange: (view: AgentPackagesView) => void;
  onAdd: (plugin: string) => void;
  onRemove: (plugin: string) => void;
  /** Open the package itself: its files, which it can edit as a local copy. */
  onExplore: (plugin: ResolvedPlugin) => void;
  onOpenItem: (item: PackageItem) => void;
}

/**
 * The packages an agent is built from, first and always in view: one row each
 * with what it brings, explore and remove, and Add package. A category filter
 * keeps the packages that bring that kind of thing; opening a package lists
 * only what it brings in that category, each item opening its own details.
 */
export function AgentPackages({
  resolution,
  delta,
  readOnly,
  pending,
  plugins,
  pluginsError,
  view,
  onViewChange,
  onAdd,
  onRemove,
  onExplore,
  onOpenItem,
}: AgentPackagesProps) {
  const agents = useInstalledAgents();
  const resolveAgentName = useMemo(
    () => (id: string) => {
      if (id === resolution.agent.id && resolution.agent.name) return resolution.agent.name;
      return agentDisplayName(id, agents.data);
    },
    [agents.data, resolution.agent.id, resolution.agent.name],
  );
  const byPlugin = useMemo(
    () =>
      new Map(resolution.plugins.map((plugin) => [plugin.id, packageItems(resolution, plugin.id)])),
    [resolution],
  );
  const categories = presentCategories(byPlugin);
  const agentId = resolution.agent.id;
  const ownIds = useMemo(() => {
    const ids = new Set<string>();
    for (const plugin of resolution.plugins) {
      const { source, via } = plugin.provenance;
      if (
        source === 'user' ||
        source === 'connector' ||
        source === 'mode' ||
        (source === 'agent' && via === agentId)
      ) {
        ids.add(plugin.id);
      }
    }
    let changed = true;
    while (changed) {
      changed = false;
      for (const plugin of resolution.plugins) {
        if (ids.has(plugin.id)) continue;
        const { source, via } = plugin.provenance;
        if ((source === 'pack' || source === 'required') && via && ids.has(via)) {
          ids.add(plugin.id);
          changed = true;
        }
      }
    }
    return ids;
  }, [agentId, resolution.plugins]);
  const defaultCategory =
    categories.find((info) =>
      resolution.plugins.some(
        (plugin) => ownIds.has(plugin.id) && (byPlugin.get(plugin.id)?.[info.value].length ?? 0) > 0,
      ),
    )?.value ?? categories[0]?.value;
  const category =
    view.category && categories.some((info) => info.value === view.category)
      ? view.category
      : defaultCategory;
  const activeMembers = (plugin: ResolvedPlugin) =>
    plugin.members.filter((member) => byPlugin.has(member)).length;
  const [sharedOpen, setSharedOpen] = useState(false);
  const shown = resolution.plugins.filter(
    (plugin) => !category || (byPlugin.get(plugin.id)?.[category].length ?? 0) > 0,
  );
  // Lead with this agent's own domain packages; collapse inherited/shared base packages when the agent has its own layer.
  const ownPackages = shown.filter((plugin) => ownIds.has(plugin.id));
  const sharedPackages = shown.filter((plugin) => !ownIds.has(plugin.id));
  const groupShared = ownIds.size > 0 && sharedPackages.length > 0;
  const primaryPackages = groupShared ? ownPackages : shown;
  const pluginById = new Map(resolution.plugins.map((p) => [p.id, p]));
  const catalogById = new Map((plugins ?? []).map((p) => [p.id, p]));
  const resolvePluginName = (id: string) => {
    const active = pluginById.get(id);
    if (active) return resolvedPluginName(active);
    return catalogById.get(id)?.title || id;
  };
  const toggle = (id: string) =>
    onViewChange({ category, open: view.open === id ? undefined : id });
  const renderPackage = (plugin: ResolvedPlugin) => {
    const items = byPlugin.get(plugin.id)!;
    const open = view.open === plugin.id;
    return (
      <div key={plugin.id}>
        <PackageRow
          category={category}
          items={items}
          meta={
            category
              ? countOf(category, items[category].length)
              : plugin.kind === 'pack'
                ? packMembersLabel(plugin.members.length, activeMembers(plugin))
                : capabilitySummary(pluginContributions(resolution, plugin.id))
          }
          onExplore={() => onExplore(plugin)}
          onRemove={readOnly || !plugin.removable ? undefined : () => onRemove(plugin.id)}
          onToggle={() => toggle(plugin.id)}
          open={open}
          pending={pending}
          plugin={plugin}
          resolveAgentName={resolveAgentName}
          resolvePluginName={resolvePluginName}
        />
        {open ? (
          <PackageContents
            category={category}
            items={items}
            onOpenItem={onOpenItem}
            plugin={plugin.id}
          />
        ) : null}
      </div>
    );
  };
  return (
    <section aria-labelledby="agent-packages" className="min-w-0 px-3.5">
      <SettingsGroupLabel
        actions={
          readOnly ? undefined : (
            <AgentPluginMenu
              delta={delta}
              disabled={pending}
              onAdd={onAdd}
              plugins={plugins}
              pluginsError={pluginsError}
              resolution={resolution}
            >
              <Button className="shrink-0" size="xs" variant="outline">
                <AddIcon aria-hidden="true" /> {t`Add package`}
              </Button>
            </AgentPluginMenu>
          )
        }
        className="mt-1"
        info={t`The packages this agent is built from. Each brings tools, subagents, skills or prompt parts; add, remove or open one here.`}
      >
        <span id="agent-packages">{t`Packages`}</span>
      </SettingsGroupLabel>
      {categories.length && category ? (
        <AgentPackageFilter
          categories={categories}
          onValueChange={(value) => onViewChange({ category: value, open: view.open })}
          value={category}
        />
      ) : null}
      <ItemList label={t`Packages`}>
        {shown.length === 0 ? (
          <StateView
            kind="empty"
            size="row"
            title={!category ? t`This agent has no packages yet.` : noneBringsLabel(category)}
          />
        ) : null}
        {primaryPackages.map(renderPackage)}
      </ItemList>
      {groupShared ? (
        <div className="mt-3" data-slot="agent-shared-packages">
          <button
            aria-expanded={sharedOpen}
            className="mb-1 flex w-full cursor-pointer items-center gap-1.5 rounded-sm px-1 py-1 text-left text-meta font-medium text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => setSharedOpen((open) => !open)}
            type="button"
          >
            {sharedOpen ? (
              <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0" />
            ) : (
              <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
            )}
            <span>
              {plural(sharedPackages.length, {
                one: 'Shared packages (#)',
                other: 'Shared packages (#)',
              })}
            </span>
          </button>
          {sharedOpen ? (
            <ItemList label={t`Shared packages`}>{sharedPackages.map(renderPackage)}</ItemList>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function contentsId(plugin: string) {
  return `agent-package-${plugin.replace(/[^\w-]/gu, '-')}`;
}

function PackageRow({
  plugin,
  items,
  category,
  meta,
  open,
  pending,
  onToggle,
  onExplore,
  onRemove,
  resolveAgentName,
  resolvePluginName,
}: {
  plugin: ResolvedPlugin;
  items: PackageItems;
  category?: PackageCategory;
  meta: string;
  open: boolean;
  pending: boolean;
  onToggle: () => void;
  onExplore: () => void;
  onRemove?: () => void;
  resolveAgentName: (id: string) => string;
  resolvePluginName: (id: string) => string;
}) {
  const Icon = plugin.kind === 'pack' ? BoxesIcon : PackageIcon;
  const connector = plugin.connector;
  // A connector's plugin is named by its connector; the person added it here (CN10).
  const name = resolvedPluginName(plugin);
  const provenance = resolvedPluginOrigin(plugin, resolveAgentName, resolvePluginName);
  const expandable = !category
    ? Object.values(items).some((rows) => rows.length > 0)
    : items[category].length > 0;
  const key = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowRight' && !open && expandable) onToggle();
    if (event.key === 'ArrowLeft' && open) onToggle();
  };
  return (
    <ItemRow
      actions={
        <>
          <IconButton
            icon={<EyeIcon />}
            label={t`Open ${ph({ id: plugin.id })}`}
            onClick={onExplore}
          />
          {onRemove ? (
            <IconButton
              disabled={pending}
              icon={<RemoveIcon />}
              label={t`Remove ${ph({ id: plugin.id })}`}
              onClick={onRemove}
            />
          ) : null}
        </>
      }
      // Open and Remove float over the row's end on hover, so the meta keeps the row.
      floatActions
      data-agent-package={plugin.id}
      icon={
        connector ? (
          <ConnectorLogo className="size-4 text-[8px]" connector={{ ...connector, name }} />
        ) : (
          <Icon />
        )
      }
      meta={
        <span
          className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5"
          data-hint={[provenanceDetail(plugin.provenance, resolvePluginName) || provenance, meta]
            .filter(Boolean)
            .join(', ')}
        >
          {provenance ? <span className="shrink-0">{provenance}</span> : null}
          <span className="min-w-0">{meta}</span>
        </span>
      }
      wrapMeta
      selected={open}
      title={
        <ItemRowTrigger
          aria-controls={open ? contentsId(plugin.id) : undefined}
          aria-expanded={expandable ? open : undefined}
          disabled={!expandable}
          onClick={onToggle}
          onKeyDown={key}
          data-hint={plugin.description || plugin.id}
        >
          {name}
        </ItemRowTrigger>
      }
    />
  );
}

/**
 * What one package brings: in a category only that category ("hpc-io brings
 * these subagents"), otherwise every category it brings, each item a row that
 * opens its details.
 */
function PackageContents({
  plugin,
  items,
  category,
  onOpenItem,
}: {
  plugin: string;
  items: PackageItems;
  category?: PackageCategory;
  onOpenItem: (item: PackageItem) => void;
}) {
  const groups = !category
    ? (Object.keys(items) as PackageCategory[]).filter((key) => items[key].length > 0)
    : [category];
  const heading = !category
    ? t`${plugin} brings`
    : bringsLabel(plugin, category, items[category].length);
  return (
    <div
      aria-label={heading}
      className="@container border-b border-border/70 bg-muted/30 py-1.5 pr-1 pl-9"
      id={contentsId(plugin)}
      role="region"
    >
      <p className="truncate pb-1 text-label text-muted-foreground">{heading}</p>
      {groups.map((group) => {
        return (
          <ItemList
            className="pb-1"
            key={group}
            label={!category ? packageCategoryLabel(plugin, group) : undefined}
          >
            {!category ? (
              <p className="truncate pt-1 text-caption text-faint">
                {countOf(group, items[group].length)}
              </p>
            ) : null}
            {items[group].map((item) => (
              <PackageItemRow item={item} key={`${group}:${item.id}`} onOpen={onOpenItem} />
            ))}
          </ItemList>
        );
      })}
    </div>
  );
}
