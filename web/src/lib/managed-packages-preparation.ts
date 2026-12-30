import type { RuntimeEcosystem, ServiceHealth, ServiceIntegrationHealth } from '@clio/core/v3';
import { MANAGED_PACKAGES_PREPARE_PATH, TransportError } from '@clio/core/v3';
import type { StatusTone } from '@/components/clio/primitives/status-indicator';
import { healthNextAction, healthSummary } from '@/lib/health-messages';
import { i18n } from '@/i18n/instance';
import { SOURCE_LOCALE } from '@/i18n/locales';
import { ph, t } from '@lingui/core/macro';
import { vocab } from '@/lib/brand-vocabulary';

/**
 * The document tools (their packages and the converter that makes PDF previews) prepare
 * in the background after install or on first use. While they do, the agent answers a PDF rendition with 503
 * `managed_packages_preparing` and its `/v1/health` row `managed_packages` reads
 * degraded with a `progress` record. This reads both into one shape.
 */
export const MANAGED_PACKAGES = 'managed_packages';
const REASON_PREPARING = 'managed_packages_preparing';
const REASON_FAILED = 'managed_packages_install_failed';
const REASON_INTERRUPTED = 'managed_packages_preparation_interrupted';
const REASON_NOT_PREPARED = 'managed_packages_not_prepared';
const REASON_PYTHON_MISSING = 'managed_packages_python_missing';
/** The Python environment is gone, and managed Node.js lived inside it. */
export const NPM_DEPENDS_ON_PYTHON = 'managed_packages_npm_depends_on_python';
/** Python is ready but its Node.js and npm are missing. */
export const NPM_MISSING = 'managed_packages_npm_missing';

/** How long to wait before asking again when the service named no delay. Unit: ms. */
export const PREPARATION_RETRY_MS = 5_000;

export type PreparationComponentStatus = 'pending' | 'preparing' | 'ready' | 'skipped';

export interface PreparationComponent {
  key: string;
  status: PreparationComponentStatus;
  /** In the interface language when the component is known, else the service's own label. */
  label: string;
}

export interface PackagePreparation {
  state: 'preparing' | 'failed' | 'interrupted';
  /** What is happening now, in the interface language. */
  step: string;
  completed?: number;
  total?: number;
  /** When the preparation started, as epoch milliseconds on this computer's clock. */
  startedAt?: number;
  components: PreparationComponent[];
  /** Failed or interrupted: a plain sentence, what to do, and the service's own report. */
  summary?: string;
  nextAction?: string;
  technical?: string;
}

/**
 * The preparation a rendition or file preview is waiting on, or undefined for any other
 * error. The typed reason decides, whatever the status: a service may answer 503 with
 * progress or 501 `rendition_unavailable` with only the reason.
 */
export function preparationFromError(
  error: unknown,
  receivedAt = Date.now(),
): PackagePreparation | undefined {
  if (!(error instanceof TransportError)) return undefined;
  const details = record(error.details);
  if (error.code !== REASON_PREPARING && details.reason !== REASON_PREPARING) return undefined;
  const elapsed = number(details.elapsed_seconds);
  return preparing(details, elapsed === undefined ? undefined : receivedAt - elapsed * 1000);
}

/** How long the service asked a waiting rendition to wait before asking again. Unit: ms. */
export function preparationRetryMs(error: unknown): number {
  return error instanceof TransportError && error.retryAfterMs !== undefined
    ? Math.max(1_000, error.retryAfterMs)
    : PREPARATION_RETRY_MS;
}

/**
 * The `managed_packages` health row as a preparation: preparing, failed or interrupted.
 * Undefined while it is ready, skipped or not reported. Its `progress` is present only
 * while it prepares; without it, the row's typed reason still tells the state.
 */
export function preparationFromHealth(
  row: ServiceIntegrationHealth | undefined,
): PackagePreparation | undefined {
  if (!row || row.name !== MANAGED_PACKAGES) return undefined;
  if (row.progress || row.reason === REASON_PREPARING) {
    const progress = record(row.progress);
    return preparing(progress, instant(progress.started_at));
  }
  if (row.reason === REASON_FAILED || row.reason === REASON_INTERRUPTED) {
    const interrupted = row.reason === REASON_INTERRUPTED;
    return {
      state: interrupted ? 'interrupted' : 'failed',
      step: interrupted ? t`Document tools setup stopped before it finished` : t`Document tools couldn't get ready`,
      components: [],
      summary: interrupted
        ? t`Setup was interrupted, for example when ${ph({ agent: vocab.agent })} closed. Other work is unaffected.`
        : t`The document tools could not be downloaded or set up. Other work is unaffected.`,
      nextAction: healthNextAction(row),
      // The probe's own report carries the raw failure and the terminal repair.
      technical: text(row.detail) ?? text(row.summary),
    };
  }
  return undefined;
}

