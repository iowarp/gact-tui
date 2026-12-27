import type { MemoryDocument, Message, ToolInvocation } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { t } from '@lingui/core/macro';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { memoryQueryKeys } from '@/lib/memory-cache';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { MEMORY_CATEGORY_LABELS } from '@/components/clio/memory-presentation';
import type { GroundedMessageSource } from './grounded-message-sources';

export interface TurnMemoryRef {
  name: string;
  description?: string;
  firstLine?: string;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function firstFactLine(facts: unknown): string | undefined {
  if (!Array.isArray(facts)) return undefined;
  for (const item of facts) {
    const fact = asRecord(item);
    if (!fact || fact.live === false) continue;
    if (typeof fact.text === 'string' && fact.text.trim()) return fact.text.trim();
  }
  return undefined;
}

function firstBodyLine(text: string | undefined): string | undefined {
  if (!text) return undefined;
  let inFrontmatter = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line === '---') {
      inFrontmatter = !inFrontmatter;
      continue;
    }
    if (inFrontmatter || line.startsWith('#')) continue;
    const cleaned = line.replace(/^[-*+]\s+/u, '').trim();
    if (cleaned) return cleaned;
  }
  return undefined;
}

function isMemoryRecordName(value: string): boolean {
  const parts = value.split('/');
  return (
    (parts[0] === 'user' && parts.length === 3) || (parts[0] === 'project' && parts.length === 4)
  );
}

/**
 * Collect every memory document an assistant turn read (via memory tool calls or
 * `message.metadata.memory_used.read`) or had loaded into context (`memory_used.loaded`).
 */
export function extractTurnMemoryRefs(
  message: Message,
  tools?: Readonly<Record<string, ToolInvocation>>,
): TurnMemoryRef[] {
  if (message.role !== 'assistant') return [];

  const refs = new Map<string, TurnMemoryRef>();
  const add = (name: string, description?: string, firstLine?: string) => {
    const trimmed = name.trim();
    if (!trimmed || !isMemoryRecordName(trimmed)) return;
    const existing = refs.get(trimmed);
    if (existing) {
      if (!existing.description && description?.trim()) existing.description = description.trim();
      if (!existing.firstLine && firstLine?.trim()) existing.firstLine = firstLine.trim();
      return;
    }
    refs.set(trimmed, {
      name: trimmed,
      ...(description?.trim() ? { description: description.trim() } : {}),
      ...(firstLine?.trim() ? { firstLine: firstLine.trim() } : {}),
    });
  };

  // 1. Memory tool calls in this turn carry descriptions and facts directly.
  if (tools) {
    for (const block of message.blocks) {
      if (block.type !== 'tool') continue;
      const tool = tools[block.tool_id];
      if (!tool || tool.state === 'failed' || tool.state === 'cancelled') continue;
      const baseName = tool.name.split('__').at(-1) ?? tool.name;
      const output = asRecord(tool.output);
      const input = asRecord(tool.input);
      if (baseName === 'memory_read') {
        const name =
          (typeof output?.name === 'string' && output.name) ||
          (typeof input?.name === 'string' && input.name) ||
          tool.presentation?.blocks.find((b) => b.type === 'link' && b.target === 'memory')?.uri ||
          '';
        const description =
          (typeof output?.description === 'string' && output.description) ||
          tool.presentation?.blocks.find((b) => b.type === 'link' && b.target === 'memory')
            ?.label ||
          undefined;
        const firstLine =
          firstFactLine(output?.facts) ??
          firstBodyLine(typeof output?.text === 'string' ? output.text : undefined);
        if (name) add(name, description !== name ? description : undefined, firstLine);
      } else if (baseName === 'memory_search') {
        const hits = Array.isArray(output?.hits) ? output.hits : [];
        if (hits.length > 0) {
          for (const item of hits) {
            const hit = asRecord(item);
            if (!hit || typeof hit.name !== 'string') continue;
            const description =
              typeof hit.description === 'string' && hit.description !== hit.name
                ? hit.description
                : undefined;
            add(hit.name, description, firstFactLine(hit.facts));
          }
        } else {
          for (const presentationBlock of tool.presentation?.blocks ?? []) {
            if (
              presentationBlock.type === 'link' &&
              presentationBlock.target === 'memory' &&
              presentationBlock.uri
            ) {
              const label =
                presentationBlock.label && presentationBlock.label !== presentationBlock.uri
                  ? presentationBlock.label
                  : undefined;
              add(presentationBlock.uri, label);
            }
          }
        }
      }
    }
  }

  // 2. Turn metadata `memory_used` lists documents read this turn and loaded into context.
  const used = asRecord(message.metadata?.memory_used);
  if (used) {
    for (const key of ['read', 'loaded'] as const) {
      const list = used[key];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (typeof item === 'string') add(item);
      }
    }
  }

  return [...refs.values()];
}

