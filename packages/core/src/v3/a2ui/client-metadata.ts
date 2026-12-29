import { isBareClioReferenceId } from './references.js';
/**
 * `a2uiClientCapabilities` / `a2uiClientDataModel` — the official transport
 * metadata objects (`docs/gact/a2ui-binding.md`, S3), attached once here so
 * every repository door (message submit, retry, slash command, `/a2ui/actions`)
 * sends the exact same shape regardless of transport (browser fetch or Tauri
 * IPC): the transport never sees or builds this metadata, it only carries
 * whatever the repository layer merges in — "identical by construction."
 */

/** `a2uiClientCapabilities`, verbatim per the A2UI protocol's capability generation. */
export interface A2uiClientCapabilitiesMetadata {
  'v0.9': { supportedCatalogIds: string[] };
}

/** `a2uiClientDataModel`, sent only to the server that created the surface(s). */
export interface A2uiClientDataModelMetadata {
  version: string;
  surfaces: Record<string, unknown>;
}

export interface A2uiClientMetadataSnapshot {
  a2uiClientCapabilities?: A2uiClientCapabilitiesMetadata;
  a2uiClientDataModel?: A2uiClientDataModelMetadata;
  /**
   * Server's live active `client` capabilities observed from
   * `GET /v1/sessions/{sid}/a2ui/capabilities`, when known.
   */
  serverA2uiClientCapabilities?: A2uiClientCapabilitiesMetadata;
}

/** Builds the exact `a2uiClientCapabilities` envelope from a resolved id list. */
export function buildA2uiClientCapabilities(
  supportedCatalogIds: readonly string[],
): A2uiClientCapabilitiesMetadata {
  return { 'v0.9': { supportedCatalogIds: [...supportedCatalogIds] } };
}

/** Order-sensitive canonical signature for comparing client capability advertisements. */
export function a2uiClientCapabilitiesSignature(
  capabilities: A2uiClientCapabilitiesMetadata,
): string {
  return JSON.stringify(capabilities['v0.9'].supportedCatalogIds);
}

function readExplicitClientCapabilities(
  base: Record<string, unknown> | undefined,
): A2uiClientCapabilitiesMetadata | undefined {
  const raw = base?.a2uiClientCapabilities;
  if (!raw || typeof raw !== 'object') return undefined;
  const v09 = (raw as Record<string, unknown>)['v0.9'];
  if (!v09 || typeof v09 !== 'object') return undefined;
  const ids = (v09 as Record<string, unknown>).supportedCatalogIds;
  if (!Array.isArray(ids) || !ids.every((id): id is string => typeof id === 'string')) {
    return undefined;
  }
  return buildA2uiClientCapabilities(ids);
}

/**
 * The capability-generation version stamped on `a2uiClientDataModel`
 * (vendored `client_data_model.json`'s `version` enum, `["v0.9", "v0.9.1"]`)
 * — distinct from the per-message envelope `version`, which is `"v0.9.1"`.
 */
export const A2UI_CLIENT_DATA_MODEL_VERSION = 'v0.9';

/** Builds `a2uiClientDataModel` from every `sendDataModel` surface's own model, or `undefined` if none. */
export function buildA2uiClientDataModel(
  surfaces: Record<string, unknown>,
): A2uiClientDataModelMetadata | undefined {
  if (Object.keys(surfaces).length === 0) return undefined;
  return { version: A2UI_CLIENT_DATA_MODEL_VERSION, surfaces };
}

export type A2uiClientMetadataProvider = (sessionId: string) => A2uiClientMetadataSnapshot;
export type A2uiClientMetadataResolver = (
  sessionId: string,
  signal?: AbortSignal,
) => Promise<A2uiClientMetadataSnapshot>;

function abortReason(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

function awaitWithAbortSignal<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  signal.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      },
    );
  });
}

const DEFAULT_CLIENT_METADATA_SCOPE = '';

interface SessionNegotiationState {
  epoch: number;
  acknowledgedSignature?: string;
  pendingNegotiation?: Promise<boolean>;
  pendingSignature?: string;
}