/**
 * A rendition or file preview the service could not make because its converter could
 * not be set up: its next step and its folded report. Undefined for any other error, including
 * a service too old to name a next step (the file then reads as one with no viewer).
 */
export function preparationFailureFromError(error: unknown): PackagePreparation | undefined {
  if (!(error instanceof TransportError)) return undefined;
  const details = record(error.details);
  if (details.reason === REASON_PREPARING || error.code === REASON_PREPARING) return undefined;
  if (error.code !== 'rendition_unavailable' || !text(details.next_action)) return undefined;
  return {
    state: 'failed',
    step: t`Document tools couldn't get ready`,
    components: [],
    // The step beside the viewer's Retry button (health.next.documents_select_retry).
    nextAction: healthNextAction({
      next_action: text(details.next_action),
      next_action_key: text(details.next_action_key) ?? 'health.next.documents_select_retry',
    }),
    technical: text(details.technical),
  };
}

/** What Export to PDF says while a preparation keeps it from working. */
export function preparationExportNote(preparation: PackagePreparation): string {
  return preparation.state === 'preparing'
    ? t`Document previews are getting ready`
    : preparation.state === 'interrupted'
      ? t`Document tools setup stopped before it finished`
      : t`Document tools couldn't get ready`;
}

/** Whether this health row says the preparation is over (ready or skipped). */
export function preparationFinished(row: ServiceIntegrationHealth | undefined): boolean {
  if (!row) return false;
  return row.status === 'ready' && preparationFromHealth(row) === undefined;
}

/**
 * What a waiting viewer shows: a failure health reports after the last answer, else the
 * answer's own progress, or health's progress when the answer named only the reason.
 */
export function viewerPreparation(
  answer: PackagePreparation | undefined,
  newerHealth: ServiceIntegrationHealth | undefined,
): PackagePreparation | undefined {
  if (!answer) return undefined;
  const reported = preparationFromHealth(newerHealth);
  if (reported && reported.state !== 'preparing') return reported;
  if (reported && answer.total === undefined && !answer.components.length)
    return { ...reported, startedAt: reported.startedAt ?? answer.startedAt };
  return answer;
}

/**
 * The document tools before their environment was ever prepared: they are
 * set up the first time a document or a Python package needs them, so this is not a
 * fault.
 */
export function preparationNotStarted(row: ServiceIntegrationHealth | undefined): boolean {
  return Boolean(
    row && row.name === MANAGED_PACKAGES && row.reason === REASON_NOT_PREPARED && !row.progress,
  );
}

/**
 * The document tools were ready once, but their Python environment is gone.
 * Unlike a first setup, this needs a repair.
 */
export function preparationNeedsRepair(row: ServiceIntegrationHealth | undefined): boolean {
  return Boolean(
    row && row.name === MANAGED_PACKAGES && row.reason === REASON_PYTHON_MISSING && !row.progress,
  );
}

/**
 * The runtime environment this health row asks to repair, from the repair endpoint the
 * service names (needs repair or failed). A service that predates the endpoint still
 * names the missing Python environment by its reason.
 */
export function preparationRepairEcosystem(
  row: ServiceIntegrationHealth | undefined,
): RuntimeEcosystem | undefined {
  if (!row || row.name !== MANAGED_PACKAGES || row.progress) return undefined;
  const match = row.endpoint?.match(/^\/v1\/runtime\/packages\/(python|npm|browser)\/repair$/u);
  if (match) return match[1] as RuntimeEcosystem;
  return preparationNeedsRepair(row) ? 'python' : undefined;
}

/**
 * Whether this health row offers to start the preparation again: the service names its
 * prepare route as the row's endpoint after the preparation failed or stopped.
 */
export function preparationRetryable(row: ServiceIntegrationHealth | undefined): boolean {
  return Boolean(
    row &&
      row.name === MANAGED_PACKAGES &&
      !row.progress &&
      row.endpoint === MANAGED_PACKAGES_PREPARE_PATH,
  );
}

/**
 * Health as it reads once the person selects Retry: the failed or stopped row
 * reads preparing from that moment, until the service's own record replaces it. Health
 * without such a row returns unchanged.
 */
