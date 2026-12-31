import type { InfrastructureInventory, InfrastructureTarget } from '@clio/core/v3';
import {
  BriefcaseIcon,
  CpuIcon,
  LaptopIcon,
  MonitorIcon,
  NetworkIcon,
  PackageIcon,
  ServerIcon,
  SparklesIcon,
} from 'lucide-react';
import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Tooltip, TooltipContent, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import { vocab } from '@/lib/brand-vocabulary';
import {
  computerConnectionLabel,
  infrastructureServiceName,
} from '@/lib/infrastructure-service-labels';
import { managedServiceStatus } from '@/lib/managed-service-status';
import type { SshHost } from '@/lib/ssh-hosts';
import { cn } from '@clio/view-kit/react/cn';
import { BrandIcon } from './brand-icon';
import { AGENT_COMPUTER } from './managed-service-target-utils';
import { t, ph, plural } from '@lingui/core/macro';

type NodeTone = 'ok' | 'self' | 'active' | 'attention' | 'failed' | 'idle';

type NodeAction =
  | { kind: 'link'; to: string; label: string; hint: string }
  | { kind: 'reconnect'; host: SshHost; label: string; hint: string };

interface MapNode {
  id: string;
  column: 0 | 1 | 2 | 3;
  /** Vertical slot; halves center a node between its children. */
  row: number;
  icon: ReactNode;
  title: string;
  /** The node's state in words, for its hover name and accessible name. */
  detail: string;
  /** A shorter visible line when the edge already says the route ("Sign-in needed"). */
  brief?: string;
  /** What the computer has ("Linux, 4 GPUs"), on a third quiet line. */
  facts?: string;
  tone: NodeTone;
  action?: NodeAction;
}

interface MapEdge {
  from: string;
  to: string;
  label?: string;
  dashed?: boolean;
  tone?: 'attention' | 'failed';
}

/** The model the agent answers with, as the map's inference node shows it. */
export interface MapProvider {
  id: string;
  name: string;
  model?: string;
  status: string;
  ready: boolean;
}

/** A cluster reached through the relay and its jobs running now. */
export interface MapSite {
  id: string;
  name: string;
  detail: string;
  active: number;
}

/** Column positions as percentages of the map width: client, agent, computers, services. */
const COLUMNS = [
  { left: 0, width: 18 },
  { left: 23, width: 20 },
  { left: 47, width: 23.5 },
  { left: 75, width: 25 },
];
/** Without a services column the three used columns spread over the whole map. */
const THREE_COLUMNS = [
  { left: 0, width: 22 },
  { left: 30, width: 28 },
  { left: 66, width: 34 },
];
/** The space between rows; a row is one node height plus this. */
const ROW_GAP = 14;
/** A node's height while every title fits on one line. */
const NODE_HEIGHT = 48;
/** A node's border and breathing room around its text, when a title wraps. */
const NODE_CHROME = 12;
const PAD = 14;
/** Clear space on each side of an edge label inside its gap, in pixels. */
const LABEL_MARGIN = 6;
/** The nodes always keep at least this share of the map width when gaps widen for labels. */
const MIN_NODE_SHARE = 50;
/** A node's padding, icon, gap and border around its title, in pixels. */
const NODE_TITLE_CHROME = 58;

type MapColumn = { left: number; width: number };

interface MapFit {
  /** Every node's height: the tallest node's text decides it, so rows stay even. */
  nodeHeight: number;
  width: number;
  /** Each edge label's drawn length, so its gap can widen to hold it on its edge. */
  labels: Record<string, number>;
  /** Per column, the width its longest title word needs, so widening a gap never splits a word. */
  floors: number[];
}

const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);

/**
 * The columns with every gap wide enough for its longest edge label, so a label in
 * any language stays on its edge. The extra width comes first from columns wider
 * than their longest title word needs, then from every column by width, down to
 * MIN_NODE_SHARE of the map; past that the gaps stop growing.
 */
