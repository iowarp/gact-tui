import type { A2uiActionReply, PluginPage } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { createRepository } from '@/lib/connection';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { machineIdentityKey } from './machine-identity';
import type { MachineEntry } from './use-machines';
import { t } from '@lingui/core/macro';

/*
 * The compute a machine's agent can reach, read from Relay's own Compute page
 * on that machine: its endpoints table, its site catalog and the actions that
 * check an endpoint or start adding one. Nothing here is kept in the browser.
 */

type Repository = ReturnType<typeof createRepository>;
type Json = Record<string, unknown>;

export interface ComputeAction {
  name: string;
  context: Json;
  sourceComponentId: string;
}

export type ComputeEndpointStatus = 'ready' | 'needs_sign_in' | 'unavailable' | 'checking';

export interface ComputeEndpoint {
  id: string;
  title: string;
  address?: string;
  protocol?: string;
  /** Relay's own word for a status this menu does not know. */
  statusLabel?: string;
  status?: string;
  statusTone?: 'positive' | 'warning' | 'negative' | 'neutral';
  caption?: string;
  /** ISO timestamp for when this status was reported or last changed, when known. */
  statusChangedAt?: string;
  connect?: ComputeAction;
  connectLabel?: string;
  check?: ComputeAction;
}

export interface ComputeCatalogSite {
  id: string;
  title: string;
  subtitle?: string;
  ways: readonly string[];
}

export interface ComputeSurface {
  pageId: string;
  surfaceId: string;
  endpoints: ComputeEndpoint[];
  catalog: ComputeCatalogSite[];
  openAdd?: ComputeAction;
  pick?: ComputeAction;
  signInDialogOpen: boolean;
  model: Json;
}

export type MachineCompute =
  | { kind: 'missing' }
  | { kind: 'unavailable'; reason: string }
  | { kind: 'ready'; page: PluginPage; surface: ComputeSurface };

export const COMPUTE_SURFACE = 'relay-sites';

/** Relay's Compute page among the pages a machine's plugins add. */
export function findComputePage(pages: readonly PluginPage[]): PluginPage | undefined {
  return (
    pages.find((page) => page.plugin === 'clio-relay' && page.page === 'compute') ??
    pages.find((page) => /compute/i.test(page.title))
  );
}

function record(value: unknown): Json | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

const TIMESTAMP_FIELDS = [
  'status_changed_at',
  'lost_at',
  'changed_at',
  'updated_at',
  'since',
  'last_seen_at',
  'checked_at',
] as const;

const CAPTION_TIMESTAMP_RE =
  /\b(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2})?)(?:\s*UTC|([Zz]|[+-]\d{2}:?\d{2}))\b/;

function parseIsoTimestamp(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
}

function extractEndpointTimestamp(
  entry: Json,
  values: Json,
  caption: string | undefined,
): string | undefined {
  for (const field of TIMESTAMP_FIELDS) {
    const parsed = parseIsoTimestamp(text(entry[field]) ?? text(values[field]));
    if (parsed) return parsed;
  }
  if (caption) {
    const match = caption.match(CAPTION_TIMESTAMP_RE);
    if (match) {
      const [, date, time, tz] = match;
      return parseIsoTimestamp(`${date}T${time}${tz ? tz.toUpperCase() : 'Z'}`);
    }
  }
  return undefined;
}

function eventAction(value: unknown, sourceComponentId: string): ComputeAction | undefined {
  const event = record(record(value)?.event);
  const name = text(event?.name);
  return name ? { name, context: record(event?.context) ?? {}, sourceComponentId } : undefined;
}

export function readComputeSurface(
  pageId: string,
  surface: { id: string; messages: unknown[] },
): ComputeSurface {
  const components = new Map<string, Json>();
  let model: Json = {};
  for (const message of surface.messages) {
    const update = record(record(message)?.updateComponents);
    for (const component of (update?.components as unknown[]) ?? []) {
      const entry = record(component);
      const id = text(entry?.id);
      if (entry && id) components.set(id, entry);
    }
    const data = record(record(message)?.updateDataModel);
    if (data && (!data.path || data.path === '/')) model = record(data.value) ?? {};
  }
  const table = components.get('endpoints');
  const columns = ((table?.columns as unknown[]) ?? []).map(record);
  const optionRecord = (column: string, value: unknown) => {
    const options = columns.find((entry) => entry?.id === column)?.options as unknown[] | undefined;
    return options?.map(record).find((option) => option?.value === value);
  };
  const optionLabel = (column: string, value: unknown) => text(optionRecord(column, value)?.label);
  const endpoints = ((table?.rows as unknown[]) ?? []).flatMap((row): ComputeEndpoint[] => {
    const entry = record(row);
    const id = text(entry?.id);
    const title = text(entry?.title);
    if (!entry || !id || !title) return [];
    const values = record(entry.values) ?? {};
    const menuItems = ((entry.menu as unknown[]) ?? []).map(record);
    const test = menuItems.find((item) => item?.id === 'test');
    const connect = menuItems.find((item) => item?.id === 'connect');
    const rawTone = text(optionRecord('status', values.status)?.tone);
    const statusTone =
      rawTone === 'positive' ||
      rawTone === 'warning' ||
      rawTone === 'negative' ||
      rawTone === 'neutral'
        ? rawTone
        : undefined;
    const caption = text(entry.caption);
    return [
      {
        id,
        title,
        address: text(entry.subtitle),
        protocol: optionLabel('protocol', values.protocol),
        status: text(values.status),
        statusLabel: optionLabel('status', values.status),
        statusTone,
        caption,
        statusChangedAt: extractEndpointTimestamp(entry, values, caption),
        connect: eventAction(connect?.action, 'endpoints'),
        connectLabel: text(connect?.label),
        check: eventAction(test?.action, 'endpoints'),
      },
    ];
  });
  const picker = components.get('add-site');
  const catalog = ((picker?.items as unknown[]) ?? []).flatMap((item): ComputeCatalogSite[] => {
    const entry = record(item);
    const id = text(entry?.value);
    const title = text(entry?.title);
    if (!entry || !id || !title) return [];
    const ways = ((entry.chips as unknown[]) ?? []).filter((chip): chip is string => typeof chip === 'string');
    return [{ id, title, subtitle: text(entry.subtitle), ways }];
  });
  return {
    pageId,
    surfaceId: surface.id,
    endpoints,
    catalog,
    openAdd: eventAction(components.get('add-open')?.action, 'add-open'),
    pick: eventAction(picker?.onPick, 'add-site'),
    signInDialogOpen: Boolean(record(model.dialogs)?.signin),
    model,
  } satisfies ComputeSurface;
}

