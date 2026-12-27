import { ClioRepository, type ClioTransport } from '@clio/core/v3';
import { toast } from 'sonner';
import { BrowserClioTransport } from './transport/browser-transport';
import { brand } from '@brand';
import { vocab } from './brand-vocabulary';
import { connectionScope } from './connection-scope';
import { sharedRead } from './shared-read';
import { inTauri } from './transport/tauri-runtime';
import { TauriClioTransport } from './transport/tauri-transport';
import { ph, t } from '@lingui/core/macro';

export interface ConnectionSettings {
  endpoint: string;
  token?: string;
  label?: string;
  location?: string;
  infrastructure?: InfrastructureConnection;
}

export interface SavedConnection {
  endpoint: string;
  label?: string;
  location?: string;
  infrastructure?: InfrastructureConnection;
}

/** Durable ownership reference for a CLIO service reached through local CLIO infrastructure. */
export interface InfrastructureConnection {
  targetId: string;
  serviceId: 'clio_agent';
  /**
   * The SSH route `targetId` was created from, saved so a desktop that
   * never created -- or no longer has -- that target's record (a fresh
   * install after an update, a second computer, a different local CLIO)
   * can rebuild it instead of failing outright. Absent for the built-in
   * local target and for connections saved before this field existed.
   */
  route?: SavedSshRoute;
}

/** Enough of an SSH host's route to recreate its infrastructure target. */
export interface SavedSshRoute {
  remotePort?: number;
  keepRunning?: boolean;
  label: string;
  installRoot: string;
  profile: string;
  host: string;
  user: string;
  port: number;
  jumpHosts: string[];
  identityFile: string;
  platform: 'auto' | 'linux' | 'windows';
}

/**
 * A saved connection's infrastructure target is missing on this computer's
 * local CLIO, and there was no saved route to rebuild it from (or rebuilding
 * it failed). Distinct from a plain `Error` so the UI can offer a concrete
 * recovery action instead of just showing the message.
 */
export class InfrastructureTargetGoneError extends Error {
  constructor(public readonly label: string) {
    super(t`${label} is not known on this computer. Remove it and deploy it again to reconnect.`);
    this.name = 'InfrastructureTargetGoneError';
  }
}

/**
 * Error with localized, user-safe text suitable for surfacing directly in
 * connection settings without exposing raw transport, OS, or secret details.
 */
export class ConnectionUserFacingError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'ConnectionUserFacingError';
  }
}

/** Localized persistence or rollback-cleanup failure when saving connection state. */
export class ConnectionPersistenceError extends ConnectionUserFacingError {
  readonly cleanupIncomplete: boolean;
  readonly cleanupAction?: 'clear' | 'restore';

  constructor(
    message: string,
    options?: ErrorOptions & { cleanupIncomplete?: boolean; cleanupAction?: 'clear' | 'restore' },
  ) {
    super(message, options);
    this.name = 'ConnectionPersistenceError';
    this.cleanupIncomplete = Boolean(options?.cleanupIncomplete);
    this.cleanupAction = options?.cleanupAction;
  }
}

export function isIncompleteSignInCleanupError(error: unknown): boolean {
  return error instanceof ConnectionPersistenceError && error.cleanupIncomplete;
}

/**
 * User-safe localized error text for a connection removal failure.
 * Preserves messages explicitly constructed as `ConnectionUserFacingError`
 * (including `ConnectionPersistenceError` and incomplete-rollback details),
 * while replacing raw transport, OS, or storage exceptions with `fallback`.
 */
export function safeConnectionRemovalError(error: unknown, fallback: string): string {
  if (error instanceof ConnectionUserFacingError && error.message.trim()) {
    return error.message;
  }
  return fallback;
}