const providers = new Map<string, A2uiClientMetadataProvider[]>();
const resolvers = new Map<string, A2uiClientMetadataResolver>();
const negotiationStates = new Map<string, Map<string, SessionNegotiationState>>();
const putUnsupportedScopes = new Set<string>();

function noop(): void {}

function sessionState(
  scope: string,
  sessionId: string,
  create: true,
): SessionNegotiationState;
function sessionState(
  scope: string,
  sessionId: string,
  create?: false,
): SessionNegotiationState | undefined;
function sessionState(
  scope: string,
  sessionId: string,
  create = false,
): SessionNegotiationState | undefined {
  let scoped = negotiationStates.get(scope);
  if (!scoped) {
    if (!create) return undefined;
    scoped = new Map();
    negotiationStates.set(scope, scoped);
  }
  let entry = scoped.get(sessionId);
  if (!entry && create) {
    entry = { epoch: 0 };
    scoped.set(sessionId, entry);
  }
  return entry;
}

function confirmAtEpoch(
  scope: string,
  sessionId: string,
  signature: string,
  expectedEpoch: number,
): void {
  const entry = sessionState(scope, sessionId, true);
  if (entry.epoch !== expectedEpoch) return;
  entry.acknowledgedSignature = signature;
}

/**
 * Records that the server for `scope` has confirmed `capabilities` for
 * `sessionId` (via `GET`, `PUT`, or a 2xx request carrying inline metadata).
 */
export function confirmA2uiClientCapabilities(
  sessionId: string,
  capabilities: A2uiClientCapabilitiesMetadata,
  scope = DEFAULT_CLIENT_METADATA_SCOPE,
): void {
  const entry = sessionState(scope, sessionId, true);
  entry.acknowledgedSignature = a2uiClientCapabilitiesSignature(capabilities);
}

/** Whether `capabilities` is already the confirmed state for `(scope, sessionId)`. */
export function hasAcknowledgedA2uiClientCapabilities(
  sessionId: string,
  capabilities: A2uiClientCapabilitiesMetadata,
  scope = DEFAULT_CLIENT_METADATA_SCOPE,
): boolean {
  const entry = sessionState(scope, sessionId);
  return entry?.acknowledgedSignature === a2uiClientCapabilitiesSignature(capabilities);
}

export interface ResetA2uiClientCapabilitiesOptions {
  /** Also clear the cached `PUT`-unsupported flag for `scope` (e.g. after reconnect/restart). */
  clearPutUnsupported?: boolean;
}

/**
 * Clears confirmed and in-flight negotiation state so the next mount,
 * reconnect, or request re-checks/re-advertises capabilities. Bumps the
 * per-session epoch so any stale in-flight request cannot overwrite fresh state.
 */
export function resetA2uiClientCapabilities(
  sessionId?: string,
  scope?: string,
  options: ResetA2uiClientCapabilitiesOptions = {},
): void {
  if (scope === undefined) {
    for (const scoped of negotiationStates.values()) {
      for (const entry of scoped.values()) {
        entry.epoch += 1;
        entry.acknowledgedSignature = undefined;
        entry.pendingNegotiation = undefined;
        entry.pendingSignature = undefined;
      }
    }
    negotiationStates.clear();
    putUnsupportedScopes.clear();
    return;
  }
  if (sessionId === undefined) {
    const scoped = negotiationStates.get(scope);
    if (scoped) {
      for (const entry of scoped.values()) {
        entry.epoch += 1;
        entry.acknowledgedSignature = undefined;
        entry.pendingNegotiation = undefined;
        entry.pendingSignature = undefined;
      }
      negotiationStates.delete(scope);
    }
    putUnsupportedScopes.delete(scope);
    return;
  }
  if (options.clearPutUnsupported) {
    putUnsupportedScopes.delete(scope);
  }
  const entry = sessionState(scope, sessionId);
  if (!entry) return;
  entry.epoch += 1;
  entry.acknowledgedSignature = undefined;
  entry.pendingNegotiation = undefined;
  entry.pendingSignature = undefined;
}

