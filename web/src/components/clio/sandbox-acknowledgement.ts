import { useEffect } from 'react';
import { useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { SandboxStatus, SandboxWeaker, ServiceIntegrationHealth } from '@clio/core/v3';
import { vocab } from '@/lib/brand-vocabulary';
import { connectionScope } from '@/lib/connection-scope';
import { externalAgentQueryKeys } from '@/lib/external-agents';
import { healthNextAction, healthSummary, healthWarning } from '@/lib/health-messages';
import { useConnectionSettings } from '@/providers/connection-provider';
import { humanizeProtocolValue } from './presentation-labels';
import { t } from '@lingui/core/macro';

const { agent } = vocab;

/** The typed reason tokens (clio_agent.runtime.sandbox / sandbox_codex) worded specifically. */
export function sandboxReasonLabel(reason: string | null | undefined): string | undefined {
  switch (reason) {
    case 'codex_enforcement_unverified':
      return t`Not verified yet on this computer`;
    case 'sandbox_fence_pending_restart':
      return t`Set up, restart ${agent} to activate`;
    case 'codex_mxc_packaged_python':
      return t`${agent} is running on Microsoft Store Python`;
    case 'codex_mxc_unverified':
      return t`Protected execution did not pass verification on this computer`;
    case 'codex_mxc_launch_failed':
      return t`Protected execution failed to start`;
    case 'codex_mxc_not_on_this_computer':
      return t`This computer does not have the stronger protected execution`;
    case 'codex_mxc_probe_timeout':
      return t`Protected execution verification timed out`;
    case 'codex_mxc_probe_failed':
      return t`Protected execution verification failed`;
    case 'codex_mxc_version_unsupported':
      return t`The installed Codex version does not support Windows protected execution`;
    case 'codex_mxc_setup_in_progress':
      return t`Protected execution setup is already running`;
    default:
      return undefined;
  }
}

/** Localized banner warning for known server `warning_key` values (or their fixed wire text). */
export function sandboxWarningLabel(
  warningKey: string | undefined,
  warning?: string,
): string | undefined {
  const key =
    warningKey ??
    (warning?.startsWith('Protected execution is off.')
      ? 'health.sandbox.warning.off'
      : warning?.startsWith('Protected execution was just set up,')
        ? 'health.sandbox.warning.pending_restart'
        : undefined);
  switch (key) {
    case 'health.sandbox.warning.off':
      return t`Protected execution is off. Agent tools and the commands they run are not confined by an OS sandbox, so they can change any file your user account can. ${agent} still checks file-tool paths and records writes outside your workspace, but it does not prevent them.`;
    case 'health.sandbox.warning.pending_restart':
      return t`Protected execution was just set up, but tool servers started before that are still unconfined and can change any file your user account can until ${agent} restarts.`;
    default:
      return undefined;
  }
}

/** Localized next step for known typed sandbox reasons when the server sends no `next_action_key`. */
export function sandboxNextActionLabel(reason: string | undefined): string | undefined {
  switch (reason) {
    case 'codex_mxc_packaged_python':
      return t`Reinstall ${agent} with the installer, or rebuild a source checkout with uv-managed Python, then select Set up protected execution again`;
    case 'sandbox_fence_pending_restart':
      return t`Restart ${agent} to protect already-running tool servers`;
    case 'codex_enforcement_unverified':
      return t`Open Protected execution and select Set up protected execution to verify it`;
    case 'codex_windows_unprovisioned':
      return t`Open Protected execution and select Set up protected execution`;
    case 'codex_mxc_setup_in_progress':
      return t`Wait for setup to finish, then select Set up protected execution again`;
    default:
      return undefined;
  }
}

const INTERPRETER_PATH_IN_PARENS = /\(([A-Za-z]:\\[^)]+|\\\\[^)]+|\/[^)]+)\)/u;

/**
 * A setup-attention notice: one plain localized line, plus the raw technical
 * text (an interpreter path, the server's own wording) for a Details disclosure.
 */
export interface SandboxAttentionDescription {
  description?: string;
  detail?: string;
}

/** Build a localized setup-attention description from typed fields; raw paths stay technical. */
export function sandboxSetupAttentionDescription(row: SandboxStatus): SandboxAttentionDescription {
  const progress = row.setup_progress;
  const rawDetail = progress?.detail || row.detail || undefined;
  if (row.reason === 'codex_mxc_packaged_python') {
    return {
      description: t`${agent} is running on Microsoft Store Python, which Windows protected execution cannot launch.`,
      detail: (rawDetail && INTERPRETER_PATH_IN_PARENS.exec(rawDetail)?.[1]) || rawDetail,
    };
  }
  if (progress?.status === 'failed') {
    return {
      description: sandboxReasonLabel(row.reason) ?? t`Protected execution setup did not finish.`,
      detail: rawDetail,
    };
  }
  const description =
    (row.next_action_key ? healthNextAction(row) : undefined) ??
    sandboxNextActionLabel(row.reason) ??
    healthNextAction(row);
  return description ? { description } : { description: rawDetail };
}

