import type { ExecutionProvenanceResult, ToolInvocation } from '@clio/core/v3';
import type { ObservabilityActivityItem } from './observability-activity';
import { provenanceFileFact } from './session-evidence-projection';
import { toolOperationLabel } from './tool-presentation';
import { compactDuration } from './workbench-activity-model';
import { t } from '@lingui/core/macro';

type ProvenanceSpan = ExecutionProvenanceResult['spans'][number];

/*
 * How a provenance span reads as one Activity row: its kind, its humane label
 * ("Read soil.csv", "Approved run script", "Created regrid.py v1") and the
 * transcript call it records, so the same action never appears twice.
 */

export function projectedKind(kind: string): ObservabilityActivityItem['kind'] {
  if (kind === 'artifact') return 'artifact';
  if (kind === 'resource') return 'resource';
  if (kind === 'interaction' || kind === 'interactive_work') return 'interaction';
  return 'tool';
}

export function projectedActivityDetail(kind: string): string | undefined {
  const detail =
    kind === 'tool'
      ? undefined
      : kind === 'artifact'
        ? t`Produced artifact`
        : kind === 'resource'
          ? t`Evidence source`
          : kind === 'interaction'
            ? t`Human interaction`
            : t`Interactive surface or MCP task`;
  return detail;
}

export function projectedToolName(toolName: string | undefined, label: string): string | undefined {
  if (toolName) return toolName;
  return /^Tool\s+([^\s]+)\s+(?:started|completed|failed)\.?$/iu.exec(label)?.[1];
}

/** How far a provenance span's start may sit from its transcript call's start. */
const SPAN_MATCH_WINDOW_MS = 2_000;

/**
 * The transcript call a provenance span records, matched by owner, tool and
 * start time. Consuming a match keeps two same-named calls from pairing twice.
 */
export function spanToolMatcher(knownTools: readonly ToolInvocation[]) {
  const consumed = new Set<string>();
  return (sessionId: string, toolName: string, at: number | null, consume: boolean) => {
    if (at === null || !knownTools.length) return undefined;
    let best: ToolInvocation | undefined;
    let bestGap = SPAN_MATCH_WINDOW_MS;
    for (const tool of knownTools) {
      if (tool.name !== toolName || tool.session_id !== sessionId) continue;
      if (consume && consumed.has(tool.id)) continue;
      const gap = Math.abs(Date.parse(tool.started_at ?? '') - at * 1_000);
      if (gap <= bestGap) {
        best = tool;
        bestGap = gap;
      }
    }
    if (best && consume) consumed.add(best.id);
    return best;
  };
}

function permissionTarget(tool: ToolInvocation | undefined): string | undefined {
  const input = tool?.input;
  if (!input || typeof input !== 'object') return undefined;
  const record = input as Record<string, unknown>;
  for (const key of ['path', 'file_path', 'filepath', 'target_path', 'uri', 'name']) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) {
      return value.trim().split(/[\\/]/u).filter(Boolean).at(-1) ?? value.trim();
    }
  }
  const command = record.command ?? record.cmd;
  if (typeof command === 'string' && command.trim()) {
    const first = command.trim().split(/\r?\n/u)[0]?.trim() ?? '';
    return first.length > 40 ? `${first.slice(0, 39)}…` : first;
  }
  return undefined;
}

/** "Approved write file hello.py": the decision and base action, never past tense or request id. */
export function permissionActivityLabel(
  fallback: string,
  toolName: string | undefined,
  tool: ToolInvocation | undefined,
): string {
  const decision = /resolved:\s*([a-z_]+)/iu.exec(fallback)?.[1]?.toLocaleLowerCase();
  const outcome =
    decision === 'allow' || decision === 'approve' || decision === 'approved'
      ? 'approved'
      : decision === 'deny' || decision === 'denied' || decision === 'reject'
        ? 'denied'
        : 'answered';
  const effectiveTool = tool?.name ?? toolName;
  const base = tool?.title?.trim() || (effectiveTool ? toolOperationLabel(effectiveTool) : '');
  const target = permissionTarget(tool);
  const action = base && target ? `${base} ${target}` : base;
  if (!action) {
    if (outcome === 'approved') return t`Approved a permission request`;
    if (outcome === 'denied') return t`Denied a permission request`;
    return t`Answered a permission request`;
  }
  const actionText = `${action.charAt(0).toLocaleLowerCase()}${action.slice(1)}`;
  if (outcome === 'approved') return t`Approved ${actionText}`;
  if (outcome === 'denied') return t`Denied ${actionText}`;
  return t`Answered ${actionText}`;
}

/**
 * The fact for a permission row: how long the approved action ran ("Approved
 * sbatch on ares 11m"). Decisions resolve within milliseconds of the call, so
 * the action's own run time is the one number that says something.
 */
