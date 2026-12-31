import { childToolInvocations, type ToolInvocation } from '@clio/core/v3';
import { formatList } from '@clio/view-kit/react/locale-format';
import { useContext } from 'react';
import { useLiveStore } from '@/store/live-store';
import { PresentationNavigation } from './presentation-navigation';
import { getToolActionLabel, getToolStatus } from './tool-presentation';
import { TOOL_OPERATIONS } from './tool-operation-contract';
import { imageReach, reachSummary } from './image-reach';

/** A background script's repeated calls to one tool, recorded once (`_clio_repeat`). */
export function repeatOf(
  tool: ToolInvocation,
): { count: number; first: string; last: string } | null {
  const input = tool.input;
  const repeat =
    input && typeof input === 'object' ? (input as Record<string, unknown>)._clio_repeat : null;
  if (!repeat || typeof repeat !== 'object') return null;
  const { count, first_at: first, last_at: last } = repeat as Record<string, unknown>;
  if (typeof count !== 'number' || count < 2) return null;
  return { count, first: String(first ?? ''), last: String(last ?? '') };
}

/**
 * What a script called, for its row: "View image ×4, shown to the model". Names
 * each tool in the order first called; whether images reached the model is said
 * once for the script.
 */
export function scriptCallsRecap(
  tools: Readonly<Record<string, ToolInvocation>>,
  parentId: string,
): { label: string; title: string; failedCount: number } | undefined {
  const children = childToolInvocations(tools, parentId);
  if (!children.length) return undefined;
  const counts = new Map<string, number>();
  let failedCount = 0;
  for (const tool of children) {
    // The contract's localized verb, as the call's own row says it, not the agent's English title.
    const definition = TOOL_OPERATIONS[tool.name];
    const name =
      definition && !definition.presentedAction ? definition.action : getToolActionLabel(tool);
    const repeat = repeatOf(tool)?.count ?? 1;
    counts.set(name, (counts.get(name) ?? 0) + repeat);
    if (getToolStatus(tool) === 'failed') failedCount += repeat;
  }
  const names = [...counts].map(([name, count]) => (count > 1 ? `${name} ×${count}` : name));
  const reaches = children.map(imageReach).filter((item) => item !== undefined);
  const reach = reachSummary(reaches);
  const label = formatList([...names, reach].filter((part): part is string => Boolean(part)));
  const details = [...new Set(reaches.map((item) => item.detail))];
  return {
    label,
    title: details.length ? [label, ...details].join('\n') : label,
    failedCount,
  };
}

/** A script row's recap from its calls, read without re-rendering for other tools' updates. */
export function useScriptCallsRecap(parentId: string | undefined) {
  const provided = useContext(PresentationNavigation)?.tools;
  const live = useLiveStore((state) => {
    if (!parentId || provided) return undefined;
    const recap = scriptCallsRecap(state.entities.tools, parentId);
    return recap ? `${recap.failedCount}\0${recap.title}` : undefined;
  });
  const encoded = parentId
    ? provided
      ? (() => {
          const recap = scriptCallsRecap(provided, parentId);
          return recap ? `${recap.failedCount}\0${recap.title}` : undefined;
        })()
      : live
    : undefined;
  if (!encoded) return undefined;
  const sep = encoded.indexOf('\0');
  const failedCount = Number.parseInt(encoded.slice(0, sep), 10) || 0;
  const title = encoded.slice(sep + 1);
  const [label, ...rest] = title.split('\n');
  return { label: label!, title: rest.length ? title : label!, failedCount };
}