function fittedColumns(
  base: readonly MapColumn[],
  needs: readonly number[],
  floors: readonly number[],
  width: number,
): MapColumn[] {
  if (!width) return [...base];
  const percent = (pixels: number) => (pixels / width) * 100;
  const drawn = base
    .slice(1)
    .map((column, index) => column.left - (base[index].left + base[index].width));
  const growth = drawn.map((gap, index) =>
    needs[index] ? Math.max(0, percent(needs[index] + LABEL_MARGIN * 2) - gap) : 0,
  );
  const extra = sum(growth);
  let widths = base.map((column) => column.width);
  let taken = 0;
  if (extra > 0) {
    const slack = widths.map((value, index) => Math.max(0, value - percent(floors[index] ?? 0)));
    const spare = sum(slack);
    const fromSlack = Math.min(extra, spare);
    widths = widths.map((value, index) => value - (spare ? (slack[index] / spare) * fromSlack : 0));
    const share = sum(widths);
    const fromAll = Math.min(extra - fromSlack, Math.max(0, share - MIN_NODE_SHARE));
    widths = widths.map((value) => (value * (share - fromAll)) / share);
    taken = fromSlack + fromAll;
  }
  const kept = extra ? taken / extra : 0;
  let left = 0;
  return widths.map((value, index) => {
    const placed = { left, width: value };
    left += value + (drawn[index] ?? 0) + (growth[index] ?? 0) * kept;
    return placed;
  });
}

let measureContext: CanvasRenderingContext2D | null | undefined;

/** The drawn width of the longest word in an element's text, in its own font. */
function longestWord(element: HTMLElement): number {
  measureContext ??= document.createElement('canvas').getContext('2d');
  if (!measureContext) return 0;
  measureContext.font = getComputedStyle(element).font;
  let longest = 0;
  for (const word of (element.textContent ?? '').split(/\s+/)) {
    if (word) longest = Math.max(longest, measureContext.measureText(word).width);
  }
  return longest;
}

function sameFit(a: MapFit, b: MapFit): boolean {
  if (a.nodeHeight !== b.nodeHeight || a.width !== b.width) return false;
  if (
    a.floors.length !== b.floors.length ||
    b.floors.some((floor, index) => Math.abs((a.floors[index] ?? -1) - floor) >= 0.5)
  ) {
    return false;
  }
  const keys = Object.keys(b.labels);
  return (
    keys.length === Object.keys(a.labels).length &&
    keys.every((key) => Math.abs((a.labels[key] ?? -1) - b.labels[key]) < 0.5)
  );
}

const NODE_TONE: Record<NodeTone, string> = {
  ok: 'border-border bg-background [&_[data-slot=map-icon]]:text-muted-foreground',
  self: 'border-primary bg-primary/10 [&_[data-slot=map-icon]]:text-primary',
  active: 'border-dashed border-muted-foreground/50 bg-muted/40',
  attention: 'border-dashed border-warning bg-warning/5 [&_[data-slot=map-icon]]:text-warning',
  failed: 'border-destructive bg-destructive/5 [&_[data-slot=map-icon]]:text-destructive',
  idle: 'border-dashed border-border bg-background [&_[data-slot=map-icon]]:text-faint',
};

const EDGE_TONE = {
  attention: 'stroke-warning',
  failed: 'stroke-destructive',
} as const;

/**
 * This client, the connected agent, the model it answers with, the computers
 * and clusters it reaches and what runs on each, as one left-to-right map.
 * Every node says its state in words and opens what it names; a computer that
 * needs sign-in reconnects from its node.
 */
