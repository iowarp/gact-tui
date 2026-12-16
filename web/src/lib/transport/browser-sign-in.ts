/**
 * Whether this browser is still signed in to the agent that served the page.
 *
 * `clio web` signs a browser in with a one-use ticket that leaves a cookie bound
 * to the running server; a server restart ends it, and every request then gets
 * 401 `authentication_required`. The transport reports that here, the app shows
 * one signed-out state over the page, and requests stop until the cookie works
 * again (a fresh `clio web` in this browser), which the state probes for.
 */

type Listener = () => void;

let signedOutEndpoint: string | undefined;
const listeners = new Set<Listener>();
let waiters: Array<() => void> = [];

function notify(): void {
  for (const listener of listeners) listener();
}

/** The served page's agent no longer admits this browser. */
export function reportBrowserSignedOut(endpoint: string): void {
  if (signedOutEndpoint === endpoint) return;
  signedOutEndpoint = endpoint;
  notify();
}

/** The agent admits this browser again; paused streams resume. */
export function reportBrowserSignedIn(): void {
  if (signedOutEndpoint === undefined) return;
  signedOutEndpoint = undefined;
  const resume = waiters;
  waiters = [];
  for (const wake of resume) wake();
  notify();
}

/** The endpoint that signed this browser out, or `undefined` while signed in. */
export function browserSignedOutEndpoint(): string | undefined {
  return signedOutEndpoint;
}

export function subscribeBrowserSignIn(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Resolves once this browser is signed in again; rejects with AbortError on abort. */
export function untilBrowserSignedIn(signal?: AbortSignal): Promise<void> {
  if (signedOutEndpoint === undefined) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      waiters = waiters.filter((wake) => wake !== done);
      // i18n-ignore: AbortError reason, developer output
      reject(new DOMException('The operation was aborted', 'AbortError'));
    };
    const done = () => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };
    if (signal?.aborted) {
      onAbort();
      return;
    }
    signal?.addEventListener('abort', onAbort, { once: true });
    waiters.push(done);
  });
}

/**
 * A 401 `authentication_required` on the page's own origin with no bearer token:
 * the page was served to this browser on its sign-in cookie, so the cookie ended.
 */
export function isBrowserSignInLoss(
  endpoint: string,
  token: string | undefined,
  status: number,
  code: string | undefined,
): boolean {
  if (status !== 401 || code !== 'authentication_required' || token) return false;
  const origin = globalThis.location?.origin;
  if (!origin) return false;
  try {
    return new URL(endpoint).origin === origin;
  } catch {
    return false;
  }
}