export function permittedActionFact(
  spans: readonly ProvenanceSpan[],
  permission: ProvenanceSpan,
  toolName: string | undefined,
  call: ToolInvocation | undefined,
): string | undefined {
  const started = Date.parse(call?.started_at ?? '');
  const ended = Date.parse(call?.completed_at ?? '');
  if (Number.isFinite(started) && Number.isFinite(ended) && ended >= started) {
    return compactDuration(ended - started);
  }
  if (!toolName || permission.start_time === null) return undefined;
  const owner = permission.owner_session_id ?? permission.session_id;
  const run = spans.find(
    (span) =>
      span.kind === 'tool' &&
      span.event_type !== 'react.step.completed' &&
      projectedToolName(span.tool_name, span.label) === toolName &&
      (span.owner_session_id ?? span.session_id) === owner &&
      span.start_time !== null &&
      Math.abs(span.start_time - permission.start_time!) * 1_000 <= SPAN_MATCH_WINDOW_MS &&
      span.duration_ms !== null &&
      span.duration_ms > 0,
  );
  return run?.duration_ms ? compactDuration(run.duration_ms) : undefined;
}

export function projectedActivityLabel(
  kind: string,
  toolName: string | undefined,
  fallback: string,
  attributes: Record<string, unknown>,
): string {
  if (kind !== 'tool' || !toolName) {
    const trimmed = fallback.trim();
    // Recorder sentences ("Artifact regrid.py v1 created.") read as localized actions.
    const aliasMoved = /^Artifact (.+?) alias ['"](.+?)['"]\s*(?:→|->)\s*(.+?)\.?$/iu.exec(trimmed);
    if (aliasMoved) {
      const name = aliasMoved[1]!.replace(/^['"]|['"]$/gu, '');
      const version = aliasMoved[3]!.trim();
      return t`Updated ${name} to ${version}`;
    }
    const versionAdded =
      /^Artifact (.+?)\s+(v\d+)\s+added(?:\s*\(revises\s+(v\d+)\))?\.?$/iu.exec(trimmed);
    if (versionAdded) {
      const name = versionAdded[1]!.replace(/^['"]|['"]$/gu, '');
      const version = versionAdded[2]!.toLowerCase();
      const previous = versionAdded[3]?.toLowerCase();
      return previous
        ? t`Added ${name} ${version} (revises ${previous})`
        : t`Added ${name} ${version}`;
    }
    const reused =
      /^Session\s+\S+\s+used existing artifact\s+(.+?)\s+(v\d+)(?:\s*\([^)]*\))?\.?$/iu.exec(
        trimmed,
      );
    if (reused) {
      const name = reused[1]!.replace(/^['"]|['"]$/gu, '');
      const version = reused[2]!.toLowerCase();
      return t`Reused ${name} ${version}`;
    }
    const recorded = /^Artifact (.+?) (created|updated|deleted)\.?$/iu.exec(trimmed);
    if (recorded) {
      const name = recorded[1]!.replace(/^['"]|['"]$/gu, '');
      const verb = recorded[2]!.toLowerCase();
      if (verb === 'created') return t`Created ${name}`;
      if (verb === 'updated') return t`Updated ${name}`;
      if (verb === 'deleted') return t`Deleted ${name}`;
    }
    const proposed =
      /^(?:Artifact|.+?\s+proposed artifact)\s+['"](.+?)['"](?::|\s)\s*(created|already registered|rejected.*)$/iu.exec(
        trimmed,
      );
    if (proposed) {
      const name = proposed[1]!;
      const outcome = proposed[2]!.toLowerCase();
      if (outcome === 'created') return t`Created ${name}`;
      if (outcome === 'already registered') return t`Registered ${name}`;
      return t`Rejected ${name}`;
    }
    return trimmed.replace(/\.$/u, '');
  }
  const input = attributes.tool_input;
  const qualifier =
    input && typeof input === 'object'
      ? ['path', 'uri', 'resource_id', 'task_id']
          .map((key) => (input as Record<string, unknown>)[key])
          .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
      : undefined;
  const operation = provenanceFileFact(toolName) ?? toolOperationLabel(toolName);
  if (!qualifier) return operation;
  const compact = qualifier.split(/[\\/]/u).filter(Boolean).at(-1) ?? qualifier;
  return `${operation} ${compact}`;
}

export function projectedFilePath(
  toolName: string | undefined,
  attributes: Record<string, unknown>,
): string | undefined {
  // Only the file tools' `path` names a file; the listing and search tools' names a folder.
  if (!toolName || !provenanceFileFact(toolName)) return undefined;
  const input = attributes.tool_input;
  if (!input || typeof input !== 'object') return undefined;
  const value = (input as Record<string, unknown>).path;
  return typeof value === 'string' && value.trim() ? value : undefined;
}
