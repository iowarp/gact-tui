import type { ToolPresentationBlock } from '@clio/core/v3';

/**
 * Provenance blocks (`input-source-<i>` links, the `provenance-incomplete`
 * warning) are appended by the backend after the declared presentation
 * contract (#1336) to record which external files a tool read. They must
 * never affect the document fast-path decision below.
 */
export function isProvenanceBlock(block: ToolPresentationBlock): boolean {
  return block.id.startsWith('input-source-') || block.id === 'provenance-incomplete';
}

/** Unwrap a complete recorded object or one JSON text block; never parse bounded previews. */
export function toolResultRecord(value: unknown): Record<string, unknown> | undefined {
  const output = asRecord(value);
  if (output?.truncated) return output;
  const structured =
    output &&
    (asRecord(output.structuredContent) ??
      asRecord(output.structured_content) ??
      asRecord(output.result));
  if (structured) return structured;
  const blocks = Array.isArray(value) ? value : output?.content;
  if (Array.isArray(blocks) && blocks.length === 1) {
    const block = asRecord(blocks[0]);
    if (block?.type === 'text' && typeof block.text === 'string') {
      try {
        return asRecord(JSON.parse(block.text)) ?? output;
      } catch {
        return output;
      }
    }
  }
  return output;
}

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * Extract stdout/stderr/output from any shell tool payload, including settled
 * native task envelopes (`{ pending: false, handle: 'task_...', result: { result } }`)
 * and MCP `structuredContent` wrappers.
 */
export function shellOutputText(
  value: unknown,
): { stdout?: string; stderr?: string; combined?: string } | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? { combined: value } : undefined;
  }
  const outer = toolResultRecord(value);
  if (!outer) return undefined;
  // Unwrap a settled native task envelope (`pending: false`, `handle: task_*`, `result.result`).
  const envelopeRecord =
    outer.pending === false &&
    typeof outer.handle === 'string' &&
    outer.handle.startsWith('task_')
      ? asRecord(outer.result)
      : undefined;
  const inner = envelopeRecord
    ? (toolResultRecord(envelopeRecord.result) ?? asRecord(envelopeRecord.result) ?? outer)
    : outer;
  const stdout = typeof inner.stdout === 'string' && inner.stdout.length > 0 ? inner.stdout : undefined;
  const stderr = typeof inner.stderr === 'string' && inner.stderr.length > 0 ? inner.stderr : undefined;
  const output =
    !stdout && !stderr && typeof inner.output === 'string' && inner.output.length > 0
      ? inner.output
      : undefined;
  const combined = [stdout, stderr, output].filter(Boolean).join('');
  if (!combined) return undefined;
  return { stdout, stderr, combined };
}