/** What `/v1/system/sandbox` (or the `/v1/health` `sandbox` row) says about the fence. */
export type SandboxVerdictRow = Pick<
  ServiceIntegrationHealth,
  | 'status'
  | 'required'
  | 'reason'
  | 'next_action'
  | 'next_action_key'
  | 'next_action_params'
  | 'summary'
  | 'summary_key'
  | 'active'
  | 'acknowledgement_required'
  | 'warning'
  | 'warning_key'
  | 'weaker'
> & { resolved?: boolean; mechanism?: string };

/** What a part of the sandbox that is weaker than it could be means, in one sentence. */
export function sandboxWeakerLabel(weaker: SandboxWeaker): string {
  switch (weaker.part) {
    case 'fence':
      if (weaker.before) return t`The sandbox ${agent} used before could not be started.`;
      return weaker.warns
        ? t`${agent} runs programs in a weaker sandbox than this computer can have.`
        : t`This computer has no stronger sandbox.`;
    case 'network':
      return t`The sandbox does not stop a program that goes around the network rules of ${agent}.`;
    case 'plugins':
      return t`Programs of plugins run outside the containers that separate them from your files.`;
    case 'own_memory':
      return t`Commands can read the memory of the running ${agent}, with the keys it holds.`;
    case 'proxy':
      return t`Programs that ${agent} starts have no network, or ${agent} cannot hold them to its rules.`;
    default:
      return weaker.text;
  }
}

/** The check that settled it and what it said, as it said it. */
export function sandboxWeakerCheck({ check, detail }: SandboxWeaker): string {
  return detail ? `${check}: ${detail}` : check;
}

export interface SandboxInactive {
  /** Changes when the verdict changes, so a new verdict asks again. */
  key: string;
  warning?: string;
  reason?: string;
  nextAction?: string;
}

/**
 * Whether this start must be acknowledged because agent commands run without
 * the OS write fence. `pending` while the server has not resolved its backend
 * (or nothing was read yet): show nothing until it has.
 */
export function sandboxVerdict(
  row: SandboxVerdictRow | undefined,
): 'pending' | 'active' | SandboxInactive {
  if (!row || row.resolved === false) return 'pending';
  const inactive =
    row.acknowledgement_required ??
    (row.active === undefined
      ? // An older server only has the doctor row's state.
        row.required !== false && row.status !== 'ready' && row.status !== 'healthy'
      : !row.active);
  if (!inactive) return 'active';
  return {
    key: [row.reason, row.mechanism, row.warning_key ?? row.warning, row.next_action].join(
      '\u0000',
    ),
    warning: sandboxWarningLabel(row.warning_key, row.warning) ?? healthWarning(row),
    reason:
      sandboxReasonLabel(row.reason) ||
      healthSummary(row) ||
      (row.reason ? humanizeProtocolValue(row.reason) : undefined),
    nextAction:
      (row.next_action_key ? healthNextAction(row) : undefined) ??
      sandboxNextActionLabel(row.reason) ??
      healthNextAction(row),
  };
}

/**
 * Stable signature of whether OS protection is resolved and active (and why it
 * is inactive). Ignores progress ticks such as `elapsed_seconds` so polling
 * only invalidates downstream consumers on an actual protection transition.
 */
export function sandboxProtectionStateKey(row: SandboxVerdictRow | undefined): string | undefined {
  if (!row) return undefined;
  const verdict = sandboxVerdict(row);
  const verdictKey = typeof verdict === 'object' ? `inactive:${verdict.key}` : verdict;
  return `${row.resolved === false ? 'unresolved' : 'resolved'}\u0000${String(row.active)}\u0000${row.status}\u0000${verdictKey}`;
}

const observedSandboxProtectionByClient = new WeakMap<QueryClient, Map<string, string>>();

/**
 * Invalidate the current connection's external-agent list when OS protection
 * transitions (for example startup verification completing or setup activating
 * the fence). Deduplicated per QueryClient and connection scope so multiple
 * mounted sandbox observers never cause duplicate reads and unrelated
 * connections or independent plugin launchers stay untouched.
 */
export function useSyncExternalAgentsWithSandbox(row: SandboxVerdictRow | undefined) {
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const stateKey = sandboxProtectionStateKey(row);
  useEffect(() => {
    if (!stateKey) return;
    let byScope = observedSandboxProtectionByClient.get(queryClient);
    if (!byScope) {
      byScope = new Map<string, string>();
      observedSandboxProtectionByClient.set(queryClient, byScope);
    }
    const previous = byScope.get(scope);
    byScope.set(scope, stateKey);
    if (previous !== undefined && previous !== stateKey) {
      void queryClient.invalidateQueries({
        queryKey: externalAgentQueryKeys.list(scope),
      });
    }
  }, [queryClient, scope, stateKey]);
}