async function readCompute(repository: Repository, signal?: AbortSignal): Promise<MachineCompute> {
  const page = findComputePage(await repository.pluginPages(signal));
  if (!page) return { kind: 'missing' };
  if (!page.available) return { kind: 'unavailable', reason: page.reason };
  const opened = await repository.openPluginPage(page.id, signal);
  const surface = opened.surfaces.find((entry) => entry.id === COMPUTE_SURFACE) ?? opened.surfaces[0];
  if (!surface) return { kind: 'unavailable', reason: '' };
  return { kind: 'ready', page: opened.page, surface: readComputeSurface(page.id, surface) };
}

/** Bound values (`{path}`) in an action's context, read from the page's data. */
function resolve(value: unknown, model: Json): unknown {
  const binding = record(value);
  if (binding && typeof binding.path === 'string' && Object.keys(binding).length === 1) {
    return binding.path
      .split('/')
      .filter(Boolean)
      .reduce<unknown>((at, key) => record(at)?.[key], model);
  }
  if (binding) return Object.fromEntries(Object.entries(binding).map(([key, entry]) => [key, resolve(entry, model)]));
  return value;
}

export async function sendComputeAction(
  repository: Repository,
  surface: ComputeSurface,
  action: ComputeAction,
  extra: Json = {},
): Promise<A2uiActionReply> {
  const reply = await repository.pluginPageAction(surface.pageId, {
    version: 'v0.9.1',
    action: {
      name: action.name,
      surfaceId: surface.surfaceId,
      sourceComponentId: action.sourceComponentId,
      timestamp: new Date().toISOString(),
      context: { ...(resolve(action.context, surface.model) as Json), ...extra },
    },
  });
  if (reply.outcome === 'tool_error') throw new Error(reply.error_text || reply.tool || action.name);
  return reply;
}

/** Reads the page afresh, so each action carries the tokens Relay holds now. */
async function freshSurface(repository: Repository): Promise<ComputeSurface> {
  const compute = await readCompute(repository);
  if (compute.kind !== 'ready')
    throw new Error(
      (compute.kind === 'unavailable' && compute.reason) || t`The Compute page isn't available`,
    );
  return compute.surface;
}

/** Relay checks one endpoint again (its row menu's Test). */
export async function checkComputeEndpoint(repository: Repository, id: string): Promise<void> {
  const surface = await freshSurface(repository);
  const action = surface.endpoints.find((endpoint) => endpoint.id === id)?.check;
  if (action) await sendComputeAction(repository, surface, action);
}

/**
 * Opens Relay's add dialog on the Compute page, with the site already chosen
 * when one is given; the page then asks for the protocol, tests and saves.
 */
export async function startAddingCompute(repository: Repository, site?: string): Promise<void> {
  let surface = await freshSurface(repository);
  if (surface.openAdd) await sendComputeAction(repository, surface, surface.openAdd);
  if (!site) return;
  surface = await freshSurface(repository);
  if (surface.pick) await sendComputeAction(repository, surface, surface.pick, { value: site });
}

export function useMachineRepository(machine: MachineEntry) {
  const { resolveConnection } = useConnectionSettings();
  return async () => createRepository(await resolveConnection(machine.connection));
}

export function machineComputeKey(machine: MachineEntry) {
  return queryKeys.key('machine-compute', machine.connection.endpoint, machineIdentityKey(machine));
}

/** What the machine's agent can reach, from Relay on that machine. */
export function useMachineCompute(machine: MachineEntry) {
  const repository = useMachineRepository(machine);
  return useQuery({
    enabled: machine.status.tone === 'success',
    queryKey: machineComputeKey(machine),
    queryFn: async ({ signal }) => readCompute(await repository(), signal),
    retry: false,
    staleTime: 15_000,
  });
}
