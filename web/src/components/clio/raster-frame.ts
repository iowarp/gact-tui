/**
 * The frame to draw along this view's `field` (a time, say): the first value of the
 * shared selection, or the bound value itself when the path holds one coordinate
 * (a slider's). Like the chart and map, the view reads the shared values through its
 * own field, whatever field name the view that wrote them used.
 */
export function selectedFrame(
  selection: unknown,
  field: string | undefined,
): string | number | undefined {
  if (!field) return undefined;
  if (typeof selection === 'string' || typeof selection === 'number') return selection;
  if (typeof selection !== 'object' || selection === null) return undefined;
  const state = selection as { values?: unknown };
  const first = Array.isArray(state.values) ? state.values[0] : undefined;
  return typeof first === 'string' || typeof first === 'number' ? first : undefined;
}