/** Marks that `PUT /v1/sessions/{sid}/a2ui/capabilities` is unavailable (404/405) in `scope`. */
export function markA2uiCapabilitiesPutUnsupported(
  scope = DEFAULT_CLIENT_METADATA_SCOPE,
): void {
  putUnsupportedScopes.add(scope);
}

/** Whether `PUT /v1/sessions/{sid}/a2ui/capabilities` previously returned 404/405 in `scope`. */
export function isA2uiCapabilitiesPutUnsupported(
  scope = DEFAULT_CLIENT_METADATA_SCOPE,
): boolean {
  return putUnsupportedScopes.has(scope);
}

/**
 * Coordinates a proactive `PUT /v1/sessions/{sid}/a2ui/capabilities` call for
 * `(scope, sessionId)`. Deduplicates concurrent `PUT`s for the same signature,
 * lets concurrent outbound sends await settlement (honoring their own abort
 * signals), and confirms the signature only if `run()` returns `true` before
 * any reset/unmount bumped the session epoch.
 */
export function trackA2uiCapabilitiesNegotiation(
  sessionId: string,
  capabilities: A2uiClientCapabilitiesMetadata,
  run: () => Promise<boolean>,
  scope = DEFAULT_CLIENT_METADATA_SCOPE,
): Promise<boolean> {
  const sig = a2uiClientCapabilitiesSignature(capabilities);
  const entry = sessionState(scope, sessionId, true);
  if (entry.acknowledgedSignature === sig) {
    return Promise.resolve(true);
  }
  if (entry.pendingNegotiation && entry.pendingSignature === sig) {
    return entry.pendingNegotiation;
  }
  const startEpoch = entry.epoch;
  const task: Promise<boolean> = Promise.resolve()
    .then(run)
    .then((confirmed) => {
      if (confirmed && entry.epoch === startEpoch) {
        entry.acknowledgedSignature = sig;
      }
      return confirmed;
    })
    .finally(() => {
      if (entry.pendingNegotiation === task) {
        entry.pendingNegotiation = undefined;
        entry.pendingSignature = undefined;
      }
    });
  entry.pendingNegotiation = task;
  entry.pendingSignature = sig;
  return task;
}

async function awaitPendingNegotiation(
  scope: string,
  sessionId: string,
  signal?: AbortSignal,
): Promise<void> {
  while (true) {
    const pending = sessionState(scope, sessionId)?.pendingNegotiation;
    if (!pending) return;
    // Swallow PUT errors here so a failed PUT falls back cleanly to one-shot
    // inline advertisement on the outbound request, while still honoring `signal`.
    await awaitWithAbortSignal(
      pending.then(
        () => undefined,
        () => undefined,
      ),
      signal,
    );
    signal?.throwIfAborted();
    if (sessionState(scope, sessionId)?.pendingNegotiation === pending) return;
  }
}

/**
 * Registers a function the repository layer calls to source the current
 * client metadata for a session within a connection scope. Set by the
 * catalog-registry hook that owns live resolution
 * (`web/src/lib/a2ui/processor-store.ts`). Multiple providers may coexist in a
 * scope (newest-first lookup); returns a disposer that clears only this exact
 * registration. Passing `undefined` clears `scope` (or every scope when omitted).
 */
export function setA2uiClientMetadataProvider(
  next: A2uiClientMetadataProvider | undefined,
  scope?: string,
): () => void {
  if (next === undefined) {
    if (scope === undefined) {
      providers.clear();
    } else {
      providers.delete(scope);
    }
    return noop;
  }
  const key = scope ?? DEFAULT_CLIENT_METADATA_SCOPE;
  const list = providers.get(key) ?? [];
  providers.set(key, [...list, next]);
  return () => {
    const current = providers.get(key);
    if (!current) return;
    const remaining = current.filter((item) => item !== next);
    if (remaining.length === 0) {
      providers.delete(key);
    } else {
      providers.set(key, remaining);
    }
  };
}

