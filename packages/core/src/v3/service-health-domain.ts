/**
 * The service health wire (`GET /v1/health`): split out of `domain.ts`, which is at its
 * line-count limit, as its own concern (matching `sandbox-domain.ts`).
 */
export interface ServiceIntegrationHealth {
  name: string;
  status: string;
  detail?: string;
  summary?: string;
  config_source?: string;
  next_action?: string;
  /** Stable key of `summary` (`health.<row family>.<reason or state>`), for translation. */
  summary_key?: string;
  /** Stable key of `next_action` (`health.no_action`, `health.next.<id>`); absent when uncovered. */
  next_action_key?: string;
  /** Values (paths, commands, settings, a provider's name) the next action's sentence fills in. */
  next_action_params?: Record<string, string>;
  endpoint?: string;
  required?: boolean;
  /** Typed reason token (e.g. `codex_not_installed`); the `sandbox` row's, absent once ready. */
  reason?: string;
  /** `sandbox` row only: agent tools run inside an OS write fence now. */
  active?: boolean;
  /** `sandbox` row only: the fence resolved off, so the person must acknowledge running without it. */
  acknowledgement_required?: boolean;
  /** `sandbox` row only: the warning to show, present exactly when acknowledgement is required. */
  warning?: string;
  /** Stable key of `warning` (`health.sandbox.warning.<id>`), for translation. */
  warning_key?: string;
  /** `sandbox` row only: the parts of the sandbox that are weaker than they could be. */
  weaker?: SandboxWeaker[];
  /**
   * A long setup's progress while it runs; only `managed_packages` while it prepares:
   * phase, completed_count, total_count, components and started_at (epoch seconds).
   */
  progress?: Record<string, unknown>;
}

/** A part of the sandbox that is weaker than it could be on this computer. */
export interface SandboxWeaker {
  /** `sandbox_check_failed`, `sandbox_weaker_than_before`, `sandbox_proxy_failed` or, with nothing stronger to have, `sandbox_stronger_unavailable`. */
  reason: string;
  /** `fence`, `network`, `plugins`, `own_memory` or `proxy`. */
  part: string;
  /** The typed reason of the check that settled it, and what that check said. */
  check: string;
  detail: string;
  /** What an earlier start used, when that was stronger; empty otherwise. */
  before: string;
  /** Whether the person is told; the others are for the details. */
  warns: boolean;
  /** The service's own sentence. */
  text: string;
}

export interface ServiceHealth {
  healthy: boolean;
  uptime_s: number;
  overall_status: string;
  integrations: ServiceIntegrationHealth[];
  tool_hooks_installed?: boolean;
  /**
   * `starting` until the service can serve every request correctly, then `ready`.
   * `failed` once its start failed: it will not become ready until it is restarted.
   */
  readiness?: 'starting' | 'ready' | 'failed';
  /** What is still coming up while `readiness` is `starting` (task_runtime, marketplace, agent). */
  starting?: string[];
  /** Why the start failed, while `readiness` is `failed`. */
  failure?: ServiceStartFailure;
}

/** A failed start: a typed reason token and the plain message that says what to do. */
export interface ServiceStartFailure {
  reason: string;
  message: string;
}