export function InfrastructureTopology({
  data,
  agentLabel,
  agentRoute = 'Direct',
  client,
  facts,
  provider,
  sites = [],
  onReconnect,
  reconnecting = false,
  className,
}: {
  data: InfrastructureInventory;
  agentLabel: string;
  /** How this client reaches the agent, labelled on their edge. */
  agentRoute?: 'Direct' | 'SSH';
  /** Where this client runs ("Desktop app", "Browser"). */
  client: string;
  /** What each inspected computer has, by target id ("Linux, 4 GPUs"). */
  facts?: ReadonlyMap<string, string>;
  /** The model provider the agent answers with; `null` when none is connected. */
  provider?: MapProvider | null;
  /** Clusters reached through the relay. */
  sites?: MapSite[];
  onReconnect?: (host: SshHost) => Promise<unknown>;
  reconnecting?: boolean;
  className?: string;
}) {
  const canReconnect = Boolean(onReconnect);
  const map = useMemo(
    () =>
      topologyLayout({
        data,
        agentLabel,
        agentRoute,
        client,
        canReconnect,
        facts,
        provider,
        sites,
      }),
    [data, agentLabel, agentRoute, client, canReconnect, facts, provider, sites],
  );
  const frame = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<MapFit>({
    nodeHeight: NODE_HEIGHT,
    width: 0,
    labels: {},
    floors: [],
  });
  // Titles wrap to two lines in wide locales; every row grows to the tallest node's text.
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    let live = true;
    const measure = () => {
      if (!live) return;
      let tallest = 0;
      for (const text of element.querySelectorAll<HTMLElement>('[data-slot="map-text"]')) {
        tallest = Math.max(tallest, text.offsetHeight);
      }
      const labels: Record<string, number> = {};
      for (const text of element.querySelectorAll<SVGTextElement>('text[data-edge]')) {
        labels[text.dataset.edge!] = text.getComputedTextLength();
      }
      const floors: number[] = [];
      for (const title of element.querySelectorAll<HTMLElement>('[data-slot="map-title"]')) {
        const column = Number(title.dataset.column);
        floors[column] = Math.max(floors[column] ?? 0, longestWord(title) + NODE_TITLE_CHROME);
      }
      const next = {
        nodeHeight: Math.max(NODE_HEIGHT, Math.ceil(tallest) + NODE_CHROME),
        width: element.clientWidth,
        labels,
        floors: Array.from(floors, (floor) => floor ?? 0),
      };
      setFit((current) => (sameFit(current, next) ? current : next));
    };
    measure();
    void document.fonts?.ready.then(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      live = false;
      observer.disconnect();
    };
  }, [map]);
  const { nodeHeight } = fit;
  const row = nodeHeight + ROW_GAP;
  const centerY = (slot: number) => PAD + slot * row + nodeHeight / 2;
  const height = PAD * 2 + (map.rows - 1) * row + nodeHeight;
  const nodes = new Map(map.nodes.map((node) => [node.id, node]));
  const base = map.nodes.some((node) => node.column === 3) ? COLUMNS : THREE_COLUMNS;
  const needs: number[] = [];
  for (const edge of map.edges) {
    const from = nodes.get(edge.from);
    const length = fit.labels[`${edge.from}>${edge.to}`];
    if (from && length) needs[from.column] = Math.max(needs[from.column] ?? 0, length);
  }
  const columns = fittedColumns(base, needs, fit.floors, fit.width);
  return (
    <section
      aria-label={t`Connection map`}
      className={cn(
        'bg-[radial-gradient(var(--border)_1px,transparent_1px)] [background-size:14px_14px] px-3 py-2',
        className,
      )}
    >
      <div ref={frame} className="relative min-w-0" style={{ height }}>
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 size-full overflow-visible"
        >
          {map.edges.map((edge) => {
            const from = nodes.get(edge.from);
            const to = nodes.get(edge.to);
            if (!from || !to) return null;
            const x1 = columns[from.column].left + columns[from.column].width;
            const x2 = columns[to.column].left;
            const y1 = centerY(from.row);
            const y2 = centerY(to.row);
            const key = `${edge.from}>${edge.to}`;
            // On the curve's midpoint: the gap has been widened to hold the label.
            const labelY = (y1 + y2) / 2 - 5;
            return (
              <g
                key={key}
                className={cn(
                  'fill-none stroke-muted-foreground/55',
                  edge.tone && EDGE_TONE[edge.tone],
                )}
              >
                <svg
                  height="100%"
                  overflow="visible"
                  preserveAspectRatio="none"
                  viewBox={`0 0 100 ${height}`}
                  width={`${x2 - x1}%`}
                  x={`${x1}%`}
                >
                  <path
                    d={`M0 ${y1} C50 ${y1} 50 ${y2} 99 ${y2}`}
                    strokeDasharray={edge.dashed ? '4 3' : undefined}
                    strokeWidth={1.25}
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>
                <svg overflow="visible" x={`${x2}%`} y={y2}>
                  <path d="M-6 -3.5 L-1.5 0 L-6 3.5" strokeWidth={1.25} />
                </svg>
                {edge.label ? (
                  <text
                    className="fill-muted-foreground stroke-none text-[0.625rem]"
                    data-edge={key}
                    textAnchor="middle"
                    x={`${(x1 + x2) / 2}%`}
                    y={labelY}
                  >
                    {edge.label}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
        <div
          aria-label={t`Connections from this client to the agent and managed computers`}
          className="absolute inset-0"
          role="list"
        >
          {map.nodes.map((node) => (
            <MapNodeView
              key={node.id}
              column={columns[node.column]}
              height={nodeHeight}
              node={node}
              top={PAD + node.row * row}
              onReconnect={onReconnect}
              reconnecting={reconnecting}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

const MapNodeView = memo(function MapNodeView({
  node,
  column,
  top,
  height,
  onReconnect,
  reconnecting,
}: {
  node: MapNode;
  /** The node's column, as percentages of the map width. */
  column: { left: number; width: number };
  top: number;
  height: number;
  onReconnect?: (host: SshHost) => Promise<unknown>;
  reconnecting: boolean;
}) {
  const className = cn(
    'flex size-full min-w-0 items-center gap-2.5 rounded-[8px] border px-3 text-left outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring',
    node.action &&
      'cursor-pointer hover:bg-hover hover:border-foreground/30 disabled:cursor-default disabled:opacity-60',
    NODE_TONE[node.tone],
  );
  const body = (
    <>
      <span
        aria-hidden="true"
        className="grid size-5 shrink-0 place-items-center text-muted-foreground [&_svg]:size-4"
        data-slot="map-icon"
      >
        {node.icon}
      </span>
      <span className="flex min-w-0 flex-col gap-px leading-tight" data-slot="map-text">
        <span
          className="line-clamp-2 text-ui font-semibold break-words text-foreground"
          data-column={node.column}
          data-slot="map-title"
        >
          {node.title}
        </span>
        <span className="line-clamp-2 text-meta break-words text-muted-foreground">
          {node.brief ?? node.detail}
        </span>
        {node.facts ? <span className="truncate text-caption text-faint">{node.facts}</span> : null}
      </span>
    </>
  );
  const action = node.action;
  const name = node.facts
    ? `${node.title}, ${node.detail}, ${node.facts}`
    : `${node.title}, ${node.detail}`;
  const trigger =
    action?.kind === 'link' ? (
      <Link
        aria-label={`${action.label}, ${node.facts ? `${node.detail}, ${node.facts}` : node.detail}`}
        className={className}
        to={action.to}
      >
        {body}
      </Link>
    ) : action?.kind === 'reconnect' ? (
      <button
        aria-label={`${action.label}, ${node.detail}`}
        className={className}
        disabled={reconnecting}
        type="button"
        onClick={() => void onReconnect?.(action.host).catch(() => undefined)}
      >
        {body}
      </button>
    ) : (
      // A node with no action still takes focus so its state is reachable by keyboard.
      <div aria-label={name} className={className} role="group" tabIndex={0}>
        {body}
      </div>
    );
  return (
    <div
      className="absolute"
      role="listitem"
      style={{ left: `${column.left}%`, top, width: `${column.width}%`, height }}
    >
      <Tooltip>
        <TooltipTrigger asChild>{trigger}</TooltipTrigger>
        <TooltipContent
          className="flex-col items-start gap-0.5 px-[9px] py-1.5"
          side="bottom"
          sideOffset={4}
        >
          <span className="font-semibold">{node.title}</span>
          <span>{action ? `${node.detail}. ${action.hint}` : node.detail}</span>
          {node.facts ? <span>{node.facts}</span> : null}
        </TooltipContent>
      </Tooltip>
    </div>
  );
});

/**
 * The model the agent answers with on top, then one band per computer (its
 * services stacked beside it), then each cluster through the relay (its
 * running jobs beside it); the agent sits in the middle.
 */
function topologyLayout({
  data,
  agentLabel,
  agentRoute,
  client,
  canReconnect,
  facts,
  provider,
  sites,
}: {
  data: InfrastructureInventory;
  agentLabel: string;
  agentRoute: 'Direct' | 'SSH';
  client: string;
  canReconnect: boolean;
  facts?: ReadonlyMap<string, string>;
  provider?: MapProvider | null;
  sites: MapSite[];
}): { nodes: MapNode[]; edges: MapEdge[]; rows: number } {
  const nodes: MapNode[] = [];
  const edges: MapEdge[] = [];
  const local = data.targets.find((target) => target.kind === 'local');
  const localId = local?.id ?? 'local';
  const remote = data.targets.filter((target) => target.kind !== 'local');
  const servicesOn = (targetId: string) =>
    data.services.filter((service) => service.target_id === targetId);
  const bands: { target?: InfrastructureTarget; id: string }[] = [];
  if (servicesOn(localId).length) bands.push({ target: local, id: localId });
  for (const target of remote) bands.push({ target, id: target.id });

  let row = 0;
  if (provider !== undefined) {
    nodes.push(
      provider
        ? {
            id: 'provider',
            column: 2,
            row,
            icon: <SparklesIcon />,
            title: provider.name,
            detail: provider.model ? `${provider.model}, ${provider.status}` : provider.status,
            brief: provider.model || provider.status,
            tone: provider.ready ? 'ok' : 'attention',
            action: {
              kind: 'link',
              to: `/settings/providers?provider=${encodeURIComponent(provider.id)}`,
              label: t`Model provider ${ph({ name: provider.name })}`,
              hint: t`Enter to open its settings.`,
            },
          }
        : {
            id: 'provider',
            column: 2,
            row,
            icon: <SparklesIcon />,
            title: t`Models`,
            detail: t`None connected`,
            tone: 'idle',
            action: {
              kind: 'link',
              to: '/settings/providers',
              label: t`Connect a model`,
              hint: t`Enter to connect one.`,
            },
          },
    );
    edges.push({
      from: 'agent',
      to: 'provider',
      label: t({ message: 'Inference', context: 'map edge' }),
      dashed: !provider?.ready,
    });
    row += 1;
  }
  const labelled = new Set<string>();
  for (const band of bands) {
    const services = servicesOn(band.id);
    const span = Math.max(1, services.length);
    const hostId = `host:${band.id}`;
    const host = band.target;
    const isLocal = !host || host.kind === 'local';
    const state = isLocal ? undefined : hostState(host);
    const hostName = isLocal ? AGENT_COMPUTER : host.label;
    nodes.push({
      id: hostId,
      column: 2,
      row: row + (span - 1) / 2,
      icon: isLocal ? <MonitorIcon /> : <ServerIcon />,
      title: hostName,
      detail: isLocal ? t`Local` : state!.detail,
      brief: state?.brief,
      facts: facts?.get(band.id),
      tone: state?.tone ?? 'ok',
      action:
        state?.reconnect && canReconnect && host?.ssh
          ? {
              kind: 'reconnect',
              host: sshHostFromTarget(host),
              label: t`Reconnect ${ph({ label: host.label })}`,
              hint: t`Enter to reconnect.`,
            }
          : {
              kind: 'link',
              to: `/infrastructure/services?target=${encodeURIComponent(band.id)}`,
              label: t`Services on ${hostName}`,
              hint: t`Enter to open its services.`,
            },
    });
    const route = host?.kind === 'ssh' ? 'SSH' : host?.kind === 'direct' ? 'Direct' : undefined;
    edges.push({
      from: 'agent',
      to: hostId,
      label:
        route && !labelled.has(route)
          ? route === 'Direct'
            ? t({ message: 'Direct', context: 'network route' })
            : route
          : undefined,
      dashed: state?.reconnect,
      tone: state?.reconnect ? 'attention' : state?.tone === 'failed' ? 'failed' : undefined,
    });
    if (route) labelled.add(route);
    services.forEach((service, index) => {
      const status = managedServiceStatus(service);
      const port =
        status.kind === 'running' && service.connection_url
          ? urlPort(service.connection_url)
          : undefined;
      const name = infrastructureServiceName(service.service_id);
      const id = `service:${service.id}`;
      nodes.push({
        id,
        column: 3,
        row: row + index,
        icon: serviceIcon(service.service_id),
        title: name,
        detail: port ? t`${ph({ status: status.label })}, port ${port}` : status.label,
        tone:
          status.value === 'healthy'
            ? 'ok'
            : status.value === 'running'
              ? 'active'
              : status.value === 'degraded'
                ? 'attention'
                : 'idle',
        action: {
          kind: 'link',
          to: `/infrastructure/services?target=${encodeURIComponent(band.id)}&service=${encodeURIComponent(service.service_id)}`,
          label: t`Manage ${name} on ${hostName}`,
          hint: t`Enter to manage it.`,
        },
      });
      edges.push({ from: hostId, to: id, dashed: state?.reconnect });
    });
    row += span;
  }
  if (!remote.length) {
    nodes.push({
      id: 'add-computer',
      column: 2,
      row,
      icon: <ServerIcon />,
      title: t`Remote computers`,
      detail: t`None added`,
      tone: 'idle',
      action: {
        kind: 'link',
        to: '/infrastructure/agent',
        label: t`Add a computer`,
        hint: t`Enter to add one.`,
      },
    });
    edges.push({ from: 'agent', to: 'add-computer', dashed: true });
    row += 1;
  }
  sites.forEach((site, index) => {
    const id = `site:${site.id}`;
    nodes.push({
      id,
      column: 2,
      row,
      icon: <NetworkIcon />,
      title: site.name,
      detail: site.detail,
      tone: 'ok',
      action: {
        kind: 'link',
        to: `/compute?site=${encodeURIComponent(site.id)}`,
        label: t`Cluster ${ph({ name: site.name })}`,
        hint: t`Enter to open its jobs.`,
      },
    });
    edges.push({
      from: 'agent',
      to: id,
      label: index === 0 ? t({ message: 'Relay', context: 'network route' }) : undefined,
    });
    if (site.active) {
      const jobs = `jobs:${site.id}`;
      nodes.push({
        id: jobs,
        column: 3,
        row,
        icon: <BriefcaseIcon />,
        title: plural(site.active, { one: '# job running', other: '# jobs running' }),
        detail: site.name,
        tone: 'active',
        action: {
          kind: 'link',
          to: `/compute?site=${encodeURIComponent(site.id)}`,
          label: t`Jobs on ${ph({ name: site.name })}`,
          hint: t`Enter to open them.`,
        },
      });
      edges.push({ from: id, to: jobs });
    }
    row += 1;
  });
  const middle = (row - 1) / 2;
  nodes.unshift(
    {
      id: 'client',
      column: 0,
      row: middle,
      icon: <LaptopIcon />,
      title: t`This client`,
      detail: client,
      tone: 'ok',
      action: {
        kind: 'link',
        to: '/settings/connections',
        label: t`Connection settings`,
        hint: t`Enter to choose which ${ph({ agent: vocab.agent })} it connects to.`,
      },
    },
    {
      id: 'agent',
      column: 1,
      row: middle,
      icon: <BrandIcon className="size-4" />,
      title: t`Connected ${ph({ agent: vocab.agent })}`,
      detail: agentLabel,
      facts: facts?.get(localId),
      tone: 'self',
      action: {
        kind: 'link',
        to: `/infrastructure/services?target=${encodeURIComponent(localId)}`,
        label: t`Manage services on connected ${ph({ agent: vocab.agent })} ${agentLabel}`,
        hint: t`Enter to open its services.`,
      },
    },
  );
  edges.unshift({
    from: 'client',
    to: 'agent',
    label: agentRoute === 'Direct' ? t({ message: 'Direct', context: 'network route' }) : 'SSH',
  });
  return { nodes, edges, rows: row };
}

/** A computer's connection in words, and whether it needs sign-in or a reconnect. */
function hostState(host: InfrastructureTarget): {
  detail: string;
  brief: string;
  tone: NodeTone;
  reconnect: boolean;
} {
  const words = computerConnectionLabel(host.transport_state);
  const jump = host.ssh?.jump_hosts[0];
  const detail = jump
    ? t`via ${jump}, ${words}`
    : host.kind === 'direct'
      ? words
      : t`SSH: ${words}`;
  const state = { detail, brief: words };
  switch (host.transport_state) {
    case 'connected':
      return { ...state, tone: 'ok', reconnect: false };
    case 'reconnecting':
      return { ...state, tone: 'active', reconnect: false };
    case 'reauthentication_required':
    case 'disconnected':
      return { ...state, tone: 'attention', reconnect: true };
    default:
      return { ...state, tone: 'idle', reconnect: false };
  }
}

/** The saved route a reconnect re-registers, as the Computers tab sends it. */
function sshHostFromTarget(host: InfrastructureTarget): SshHost {
  return {
    id: host.id,
    label: host.label,
    profile: host.ssh?.profile,
    host: host.ssh?.host,
    user: host.ssh?.user,
    port: host.ssh?.port ?? 22,
    jumpHosts: host.ssh?.jump_hosts,
    identityFile: host.ssh?.identity_file,
    platform: host.ssh?.platform,
    installRoot: host.install_root,
  };
}

function serviceIcon(serviceId: string): ReactNode {
  const engine = serviceId.split('@', 1)[0];
  if (engine === 'vllm' || engine === 'llama_cpp' || engine === 'ollama') return <CpuIcon />;
  return <PackageIcon />;
}

function urlPort(url: string): string | undefined {
  try {
    return new URL(url).port || undefined;
  } catch {
    return undefined;
  }
}
