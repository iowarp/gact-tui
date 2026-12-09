import { t } from '@lingui/core/macro';
import type { Workspace } from '@clio/core/v3';

/** Conversations started outside a project folder live in the default workspace. */
export const DEFAULT_WORKSPACE_ID = 'ws_default';

// i18n-ignore: a search term, not copy; the shown name is translated below.
const DEFAULT_WORKSPACE_SEARCH_TERM = 'Conversations';

type NamedWorkspace = { id: string; display_name?: string; name?: string };

/** The default workspace is shown as "Conversations" wherever a workspace is named. */
export function workspaceName(workspace: NamedWorkspace): string {
  if (workspace.id === DEFAULT_WORKSPACE_ID) return t`Conversations`;
  return workspace.display_name || workspace.name || workspace.id;
}

/**
 * The text a search matches for a workspace: its shown name, plus the default
 * workspace's English name so typing "conversations" still finds it in any locale.
 */
export function workspaceSearchName(workspace: NamedWorkspace): string {
  const name = workspaceName(workspace);
  return workspace.id === DEFAULT_WORKSPACE_ID && name !== DEFAULT_WORKSPACE_SEARCH_TERM
    ? `${name} ${DEFAULT_WORKSPACE_SEARCH_TERM}`
    : name;
}

function splitPathSegments(path: string): string[] {
  return path.split(/[\\/]+/).filter(Boolean);
}

/** Human machine name for a connection id; never exposes raw ids like "local". */
function machineDisplayName(
  connectionId: string | undefined,
  machineNames?: ReadonlyMap<string, string> | Readonly<Record<string, string>>,
): string | undefined {
  if (!connectionId) return undefined;
  const trimmed = connectionId.trim();
  if (!trimmed) return undefined;
  if (machineNames instanceof Map) {
    const found = machineNames.get(trimmed)?.trim();
    if (found) return found;
  } else if (machineNames) {
    const found = (machineNames as Readonly<Record<string, string>>)[trimmed]?.trim();
    if (found) return found;
  }
  if (trimmed === 'local' || trimmed === 'active') return t`This computer`;
  return undefined;
}

/**
 * Shortest distinguishing path suffix for each workspace in a same-named group.
 * Strips a leaf segment shared by the group (or matching the workspace name)
 * when parents exist so `D:\science\flat-NDP` vs `D:\campaigns\flat-NDP` yields
 * `science` vs `campaigns`, and climbs ancestors (`a/exp` vs `b/exp`) when
 * immediate parents collide. A workspace whose path has no parent gets no
 * artificial fallback.
 */
function shortestPathQualifiers(
  name: string,
  group: readonly Workspace[],
): Map<string, string | undefined> {
  const lowerName = name.trim().toLowerCase();
  const rawSegments = new Map<string, string[]>();
  for (const workspace of group) {
    rawSegments.set(workspace.id, splitPathSegments(workspace.path));
  }

  // Strip the trailing folder when every workspace with a path shares that
  // exact leaf (or its leaf equals the displayed name) and at least one has a
  // parent folder to disambiguate with.
  const nonEmpty = [...rawSegments.values()].filter((parts) => parts.length > 0);
  const firstLeaf = nonEmpty[0]?.at(-1)?.toLowerCase();
  const allShareLeaf =
    nonEmpty.length > 0 &&
    firstLeaf !== undefined &&
    nonEmpty.every((parts) => parts.at(-1)?.toLowerCase() === firstLeaf);
  const hasAnyParent = nonEmpty.some((parts) => parts.length > 1);

  const candidates = new Map<string, string[]>();
  for (const workspace of group) {
    const parts = rawSegments.get(workspace.id) ?? [];
    if (parts.length === 0) {
      candidates.set(workspace.id, []);
      continue;
    }
    const leafLower = parts.at(-1)?.toLowerCase();
    const stripLeaf = (allShareLeaf && hasAnyParent) || leafLower === lowerName;
    candidates.set(workspace.id, stripLeaf ? parts.slice(0, -1) : parts);
  }

  const result = new Map<string, string | undefined>();
  for (const workspace of group) {
    const parts = candidates.get(workspace.id) ?? [];
    if (parts.length === 0) {
      result.set(workspace.id, undefined);
      continue;
    }
    // Compare against other workspaces that have a different full candidate path
    // (two rows with the exact same path on different machines are told apart by
    // their machine name rather than expanding the entire path).
    const ownFull = parts.join('/').toLowerCase();
    const othersWithDifferentPath = group.filter((other) => {
      if (other.id === workspace.id) return false;
      const otherParts = candidates.get(other.id) ?? [];
      return otherParts.length > 0 && otherParts.join('/').toLowerCase() !== ownFull;
    });

    if (othersWithDifferentPath.length === 0) {
      // Every other row has either the exact same path (different machines) or
      // no parent folder at all.
      const anyOtherHasNoPath = group.some(
        (other) => other.id !== workspace.id && (candidates.get(other.id)?.length ?? 0) === 0,
      );
      result.set(workspace.id, anyOtherHasNoPath ? parts.at(-1) : undefined);
      continue;
    }

    let chosen = parts.join('/');
    for (let depth = 1; depth <= parts.length; depth += 1) {
      const suffix = parts.slice(-depth).join('/');
      const suffixLower = suffix.toLowerCase();
      const collides = othersWithDifferentPath.some((other) => {
        const otherParts = candidates.get(other.id) ?? [];
        const otherSuffix = otherParts.slice(-depth).join('/').toLowerCase();
        return otherSuffix === suffixLower;
      });
      if (!collides) {
        chosen = suffix;
        break;
      }
    }
    result.set(workspace.id, chosen);
  }
  return result;
}

export interface WorkspaceDisplayLabel {
  name: string;
  qualifiers: readonly string[];
}

export interface WorkspaceLabelOptions {
  /** Optional map of connection_id -> human machine name (e.g. "This computer", "Polaris"). */
  machineNames?: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
}

export function workspaceLabelText(label: WorkspaceDisplayLabel): string {
  return [label.name, ...label.qualifiers].join(' ');
}

export function workspaceLabels(
  workspaces: readonly Workspace[],
  options: WorkspaceLabelOptions = {},
): Map<string, WorkspaceDisplayLabel> {
  const grouped = new Map<string, Workspace[]>();
  for (const workspace of workspaces) {
    const name = workspaceName(workspace);
    const current = grouped.get(name) ?? [];
    current.push(workspace);
    grouped.set(name, current);
  }

  const labels = new Map<string, WorkspaceDisplayLabel>();
  for (const [name, group] of grouped) {
    if (group.length === 1) {
      const workspace = group[0];
      if (workspace) labels.set(workspace.id, { name, qualifiers: [] });
      continue;
    }
    const distinctMachines = new Set(group.map((workspace) => workspace.connection_id));
    const multipleMachines = distinctMachines.size > 1;
    const pathQualifiers = shortestPathQualifiers(name, group);

    for (const workspace of group) {
      const qualifiers: string[] = [];
      const seen = new Set<string>([name.trim().toLowerCase()]);
      const addQualifier = (value: string | undefined) => {
        const trimmed = value?.trim();
        if (!trimmed) return;
        const key = trimmed.toLowerCase();
        if (seen.has(key)) return;
        seen.add(key);
        qualifiers.push(trimmed);
      };

      addQualifier(pathQualifiers.get(workspace.id));
      if (multipleMachines) {
        addQualifier(machineDisplayName(workspace.connection_id, options.machineNames));
      }

      labels.set(workspace.id, { name, qualifiers });
    }
  }
  return labels;
}