/**
 * Registers an async fallback resolver used when a request is submitted before
 * the session's live catalog-registry queries have settled (or before a
 * session's route has mounted `useA2uiSessionRegistry`). Scoped by connection
 * so a repository pinned to another account never borrows the active
 * connection's resolver.
 */
export function setA2uiClientMetadataResolver(
  next: A2uiClientMetadataResolver | undefined,
  scope?: string,
): () => void {
  if (next === undefined) {
    if (scope === undefined) {
      resolvers.clear();
    } else {
      resolvers.delete(scope);
    }
    return noop;
  }
  const key = scope ?? DEFAULT_CLIENT_METADATA_SCOPE;
  resolvers.set(key, next);
  return () => {
    if (resolvers.get(key) === next) {
      resolvers.delete(key);
    }
  };
}

/** The current snapshot for a session within `scope`, or `{}` when nothing has registered for it. */
export function currentA2uiClientMetadata(
  sessionId: string,
  scope = DEFAULT_CLIENT_METADATA_SCOPE,
): A2uiClientMetadataSnapshot {
  const scopedProviders = providers.get(scope);
  if (!scopedProviders || scopedProviders.length === 0) return {};
  let fallback: A2uiClientMetadataSnapshot = {};
  for (let i = scopedProviders.length - 1; i >= 0; i -= 1) {
    const snapshot = scopedProviders[i]!(sessionId);
    if (
      snapshot.a2uiClientCapabilities !== undefined ||
      snapshot.a2uiClientDataModel !== undefined
    ) {
      if (snapshot.a2uiClientCapabilities !== undefined) return snapshot;
      fallback = snapshot;
    }
  }
  return fallback;
}

export interface MergeA2uiClientMetadataOptions {
  /** Include `a2uiClientDataModel` when the provider has one for this session. */
  includeDataModel?: boolean;
  /** Connection scope owning the requesting repository; never reads another scope. */
  scope?: string;
}

export interface ResolveA2uiClientMetadataOptions extends MergeA2uiClientMetadataOptions {
  /** Cancels async metadata negotiation before the outbound request is sent. */
  signal?: AbortSignal;
}

export interface PreparedA2uiClientMetadata {
  metadata: Record<string, unknown> | undefined;
  /** Call ONLY after the outbound request succeeds (2xx) to confirm any advertised capabilities. */
  confirm: () => void;
}

function combineMetadata(
  base: Record<string, unknown> | undefined,
  capsToSend: A2uiClientCapabilitiesMetadata | undefined,
  dataModel: A2uiClientDataModelMetadata | undefined,
  includeDataModel: boolean | undefined,
): Record<string, unknown> | undefined {
  const additions: Record<string, unknown> = {};
  if (capsToSend) {
    additions.a2uiClientCapabilities = capsToSend;
  }
  if (includeDataModel && dataModel) {
    additions.a2uiClientDataModel = dataModel;
  }
  if (Object.keys(additions).length === 0) return base;
  const merged: Record<string, unknown> = { ...additions, ...base };
  if (
    merged.a2uiClientCapabilities === undefined &&
    additions.a2uiClientCapabilities !== undefined
  ) {
    merged.a2uiClientCapabilities = additions.a2uiClientCapabilities;
  }
  if (
    merged.a2uiClientDataModel === undefined &&
    additions.a2uiClientDataModel !== undefined
  ) {
    merged.a2uiClientDataModel = additions.a2uiClientDataModel;
  }
  return merged;
}

/**
 * Merges `a2uiClientCapabilities` (only when unacknowledged or changed) and
 * `a2uiClientDataModel` (independently, whenever requested and present) into
 * an existing metadata object without mutating it. Caller-supplied keys win.
 */