export function healthWithPreparationStarting(
  health: ServiceHealth,
  startedAt: number,
): ServiceHealth {
  const index = health.integrations.findIndex((row) => preparationRetryable(row));
  const row = health.integrations[index];
  if (!row) return health;
  const integrations = [...health.integrations];
  integrations[index] = {
    name: row.name,
    required: row.required,
    config_source: row.config_source,
    status: 'degraded',
    reason: REASON_PREPARING,
    summary_key: 'health.managed_packages.managed_packages_preparing',
    next_action_key: 'health.next.documents_wait',
    progress: {
      phase: null,
      completed_count: null,
      total_count: null,
      components: null,
      started_at: startedAt / 1000,
    },
  };
  return { ...health, integrations };
}

/** The preparation, when this health row says it failed or stopped before finishing. */
export function preparationStalled(
  row: ServiceIntegrationHealth | undefined,
): PackagePreparation | undefined {
  const preparation = preparationFromHealth(row);
  return preparation?.state === 'preparing' ? undefined : preparation;
}

function preparing(details: Record<string, unknown>, startedAt?: number): PackagePreparation {
  const parts = components(details.components);
  const completed = number(details.completed_count);
  const total = number(details.total_count);
  return {
    state: 'preparing',
    step: currentStep(text(details.phase), parts),
    completed: completed ?? (parts.length ? parts.filter(done).length : undefined),
    total: total ?? (parts.length || undefined),
    startedAt,
    components: parts,
  };
}

const done = (part: PreparationComponent) => part.status === 'ready' || part.status === 'skipped';

/**
 * English shows the service's own phase, which can be more specific (a download's
 * progress). Other languages say the same from the components, in their words.
 */
function currentStep(phase: string | undefined, parts: PreparationComponent[]): string {
  if (phase && i18n.locale === SOURCE_LOCALE) return phase.replace(/\.{3}$/u, '…');
  const active = parts.find((part) => part.status === 'preparing');
  const waiting = parts.find((part) => part.status === 'pending');
  const next = active ?? waiting;
  if (next) return t`Setting up ${ph({ part: next.label })}…`;
  if (parts.length) return t`Finishing up…`;
  return t`Getting the document tools ready…`;
}

function componentLabel(key: string, label: string | undefined): string {
  const known: Record<string, string> = {
    packages: t`Document tools`,
    helper: t`Document previews`,
    gh: t`GitHub command-line tool`,
    rg: t`File search`,
    tectonic: t`LaTeX`,
  };
  if (label && (i18n.locale === SOURCE_LOCALE || !known[key])) return label;
  return known[key] ?? label ?? t`Another component`;
}

function components(value: unknown): PreparationComponent[] {
  return Object.entries(record(value)).map(([key, entry]) => {
    const item = record(entry);
    const status = text(item.status);
    return {
      key,
      status:
        status === 'preparing' || status === 'ready' || status === 'skipped' ? status : 'pending',
      label: componentLabel(key, text(item.label)),
    };
  });
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** Epoch seconds or an ISO time, as epoch milliseconds. */
function instant(value: unknown): number | undefined {
  const seconds = number(value);
  if (seconds !== undefined) return seconds * 1000;
  const parsed = typeof value === 'string' ? Date.parse(value) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * A health row's status while the document tools prepare (work in progress, not a problem) or before
 * its first preparation (not set up yet). Undefined in every other state, which keeps the
 * row's own status.
 */
export function preparationStatus(
  integration: ServiceIntegrationHealth,
): { tone: StatusTone; label: string } | undefined {
  if (preparationFromHealth(integration)?.state === 'preparing')
    return { tone: 'running', label: t`Getting ready` };
  if (preparationNotStarted(integration)) return { tone: 'idle', label: t`Not set up yet` };
  if (preparationNeedsRepair(integration)) return { tone: 'warning', label: t`Needs repair` };
  return undefined;
}

/**
 * What the row says before its first preparation, from the service's own keys: its
 * sentence, and no next step because nothing needs doing. Undefined in any other state.
 */
export function preparationNotStartedCopy(
  integration: ServiceIntegrationHealth,
): { summary: string; nextAction: string | undefined } | undefined {
  return preparationNotStarted(integration)
    ? {
        summary:
          healthSummary(integration) ??
          t`Document tools aren't set up yet; they are installed the first time you use them.`,
        nextAction: healthNextAction(integration),
      }
    : undefined;
}
