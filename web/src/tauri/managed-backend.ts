import {
  GACT_HTTP_TIMEOUT_MS,
  MANAGED_BACKEND_POLL_MS,
  MANAGED_BACKEND_PREPARE_POLL_MS,
  MANAGED_BACKEND_PREPARE_TIMEOUT_MS,
  MANAGED_BACKEND_READY_TIMEOUT_MS,
} from '@/lib/runtime-limits';
import { vocab } from '@/lib/brand-vocabulary';
import { readInstallLine, type RuntimeInstallProgress } from '@/lib/runtime-install-progress';
import { t } from '@lingui/core/macro';
import { startFailureText } from './start-refusal';

const { agent, product } = vocab;

export type ManagedBackendStatus =
  | {
      kind: 'starting';
      detail: 'checking_existing' | 'installing_runtime' | 'starting_service';
    }
  | { kind: 'ready' }
  | { kind: 'needs_install' }
  | { kind: 'error'; detail: string }
  /**
   * An agent already running on the attach port answered, but the desktop
   * can't obtain the bearer token it enforces (clio-agent#1478). `detail` is
   * the plain-language reason.
   */
  | { kind: 'auth_unavailable'; detail: string };

export interface ManagedBackendHandle {
  url: string;
  bearer_token: string;
  status: ManagedBackendStatus;
  /** The bundled runtime preparation's latest progress line, while it runs. */
  progress?: string;
}

interface ManagedBackendOptions {
  onStatus?: (status: ManagedBackendStatus) => void;
  /** What a first-use install is doing, as its installer reports it. */
  onInstallProgress?: (progress: RuntimeInstallProgress) => void;
  pollIntervalMs?: number;
  timeoutMs?: number;
  prepareTimeoutMs?: number;
}

/** Bundled apps replace their runtime with the signed payload; lightweight apps install it. */
export async function managedRuntimeUpdateMode(): Promise<
  'bundled' | 'writable' | 'bootstrap' | 'external'
> {
  return invokeManagedBackend('managed_runtime_update_mode');
}