export function mergeA2uiClientMetadata(
  sessionId: string,
  base: Record<string, unknown> | undefined,
  options: MergeA2uiClientMetadataOptions = {},
): Record<string, unknown> | undefined {
  const scope = options.scope ?? DEFAULT_CLIENT_METADATA_SCOPE;
  const snapshot = currentA2uiClientMetadata(sessionId, scope);
  const explicit = readExplicitClientCapabilities(base);
  let capsToSend: A2uiClientCapabilitiesMetadata | undefined;
  if (!explicit && snapshot.a2uiClientCapabilities) {
    const currentSig = a2uiClientCapabilitiesSignature(snapshot.a2uiClientCapabilities);
    const entry = sessionState(scope, sessionId);
    if (entry?.acknowledgedSignature !== currentSig) {
      const serverSig = snapshot.serverA2uiClientCapabilities
        ? a2uiClientCapabilitiesSignature(snapshot.serverA2uiClientCapabilities)
        : undefined;
      if (serverSig === currentSig) {
        confirmA2uiClientCapabilities(sessionId, snapshot.a2uiClientCapabilities, scope);
      } else {
        capsToSend = snapshot.a2uiClientCapabilities;
      }
    }
  }
  return combineMetadata(base, capsToSend, snapshot.a2uiClientDataModel, options.includeDataModel);
}

/**
 * Single shared Web/Desktop outbound metadata path used by every repository
 * door (`submitMessage`, `dispatchCommand`, `retryTurn`, `a2uiAction`,
 * `pluginTabAction`):
 * - Omits `a2uiClientCapabilities` when the exact resolved catalog list is
 *   already confirmed by the server (no per-message network lookups, no
 *   repeated unchanged capabilities).
 * - Awaits any in-flight proactive `PUT` negotiation (respecting `signal`) and
 *   falls back to one-shot inline `a2uiClientCapabilities` when unconfirmed
 *   (e.g. brand-new draft before route mount, failed `PUT`, or older server).
 * - Always attaches `a2uiClientDataModel` independently when requested and
 *   live `sendDataModel` surfaces carry data.
 * - Returns `confirm()`, which the caller invokes ONLY after a 2xx response.
 */
export async function prepareA2uiClientMetadata(
  sessionId: string,
  base: Record<string, unknown> | undefined,
  options: ResolveA2uiClientMetadataOptions = {},
): Promise<PreparedA2uiClientMetadata> {
  const scope = options.scope ?? DEFAULT_CLIENT_METADATA_SCOPE;
  options.signal?.throwIfAborted();

  const explicitCaps = readExplicitClientCapabilities(base);
  if (explicitCaps) {
    const startEpoch = sessionState(scope, sessionId, true).epoch;
    const snapshot = currentA2uiClientMetadata(sessionId, scope);
    const sig = a2uiClientCapabilitiesSignature(explicitCaps);
    return {
      metadata: combineMetadata(base, undefined, snapshot.a2uiClientDataModel, options.includeDataModel),
      confirm: () => confirmAtEpoch(scope, sessionId, sig, startEpoch),
    };
  }

  await awaitPendingNegotiation(scope, sessionId, options.signal);
  options.signal?.throwIfAborted();

  const startEpoch = sessionState(scope, sessionId, true).epoch;
  const snapshot = currentA2uiClientMetadata(sessionId, scope);
  const acknowledged = sessionState(scope, sessionId)?.acknowledgedSignature;

  let capsToSend: A2uiClientCapabilitiesMetadata | undefined;
  let dataModel = snapshot.a2uiClientDataModel;

  if (snapshot.a2uiClientCapabilities) {
    const currentSig = a2uiClientCapabilitiesSignature(snapshot.a2uiClientCapabilities);
    if (acknowledged !== currentSig) {
      const serverSig = snapshot.serverA2uiClientCapabilities
        ? a2uiClientCapabilitiesSignature(snapshot.serverA2uiClientCapabilities)
        : undefined;
      if (serverSig === currentSig) {
        confirmAtEpoch(scope, sessionId, currentSig, startEpoch);
      } else {
        capsToSend = snapshot.a2uiClientCapabilities;
      }
    }
  } else if (acknowledged === undefined) {
    const scopedResolver = resolvers.get(scope);
    if (scopedResolver) {
      const resolved = await awaitWithAbortSignal(
        scopedResolver(sessionId, options.signal),
        options.signal,
      );
      options.signal?.throwIfAborted();
      if (resolved.a2uiClientDataModel && !dataModel) {
        dataModel = resolved.a2uiClientDataModel;
      }
      if (resolved.a2uiClientCapabilities) {
        const resolvedSig = a2uiClientCapabilitiesSignature(resolved.a2uiClientCapabilities);
        const serverSig = resolved.serverA2uiClientCapabilities
          ? a2uiClientCapabilitiesSignature(resolved.serverA2uiClientCapabilities)
          : undefined;
        if (sessionState(scope, sessionId)?.acknowledgedSignature === resolvedSig) {
          // Confirmed concurrently while resolving.
        } else if (serverSig === resolvedSig) {
          confirmAtEpoch(scope, sessionId, resolvedSig, startEpoch);
        } else {
          capsToSend = resolved.a2uiClientCapabilities;
        }
      }
    }
  }

  const metadata = combineMetadata(base, capsToSend, dataModel, options.includeDataModel);
  const sentSig = capsToSend ? a2uiClientCapabilitiesSignature(capsToSend) : undefined;
  return {
    metadata,
    confirm: sentSig ? () => confirmAtEpoch(scope, sessionId, sentSig, startEpoch) : noop,
  };
}

