import type { ToolInvocation } from './domain.js';

const childIndexCache = new WeakMap<
  Readonly<Record<string, ToolInvocation>>,
  Map<string, ToolInvocation[]>
>();

function childIndexFor(
  tools: Readonly<Record<string, ToolInvocation>>,
): Map<string, ToolInvocation[]> {
  let index = childIndexCache.get(tools);
  if (index) return index;
  index = new Map<string, ToolInvocation[]>();
  for (const tool of Object.values(tools)) {
    const parentId = tool.parent_call_id;
    if (!parentId) continue;
    let bucket = index.get(parentId);
    if (!bucket) {
      bucket = [];
      index.set(parentId, bucket);
    }
    bucket.push(tool);
  }
  for (const bucket of index.values()) {
    if (bucket.length > 1) {
      bucket.sort((a, b) => (a.started_at ?? '').localeCompare(b.started_at ?? ''));
    }
  }
  childIndexCache.set(tools, index);
  return index;
}

/** The calls made from inside `parentId` (a run_code script's tool calls), oldest first. */
export function childToolInvocations(
  tools: Readonly<Record<string, ToolInvocation>>,
  parentId: string,
): ToolInvocation[] {
  const children = childIndexFor(tools).get(parentId);
  return children ? children.slice() : [];
}

/** Whether a call is shown under its parent rather than as its own row. */
export function isNestedToolInvocation(
  tool: ToolInvocation,
  tools: Readonly<Record<string, ToolInvocation>>,
): boolean {
  return Boolean(tool.parent_call_id && tools[tool.parent_call_id]);
}