async function invokeManagedBackend<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T> {
  const { invoke } = await import('@tauri-apps/api/core');
  let timer: number | undefined;
  try {
    return await Promise.race([
      args ? invoke<T>(command, args) : invoke<T>(command),
      new Promise<never>((_, reject) => {
        timer = window.setTimeout(
          () =>
            reject(
              new Error(
                t`${product} did not respond to the local service request. Retry local startup or reopen the app.`,
              ),
            ),
          GACT_HTTP_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

export async function getManagedBackend(): Promise<ManagedBackendHandle> {
  return invokeManagedBackend<ManagedBackendHandle>('get_backend');
}

/** Only a Desktop-owned runtime may be changed as part of a Desktop update. */
export async function hasManagedRuntime(): Promise<boolean> {
  return invokeManagedBackend<boolean>('has_managed_runtime');
}

/** Re-run the owned backend spawn pipeline after a typed startup failure. */
export async function retryManagedBackend(): Promise<void> {
  await invokeManagedBackend<void>('retry_backend');
}

/**
 * Relaunch the whole app — not just the managed backend child. Used by the
 * Infrastructure > Agent "Restart CLIO" button once a sandbox setup run
 * reports `sandbox_fence_pending_restart`: an MCP tool fleet already spawned
 * before the just-activated fence isn't covered by it until the backend
 * restarts.
 *
 * A backend-only respawn isn't enough: the fresh child boots on a new port
 * with a new bearer token, and this webview's connection handshake only
 * runs once, at mount (`connection-provider.tsx`) — it would never learn
 * the new coordinates and every request after that "restart" would fail.
 * The native `restart_clio` command instead tears down through the same
 * owned-process guard as quitting and calls Tauri's whole-app restart, so
 * the webview reloads from scratch and redoes that handshake against
 * whatever the fresh backend boots with. Tauri-only; callers check
 * `inTauri()` first.
 */
export async function restartClio(): Promise<void> {
  await invokeManagedBackend<void>('restart_clio');
}

interface InstallFailure {
  code?: number;
  tail?: string;
}

/**
 * Run one native install command and settle on its terminal event.
 *
 * The native installers (`install_clio`, `update_clio`) run on a worker thread
 * and report only through events: `clio:install-done` after verification, or
 * `clio:install-failed` with the installer's last output lines. Listeners are
 * attached BEFORE the command is invoked so a fast failure is never missed, and
 * the installer process itself bounds the wait (it always ends in one of the
 * two events), so no clock is layered on top.
 */
async function runNativeInstall(
  command: string,
  args: Record<string, unknown> | undefined,
  failureMessage: (tail: string | undefined) => string,
  onProgress?: (line: string) => void,
): Promise<void> {
  const { listen } = await import('@tauri-apps/api/event');
  let removeDone: (() => void) | undefined;
  let removeFailed: (() => void) | undefined;
  let removeProgress: (() => void) | undefined;
  let resolveInstall!: () => void;
  let rejectInstall!: (error: Error) => void;
  const completed = new Promise<void>((resolve, reject) => {
    resolveInstall = resolve;
    rejectInstall = reject;
  });
  try {
    removeDone = await listen('clio:install-done', () => resolveInstall());
    removeFailed = await listen<InstallFailure>('clio:install-failed', (event) => {
      rejectInstall(new Error(failureMessage(event.payload.tail || undefined)));
    });
    if (onProgress) {
      removeProgress = await listen<{ line: string }>('clio:install-progress', (event) => {
        onProgress(event.payload.line);
      });
    }
    await invokeManagedBackend<void>(command, args);
    await completed;
  } finally {
    removeDone?.();
    removeFailed?.();
    removeProgress?.();
  }
}

/** Update the desktop-owned CLIO runtime and resolve only after verification succeeds. */
export async function updateManagedClio(
  targetVersion: string,
  options: {
    restartApp: boolean;
    /**
     * Forwards every `clio:install-progress` line the Rust installer streams
     * (see `supervisor_installer.rs::stream_lines`) — the real signal for
     * this path, since a pip-based agent install has no byte count to show a
     * percentage from. Optional so callers that only need the settled
     * outcome (existing behavior) are unaffected.
     */
    onProgress?: (line: string) => void;
  },
): Promise<void> {
  await runNativeInstall(
    'update_clio',
    { targetVersion, restartApp: options.restartApp },
    (tail) => tail || t`${agent} update failed.`,
    options.onProgress,
  );
}

export async function waitForManagedBackend(
  options: ManagedBackendOptions = {},
): Promise<ManagedBackendHandle> {
  const pollIntervalMs = options.pollIntervalMs ?? MANAGED_BACKEND_POLL_MS;
  const preparePollIntervalMs = options.pollIntervalMs ?? MANAGED_BACKEND_PREPARE_POLL_MS;
  const timeoutMs = options.timeoutMs ?? MANAGED_BACKEND_READY_TIMEOUT_MS;
  let deadline = Date.now() + timeoutMs;
  let installStarted = false;
  let stage: string | undefined;
  let reported: string | undefined;
  let runtimeProgress: RuntimeInstallProgress | undefined;
  let runtimeLine: string | undefined;

  for (;;) {
    const handle = await getManagedBackend();
    // Each poll returns a fresh status object; reporting only real changes keeps the
    // boot screen from re-rendering on every supervisor round trip.
    const statusKey = managedStatusKey(handle.status);
    if (statusKey !== reported) {
      reported = statusKey;
      options.onStatus?.(handle.status);
    }
    // A bundled runtime is prepared in place rather than by an installer, and reports
    // its download and unpack through the handle instead of install events.
    if (handle.progress && handle.progress !== runtimeLine) {
      runtimeLine = handle.progress;
      const next = readInstallLine(runtimeProgress, handle.progress);
      if (next && next !== runtimeProgress) {
        runtimeProgress = next;
        options.onInstallProgress?.(next);
      }
    }
    if (handle.status.kind === 'starting' && handle.status.detail !== stage) {
      stage = handle.status.detail;
      // Package preparation precedes the service boot. Do not spend the
      // service's readiness budget on installation, or retrying a healthy
      // first-run setup can only end in another misleading timeout.
      deadline =
        Date.now() +
        (stage === 'installing_runtime'
          ? (options.prepareTimeoutMs ?? MANAGED_BACKEND_PREPARE_TIMEOUT_MS)
          : timeoutMs);
    }
    if (handle.status.kind === 'ready') return handle;
    if (handle.status.kind === 'error') {
      throw new Error(
        startFailureText(handle.status.detail) || t`The managed ${agent} service could not start.`,
      );
    }
    if (handle.status.kind === 'auth_unavailable') {
      throw new Error(managedAuthUnavailableMessage(handle.url, handle.status.detail));
    }
    if (handle.status.kind === 'needs_install' && installStarted) {
      // The installer reported success and the supervisor restarted the
      // launcher, yet it still finds no backend to run. Waiting longer cannot
      // change that, and starting another install would loop; say so now
      // instead of holding the boot screen until a readiness deadline.
      throw new Error(managedInstalledButMissingMessage());
    }
    if (handle.status.kind === 'needs_install') {
      installStarted = true;
      // A first-use install settles on its own terminal event, not on this
      // readiness clock: a failed install surfaces the installer's own output
      // (a lite build with no bundled runtime used to report only "did not
      // become ready in time", #1412), and a slow but working install is not
      // cut off. The readiness window restarts once the install has settled.
      let progress: RuntimeInstallProgress | undefined;
      await runNativeInstall(
        'install_clio',
        undefined,
        (tail) =>
          tail
            ? t`The ${agent} service could not be installed: ${tail}`
            : t`The ${agent} service could not be installed.`,
        options.onInstallProgress
          ? (line) => {
              const next = readInstallLine(progress, line);
              if (next && next !== progress) {
                progress = next;
                options.onInstallProgress?.(next);
              }
            }
          : undefined,
      );
      deadline = Date.now() + timeoutMs;
      continue;
    }
    if (Date.now() >= deadline) {
      throw new Error(t`The managed ${agent} service did not become ready in time.`);
    }
    await new Promise<void>((resolve) => {
      window.setTimeout(
        resolve,
        stage === 'installing_runtime' ? preparePollIntervalMs : pollIntervalMs,
      );
    });
  }
}

function managedStatusKey(status: ManagedBackendStatus): string {
  return 'detail' in status ? `${status.kind}:${status.detail}` : status.kind;
}

/** Shown when a successful first-run install still leaves no backend to start. */
export function managedInstalledButMissingMessage(): string {
  return t`${agent} finished installing, but the app could not find the installed service to start it. Reopen the app to repair the installation.`;
}

/**
 * Said up front when the desktop attached to an agent it can't authenticate
 * to, instead of letting a later remote deploy fail at the SSH transport.
 */
export function managedAuthUnavailableMessage(url: string, reason: string): string {
  return t`${agent} is already running at ${url}, but this app can't sign in to it: ${reason}. Stop that ${agent} or restart it with this version, then reopen the app.`;
}
