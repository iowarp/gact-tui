import type { MemoryDocument, MemoryPromptState, MemoryTier, Workspace } from '@clio/core/v3';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  BookOpenIcon,
  BrainIcon,
  FileTextIcon,
  FolderIcon,
  LaptopIcon,
  UserRoundIcon,
  UsersIcon,
  type LucideIcon,
} from 'lucide-react';
import { createElement, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { AdjustIcon } from '@clio/view-kit/react/icon-vocabulary';
import { memoryQueryKeys } from '@/lib/memory-cache';
import { downloadBlob } from '@clio/view-kit/a2ui/surface-export';
import type { TagTone } from './primitives/tag';
import { ph, plural, t } from '@lingui/core/macro';
import { formatLocale } from '@clio/view-kit/react/locale-format';

const TIME_FORMAT = new Intl.DateTimeFormat(formatLocale(), {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** The one date and time format on the Memory page. */
export function memoryTime(stamp: string | undefined): string {
  return stamp && !Number.isNaN(Date.parse(stamp))
    ? TIME_FORMAT.format(new Date(stamp))
    : t`Time not recorded`;
}

/** A failure in plain words: never an HTTP status line. */
export function memoryErrorText(error: unknown): string {
  const status =
    typeof error === 'object' && error && 'status' in error && typeof error.status === 'number'
      ? error.status
      : undefined;
  const message = error instanceof Error ? error.message.trim() : '';
  if (status === 404) return t`The connected agent does not offer this memory.`;
  if (status === 401 || status === 403) return t`This connection may not change memory.`;
  if (!message || /request failed|\bhttp\b|\b[45]\d\d\b/iu.test(message))
    return status && status >= 500
      ? t`The agent could not finish this.`
      : t`The agent could not be reached.`;
  return message;
}

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  profile: UserRoundIcon,
  preferences: AdjustIcon,
  areas: BrainIcon,
  topics: BookOpenIcon,
  environments: LaptopIcon,
  people: UsersIcon,
};

/** The glyph of a memory category, shared by the list rows and the detail pane. */
export function memoryCategoryIcon(category: string): LucideIcon {
  return CATEGORY_ICONS[category] ?? FileTextIcon;
}

/** A document's name as people read it: its description, else its slug in words. */
export function memoryDocumentTitle(document: Pick<MemoryDocument, 'description' | 'slug'>) {
  return document.description || document.slug.replaceAll('-', ' ');
}

export const liveFactCount = (document: MemoryDocument) =>
  document.facts.filter((fact) => fact.live).length;

export const factCountLabel = (count: number) => plural(count, { one: '# fact', other: '# facts' });

/** "Account" for account memory, else the workspace's name. */
export function memoryScopeTitle(scope: string, workspaceNames: ReadonlyMap<string, string>) {
  if (scope === 'user') return t`Account`;
  const id = scope.replace(/^project\//u, '');
  return workspaceNames.get(id) ?? id;
}

export interface MemoryPickerOption {
  value: string;
  label: string;
  icon?: ReactNode;
}

/** Account first, then each workspace that can keep its own memory. */
export function memoryScopeOptions(workspaces: readonly Workspace[]): MemoryPickerOption[] {
  return [
    { value: 'user', label: t`Account (across workspaces)`, icon: createElement(UserRoundIcon) },
    ...workspaces
      .filter((workspace) => workspace.id !== 'ws_global')
      .map((workspace) => ({
        value: `project/${workspace.id}`,
        label: workspace.name,
        icon: createElement(FolderIcon),
      })),
  ];
}

/** Saves a memory export (zip bytes) under a name derived from what was exported. */
export function saveMemoryArchive(bytes: Uint8Array, scope: string) {
  const stem = scope === 'all' ? 'memory' : `memory-${scope.replaceAll('/', '-')}`;
  downloadBlob(new Blob([new Uint8Array(bytes)], { type: 'application/zip' }), `${stem}.zip`);
}

/** Download one document as a memory export. */
export function useMemoryDocumentExport() {
  const repository = useRepository();
  const { captureOrigin, isOriginConnection } = useConnectionActionOrigin();
  return useMutation({
    mutationFn: (name: string) =>
      repository.exportMemory({ name }).then((bytes) => ({ bytes, name })),
    onMutate: () => captureOrigin(),
    onSuccess: ({ bytes, name }, _variables, origin) => {
      if (isOriginConnection(origin)) saveMemoryArchive(bytes, name);
    },
    onError: (error, _variables, origin) => {
      if (isOriginConnection(origin)) toast.error(memoryErrorText(error));
    },
  });
}

/** Profile and preferences are always built-in Core memories and cannot be unpinned. */
export function isBuiltInCoreMemory(
  document: Pick<MemoryDocument, 'category' | 'default_tier'>,
): boolean {
  return (
    document.category === 'profile' ||
    document.category === 'preferences' ||
    document.default_tier === 'core'
  );
}

/** Effective tier of a memory document: Core (full facts) or Index (one-line summary). */
export function effectiveMemoryTier(
  document: Pick<MemoryDocument, 'category' | 'default_tier' | 'tier' | 'pinned'>,
): MemoryTier {
  if (isBuiltInCoreMemory(document)) return 'core';
  if (document.tier) return document.tier;
  return document.pinned ? 'core' : 'index';
}

/** Actual prompt placement under the Core and Index token budgets. */
export function effectivePromptState(
  document: Pick<MemoryDocument, 'category' | 'default_tier' | 'tier' | 'pinned' | 'prompt_state'>,
): MemoryPromptState {
  if (document.prompt_state) return document.prompt_state;
  return effectiveMemoryTier(document) === 'core' ? 'core' : 'indexed';
}

export interface MemoryPlacementSummary {
  badge: string;
  tone: TagTone;
  reason: string;
  builtInCore: boolean;
  pinnedCore: boolean;
  tier: MemoryTier;
  promptState: MemoryPromptState;
}

/** Badge label, tone, and click-away explanation for why a memory is Core, Index, or omitted. */
export function memoryPlacementSummary(document: MemoryDocument): MemoryPlacementSummary {
  const builtInCore = isBuiltInCoreMemory(document);
  const tier = effectiveMemoryTier(document);
  const promptState = effectivePromptState(document);
  const pinnedCore = !builtInCore && tier === 'core';

  if (builtInCore) {
    if (promptState === 'core_overflow') {
      return {
        badge: t`In Index`,
        tone: 'caution',
        reason: t`Built-in Core memory, but the Core token budget is full so it is listed as a one-line summary in the Index this turn. The agent can still read its full facts on demand.`,
        builtInCore,
        pinnedCore,
        tier,
        promptState,
      };
    }
    if (promptState === 'omitted') {
      return {
        badge: t`Omitted`,
        tone: 'warning',
        reason: t`Built-in Core memory, but both Core and Index token budgets are full. The agent can still find and read it with memory_search or memory_read.`,
        builtInCore,
        pinnedCore,
        tier,
        promptState,
      };
    }
    return {
      badge: t`Built-in Core`,
      tone: 'info',
      reason: t`Profile and preferences are built-in Core memories. Their full facts are loaded into every conversation prompt.`,
      builtInCore,
      pinnedCore,
      tier,
      promptState,
    };
  }

  if (pinnedCore) {
    if (promptState === 'core_overflow') {
      return {
        badge: t`In Index`,
        tone: 'caution',
        reason: t`Pinned to Core, but the Core token budget is full. Its one-line summary is in the Index so the agent can still read its full facts on demand.`,
        builtInCore,
        pinnedCore,
        tier,
        promptState,
      };
    }
    if (promptState === 'omitted') {
      return {
        badge: t`Omitted`,
        tone: 'warning',
        reason: t`Pinned to Core, but both Core and Index token budgets are full. The agent can still find and read it with memory_search or memory_read.`,
        builtInCore,
        pinnedCore,
        tier,
        promptState,
      };
    }
    return {
      badge: t`Core`,
      tone: 'on',
      reason: t`Pinned to Core. Its full facts are loaded into every conversation prompt.`,
      builtInCore,
      pinnedCore,
      tier,
      promptState,
    };
  }

  if (promptState === 'omitted') {
    return {
      badge: t`Omitted`,
      tone: 'warning',
      reason: t`Past the Index token budget. The agent can still find and read this memory with memory_search or memory_read.`,
      builtInCore,
      pinnedCore,
      tier,
      promptState,
    };
  }

  return {
    badge: t`Index`,
    tone: 'chip',
    reason: t`Listed as a one-line summary in the Index. The agent reads its full facts on demand with memory_read. Pin it to keep its full facts in Core.`,
    builtInCore,
    pinnedCore,
    tier,
    promptState,
  };
}

/** Pin a memory to Core or unpin it back to the Index. */
export function useMemoryDocumentPin() {
  const repository = useRepository();
  const { scope, captureOrigin, isOriginConnection } = useConnectionActionOrigin();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ document, pinned }: { document: MemoryDocument; pinned: boolean }) =>
      repository.setMemoryDocumentPinned(document.name, {
        pinned,
        expected_sha: document.sha,
      }),
    onMutate: () => captureOrigin(),
    onSuccess: (updated, { document, pinned }, origin) => {
      const targetScope = origin?.scope ?? scope;
      client.setQueryData(memoryQueryKeys.document(targetScope, document.name), updated);
      void client.invalidateQueries({ queryKey: memoryQueryKeys.root(targetScope) });
      if (!isOriginConnection(origin)) return;
      const title = memoryDocumentTitle(document);
      toast.success(
        pinned ? t`Pinned to Core: ${ph({ title })}` : t`Moved to Index: ${ph({ title })}`,
      );
    },
    onError: (error, _variables, origin) => {
      if (isOriginConnection(origin)) toast.error(memoryErrorText(error));
    },
  });
}
