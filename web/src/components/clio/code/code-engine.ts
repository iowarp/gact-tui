import {
  TransportError,
  commandDefinitionSchema,
  type CodeEngineCatalog,
  type CodeEngineStatus,
  type CodeSessionRecord,
  type CommandDefinition,
  type ContextSnapshot,
} from '@clio/core/v3';
import { t } from '@lingui/core/macro';

export const NEW_THREAD_PARAM = 'new';
export const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
export const str = (v: unknown) => (typeof v === 'string' ? v : '');

export interface CodeEngineCommand {
  name: string;
  description: string;
  hint: string;
}
export interface CodeGitProblem {
  title: string;
  message: string;
  code?: string;
  files?: readonly string[];
  details?: Record<string, unknown>;
}
export interface CodeGitOutcome {
  title: string;
  detail?: string;
  href?: string;
  warning?: boolean;
}

export const engineBlocker = (engine?: CodeEngineStatus): string | null =>
  !engine || engine.available
    ? null
    : engine.unavailable_reason || t`The coding engine is not installed.`;

export function engineForModel(catalog: CodeEngineCatalog, providerId = '') {
  const id = catalog.provider_engines?.[providerId.trim()] ?? catalog.default_engine_id;
  // Older agents did not publish routing. Only a sole engine is unambiguous.
  if (!id && catalog.engines.length === 1) return catalog.engines[0];
  return catalog.engines.find((engine) => engine.id === id);
}

export const threadEngine = (session: CodeSessionRecord, engines: readonly CodeEngineStatus[]) =>
  engines.find((engine) => engine.id === session.metadata?.code?.engine_id);

export const threadBlocker = (session: CodeSessionRecord, engine?: CodeEngineStatus) =>
  engineBlocker(engine) ??
  ((session.metadata?.code?.auth_mode ?? engine?.auth_mode) === 'proxy' && !session.model?.model_id
    ? t`no model is chosen. Pick one from Choose a model.`
    : null);

export function parseEngineCommands(payload: unknown): CodeEngineCommand[] {
  const rows = record(payload).commands;
  return Array.isArray(rows)
    ? rows
        .map(record)
        .filter((r) => Boolean(str(r.name)))
        .map((r) => ({ name: str(r.name), description: str(r.description), hint: str(r.hint) }))
    : [];
}

export function parseCodeContext(
  sessionId: string,
  payload: unknown,
  observedAt: string,
): ContextSnapshot | undefined {
  const { used, size } = record(payload);
  if (typeof used !== 'number' || typeof size !== 'number') return undefined;
  return {
    session_id: sessionId,
    used_tokens: used,
    used_tokens_source: 'provider',
    limit_tokens: size || undefined,
    usage_recorded_at: observedAt,
    provenance: { source: 'provider', observed_at: observedAt, stale: false },
  };
}

export function storedEngineState(session: {
  id: string;
  updated_at: string;
  metadata: Record<string, unknown>;
}) {
  const kept = record(session.metadata.code_engine);
  return {
    commands: parseEngineCommands(kept),
    context: parseCodeContext(session.id, kept.context, session.updated_at),
  };
}

export function withEngineCommands(
  commands: readonly CommandDefinition[],
  engine: readonly CodeEngineCommand[],
) {
  const taken = new Set(commands.map((c) => c.id));
  const engineIds = new Map<string, string>();
  const rows = engine.map((cmd) => {
    const qualified = `/engine:${cmd.name}`;
    const shared = taken.has(`/${cmd.name}`);
    const id = shared ? qualified : `/${cmd.name}`;
    engineIds.set(id, cmd.name);
    return commandDefinitionSchema.parse({
      id,
      name: `/${cmd.name}`,
      qualified_id: qualified,
      title: cmd.description,
      source: 'engine',
      label: t`engine`,
      ambiguous: shared,
      argument_hint: cmd.hint || undefined,
    });
  });
  return { commands: [...commands, ...rows], engineIds };
}

export function gitProblem(title: string, error: unknown): CodeGitProblem {
  if (!(error instanceof Error)) return { title, message: String(error) };
  const typed = error instanceof TransportError ? error : undefined;
  const details = record(typed?.details);
  const remote = str(details.remote) || 'origin';
  const message =
    typed?.code === 'unknown_remote'
      ? t`Configure the ${remote} remote, then push again.`
      : error.message;
  return { title, message, code: typed?.code, details };
}