function safeConnectionTargetName(
  connection: Pick<ConnectionSettings, 'endpoint' | 'label'>,
): string {
  const label = connection.label?.trim();
  if (label) return label;
  try {
    const parsed = new URL(connection.endpoint);
    if (parsed.host) return parsed.host;
  } catch {
    // Fall through to query/fragment-stripped endpoint.
  }
  return connection.endpoint.split(/[?#]/)[0]?.trim() || vocab.agent;
}

/**
 * Surface a safe localized warning when a superseded or cancelled connection
 * attempt could not clear or restore a saved sign-in, without exposing raw
 * details, reading secrets, or implying the newer selection failed.
 */
export function warnIncompleteSignInCleanup(
  connection: Pick<ConnectionSettings, 'endpoint' | 'label'>,
  modeOrError?: 'clear' | 'restore' | unknown,
): void {
  const mode =
    modeOrError === 'restore' || modeOrError === 'clear'
      ? modeOrError
      : modeOrError instanceof ConnectionPersistenceError && modeOrError.cleanupAction === 'restore'
        ? 'restore'
        : 'clear';
  const target = safeConnectionTargetName(connection);
  if (mode === 'restore') {
    toast.warning(t`Could not restore saved sign-in for ${ph({ target })}`, {
      description: t`An earlier connection attempt did not finish, and the previous saved sign-in could not be restored. You may need to sign in again.`,
    });
    return;
  }
  toast.warning(t`Could not clear saved sign-in for ${ph({ target })}`, {
    description: t`An earlier connection attempt did not finish, and its saved sign-in could not be cleared. Your current selection was not affected.`,
  });
}

/**
 * Where an agent serves its API and web UI when nothing else says so: the brand's
 * default port (`backend.portConfig.default`). The port itself is the agent's
 * configuration, so prefer `defaultEndpoint()`, which honours what Desktop resolved.
 */
export const DEFAULT_ENDPOINT = `http://127.0.0.1:${brand.agentPort}`;

export interface PageHost {
  desktop: boolean;
  /** A Vite dev server is serving this page. */
  dev: boolean;
  location?: Pick<Location, 'origin' | 'port' | 'protocol'>;
}

/**
 * The agent's address when the agent itself served this page: the page's own origin.
 * Undefined in the desktop app, under a Vite dev server, or for a non-http page.
 */
export function servedEndpointFor({ desktop, dev, location }: PageHost): string | undefined {
  if (desktop || dev || !location) return undefined;
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return undefined;
  return location.origin;
}

/** This page's origin when an agent served it (#739 B7). */
export function servedEndpoint(): string | undefined {
  return servedEndpointFor({
    desktop: inTauri(),
    dev: import.meta.env.DEV,
    location: typeof window === 'undefined' ? undefined : window.location,
  });
}

/**
 * The agent address the desktop host resolved from the agent's port configuration
 * (`gact.port` in the user config, `CLIO_PORT`, then the brand default) and reported in
 * its `__CLIO_DESKTOP__` marker. Undefined outside the desktop app.
 */
function desktopAgentEndpoint(): string | undefined {
  if (!inTauri()) return undefined;
  const marker = (window as { __CLIO_DESKTOP__?: { agentEndpoint?: unknown } }).__CLIO_DESKTOP__;
  const endpoint = marker?.agentEndpoint;
  return typeof endpoint === 'string' && endpoint.trim() ? endpoint.trim() : undefined;
}

/**
 * The address a dev server was explicitly pointed at via `VITE_CLIO_API_URL`, when set.
 */
export function configuredDevEndpoint(): string | undefined {
  const configured = (import.meta.env as { VITE_CLIO_API_URL?: unknown }).VITE_CLIO_API_URL;
  return typeof configured === 'string' && configured.trim() ? configured.trim() : undefined;
}

/**
 * The address a new connection starts from: the agent that served this page, else an
 * explicit dev backend URL, else the address the desktop host resolved from the agent's
 * port configuration, else the brand default.
 */
export function defaultEndpoint(): string {
  return servedEndpoint() ?? configuredDevEndpoint() ?? desktopAgentEndpoint() ?? DEFAULT_ENDPOINT;
}

/** Explicit remote routes take precedence over a direct loopback connection. */
export function connectionIsLocal(settings: ConnectionSettings, managed = false): boolean {
  if (settings.infrastructure) {
    return !settings.infrastructure.route && settings.infrastructure.targetId === 'local';
  }
  if (managed) return true;
  const location = settings.location?.trim().toLowerCase();
  if (location) return ['local', 'this computer', 'this device'].includes(location);
  try {
    const url = new URL(settings.endpoint);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

export function normalizeEndpoint(value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Connection addresses must use http or https');
  }
  if (url.username || url.password) {
    throw new Error('Put access tokens in Advanced settings, not in the connection address');
  }
  return url.toString().replace(/\/$/, '');
}

/**
 * Status reads (`/v1/capabilities`, `/v1/health`) are asked for by the connection
 * probes, the connection indicator and several capability readers at once; they
 * share one request per service and credential instead of stacking.
 */
class SharedStatusRepository extends ClioRepository {
  readonly #flightKey: string;

  public constructor(transport: ClioTransport, flightKey: string, clientMetadataScope: string) {
    super(transport, clientMetadataScope);
    this.#flightKey = flightKey;
  }

  public override capabilities(signal?: AbortSignal) {
    return sharedRead(
      // i18n-ignore: cache key
      `${this.#flightKey}\ncapabilities`,
      (shared) => super.capabilities(shared),
      signal,
    );
  }

  public override serviceHealth(signal?: AbortSignal) {
    return sharedRead(
      // i18n-ignore: cache key
      `${this.#flightKey}\nhealth`,
      (shared) => super.serviceHealth(shared),
      signal,
    );
  }
}

export function createRepository(settings: ConnectionSettings): ClioRepository {
  const transport = inTauri()
    ? new TauriClioTransport(settings)
    : new BrowserClioTransport(settings);
  const scope = connectionScope(settings);
  return new SharedStatusRepository(
    transport,
    `${inTauri() ? 'tauri' : 'browser'}\n${scope}`,
    scope,
  );
}