function parseRecordParts(name: string): { scope: string; category: string; slug: string } {
  const parts = name.split('/');
  if (parts[0] === 'user' && parts.length === 3) {
    return { scope: 'user', category: parts[1], slug: parts[2] };
  }
  if (parts[0] === 'project' && parts.length === 4) {
    return { scope: `project/${parts[1]}`, category: parts[2], slug: parts[3] };
  }
  return { scope: parts[0] ?? '', category: parts[1] ?? '', slug: parts.at(-1) ?? name };
}

/** Human-readable title for a memory source: its description, else first live fact / line, else category or slug. */
export function memorySourceTitle(
  ref: TurnMemoryRef,
  document?: Pick<MemoryDocument, 'description' | 'facts' | 'text' | 'category' | 'slug'>,
): string {
  const description = document?.description?.trim() || ref.description?.trim();
  if (description) return description;
  const liveFact = document?.facts.find((fact) => fact.live && fact.text.trim())?.text.trim();
  if (liveFact) return liveFact;
  if (ref.firstLine) return ref.firstLine;
  const bodyLine = firstBodyLine(document?.text);
  if (bodyLine) return bodyLine;
  const parsed = parseRecordParts(ref.name);
  const category = document?.category || parsed.category;
  const slug = document?.slug || parsed.slug;
  if (category === 'profile' || category === 'preferences') {
    return MEMORY_CATEGORY_LABELS[category] ?? slug.replaceAll('-', ' ');
  }
  return slug.replaceAll('-', ' ');
}

/** Where a memory comes from: all workspaces (account), this workspace, or a named workspace. */
export function memorySourceOrigin(
  name: string,
  currentWorkspaceId: string | undefined,
  workspaceNames?: ReadonlyMap<string, string>,
): string {
  const { scope } = parseRecordParts(name);
  if (scope === 'user') return t`All workspaces`;
  if (scope.startsWith('project/')) {
    const id = scope.slice('project/'.length);
    if (currentWorkspaceId && id === currentWorkspaceId) return t`This workspace`;
    const workspaceName = workspaceNames?.get(id);
    if (workspaceName) return workspaceName;
    return t`Workspace`;
  }
  return t`Memory`;
}

export function buildMemorySources(
  refs: readonly TurnMemoryRef[],
  documents: ReadonlyMap<string, MemoryDocument> | undefined,
  currentWorkspaceId: string | undefined,
  workspaceNames?: ReadonlyMap<string, string>,
): GroundedMessageSource[] {
  return refs.map((ref) => {
    const doc = documents?.get(ref.name);
    const title = memorySourceTitle(ref, doc);
    const origin = memorySourceOrigin(ref.name, currentWorkspaceId, workspaceNames);
    return {
      href: `memory:${ref.name}`,
      kind: 'memory',
      title,
      description: origin,
      tooltip: t`Open in memory`,
    };
  });
}

/** Resolve turn memory references into source cards, querying memory documents only when needed. */
export function useTurnMemorySources(
  message: Message,
  tools: Readonly<Record<string, ToolInvocation>> | undefined,
  workspaceId: string | undefined,
): GroundedMessageSource[] {
  const refs = useMemo(() => extractTurnMemoryRefs(message, tools), [message, tools]);
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const hasMemories = refs.length > 0;
  const needsOtherWorkspaceNames = refs.some((ref) => {
    const { scope: refScope } = parseRecordParts(ref.name);
    return refScope.startsWith('project/') && refScope.slice('project/'.length) !== workspaceId;
  });

  const documentsQuery = useQuery({
    queryKey: memoryQueryKeys.documents(scope),
    queryFn: ({ signal }) => repository.memoryDocuments('all', signal),
    enabled: hasMemories,
    staleTime: 30_000,
  });

  const workspacesQuery = useQuery({
    queryKey: queryKeys.workspaces(settings.endpoint, scope),
    queryFn: ({ signal }) => repository.workspaces(signal),
    enabled: hasMemories && needsOtherWorkspaceNames,
    staleTime: 60_000,
  });

  return useMemo(() => {
    if (!refs.length) return [];
    const byName = documentsQuery.data
      ? new Map(documentsQuery.data.map((doc) => [doc.name, doc]))
      : undefined;
    const workspaceNames = workspacesQuery.data
      ? new Map(workspacesQuery.data.map((workspace) => [workspace.id, workspace.name]))
      : undefined;
    return buildMemorySources(refs, byName, workspaceId, workspaceNames);
  }, [documentsQuery.data, refs, workspaceId, workspacesQuery.data]);
}