/**
 * Convenience wrapper around `prepareA2uiClientMetadata` returning only the
 * metadata object. Repository doors should prefer `prepareA2uiClientMetadata`
 * so capabilities are confirmed only after a successful 2xx response.
 */
export async function resolveA2uiClientMetadata(
  sessionId: string,
  base: Record<string, unknown> | undefined,
  options: ResolveA2uiClientMetadataOptions = {},
): Promise<Record<string, unknown> | undefined> {
  const prepared = await prepareA2uiClientMetadata(sessionId, base, options);
  return prepared.metadata;
}

/** URL schemes the renderer allows for a resolved (post-binding) A2UI URL value. */
export const A2UI_ALLOWED_URL_SCHEMES = [
  'https:',
  'artifact:',
  'resource:',
  'plugin-asset:',
] as const;

export type A2uiUrlCheck = { ok: true } | { ok: false; reason: string };

const A2UI_LOOPBACK_LINK_HOSTS = new Set(['127.0.0.1', '[::1]', 'localhost']);

/**
 * A link `openUrl` may open although it is plain `http:`: a loopback literal
 * with a port and no credentials, the same rule the server's validator applies
 * (`is_loopback_link`, clio-agent `a2ui_catalogs/validation.py`). Such a page
 * runs on CLIO's own computer, so it opens in the shared in-app Browser, which
 * loads pages from there, never in the person's browser.
 */
export function isA2uiLoopbackLink(value: string): boolean {
  if (/[\s\\]/u.test(value)) return false;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return (
    parsed.protocol === 'http:' &&
    parsed.port !== '' &&
    parsed.username === '' &&
    parsed.password === '' &&
    A2UI_LOOPBACK_LINK_HOSTS.has(parsed.hostname.toLowerCase())
  );
}

/**
 * Enforces the same URL scheme allowlist the server checks on literals
 * (owner decision 11, `docs/design/a2ui-compat-campaign-2026-09.md`) on a
 * RESOLVED value at render time — the one place a data-bound or
 * `functionCall`-resolved URL is visible at all.
 */
export function checkA2uiUrlScheme(value: string): A2uiUrlCheck {
  // A bare `artifact_…` / `res_…` id is a CLIO reference, admitted by the
  // server's validator too; it is resolved through the service, never loaded.
  if (isBareClioReferenceId(value)) return { ok: true };
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { ok: false, reason: `"${value}" is not a valid URL.` };
  }
  if (!(A2UI_ALLOWED_URL_SCHEMES as readonly string[]).includes(parsed.protocol)) {
    return {
      ok: false,
      reason: `"${parsed.protocol}" is not an allowed URL scheme (allowed: ${A2UI_ALLOWED_URL_SCHEMES.join(', ')}).`,
    };
  }
  return { ok: true };
}
