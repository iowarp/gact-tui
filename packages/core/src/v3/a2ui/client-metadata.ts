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
}

/** Builds the exact `a2uiClientCapabilities` envelope from a resolved id list. */
export function buildA2uiClientCapabilities(
  supportedCatalogIds: readonly string[],
): A2uiClientCapabilitiesMetadata {
  return { 'v0.9': { supportedCatalogIds: [...supportedCatalogIds] } };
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

const providers = new Map<string, A2uiClientMetadataProvider>();
const resolvers = new Map<string, A2uiClientMetadataResolver>();

/**
 * Registers the function the repository layer calls to source the current
 * client metadata for a session within a connection scope. Set by the
 * catalog-registry hook that owns live resolution
 * (`web/src/lib/a2ui/processor-store.ts`). Returns a disposer that clears
 * only this exact registration; passing `undefined` clears `scope` (or every
 * scope when omitted).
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
    return () => {};
  }
  const key = scope ?? DEFAULT_CLIENT_METADATA_SCOPE;
  providers.set(key, next);
  return () => {
    if (providers.get(key) === next) {
      providers.delete(key);
    }
  };
}

/**
 * Registers an async fallback resolver used when a message is submitted before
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
    return () => {};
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
  const scopedProvider = providers.get(scope);
  return scopedProvider ? scopedProvider(sessionId) : {};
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

/**
 * Merges the live `a2uiClientCapabilities` (always) and `a2uiClientDataModel`
 * (only when requested and present) into an existing metadata object, without
 * mutating it. Caller-supplied keys always win — this never overwrites
 * metadata the caller explicitly set.
 */
export function mergeA2uiClientMetadata(
  sessionId: string,
  base: Record<string, unknown> | undefined,
  options: MergeA2uiClientMetadataOptions = {},
): Record<string, unknown> | undefined {
  const snapshot = currentA2uiClientMetadata(sessionId, options.scope);
  const additions: Record<string, unknown> = {};
  if (snapshot.a2uiClientCapabilities) {
    additions.a2uiClientCapabilities = snapshot.a2uiClientCapabilities;
  }
  if (options.includeDataModel && snapshot.a2uiClientDataModel) {
    additions.a2uiClientDataModel = snapshot.a2uiClientDataModel;
  }
  if (Object.keys(additions).length === 0) return base;
  const merged: Record<string, unknown> = { ...additions, ...base };
  if (
    merged.a2uiClientCapabilities === undefined &&
    additions.a2uiClientCapabilities !== undefined
  ) {
    merged.a2uiClientCapabilities = additions.a2uiClientCapabilities;
  }
  return merged;
}

/**
 * Async counterpart to `mergeA2uiClientMetadata`: when neither the caller nor
 * the synchronous session-registry provider has resolved
 * `a2uiClientCapabilities` yet, awaits the registered async resolver for the
 * requesting scope so the first turn in any web session advertises
 * capabilities before reaching the agent.
 */
export async function resolveA2uiClientMetadata(
  sessionId: string,
  base: Record<string, unknown> | undefined,
  options: ResolveA2uiClientMetadataOptions = {},
): Promise<Record<string, unknown> | undefined> {
  options.signal?.throwIfAborted();
  const merged = mergeA2uiClientMetadata(sessionId, base, options);
  if (merged && merged.a2uiClientCapabilities !== undefined) return merged;
  const scopedResolver = resolvers.get(options.scope ?? DEFAULT_CLIENT_METADATA_SCOPE);
  if (!scopedResolver) return merged;
  const resolved = await awaitWithAbortSignal(
    scopedResolver(sessionId, options.signal),
    options.signal,
  );
  options.signal?.throwIfAborted();
  const additions: Record<string, unknown> = {};
  if (resolved.a2uiClientCapabilities) {
    additions.a2uiClientCapabilities = resolved.a2uiClientCapabilities;
  }
  if (options.includeDataModel && resolved.a2uiClientDataModel) {
    additions.a2uiClientDataModel = resolved.a2uiClientDataModel;
  }
  if (Object.keys(additions).length === 0) return merged;
  const next: Record<string, unknown> = { ...additions, ...merged };
  if (
    next.a2uiClientCapabilities === undefined &&
    additions.a2uiClientCapabilities !== undefined
  ) {
    next.a2uiClientCapabilities = additions.a2uiClientCapabilities;
  }
  return next;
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
