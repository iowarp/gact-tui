/**
 * The access key a browser presents to the service that served the app.
 *
 * The service answers every caller only with its key. `clio web` opens the app at
 * `/#sign-in=<code>`; the code is exchanged for the key once, before anything else asks the
 * service. The key stays in this tab's `sessionStorage`, so a reload keeps it, and another tab
 * of the app is given it over a channel only this origin can use. It is never written to
 * `localStorage`, and the desktop app does not use this module (`secure-credentials.ts`).
 */
import { defaultEndpoint, normalizeEndpoint } from './connection';
import { readAccessKey, storeAccessKey } from './transport/access-key-store';

const CODE = /^#sign-in=([\w-]+)$/;
/** How long an already open tab has to hand its key over. */
const SHARED_KEY_WAIT_MS = 150;

/** Whether a launcher opened this page, which then connects to the service that served it. */
let openedByLauncher = false;
export function openedSignedIn(): boolean {
  return openedByLauncher;
}

/** The code in a link `clio web` printed, or undefined when `text` is a key. */
export function signInCode(text: string): string | undefined {
  const hash = text.indexOf('#');
  return hash < 0 ? undefined : CODE.exec(text.slice(hash))?.[1];
}

/** Exchange a one-use code for the key, or undefined when it was used or is too old. */
export async function redeemSignInCode(
  endpoint: string,
  code: string,
): Promise<string | undefined> {
  const answer = await fetch(`${normalizeEndpoint(endpoint)}/v1/sign-in`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  });
  if (!answer.ok) return undefined;
  const { bearer_token: key } = (await answer.json()) as { bearer_token?: unknown };
  return typeof key === 'string' && key ? key : undefined;
}

/** Have the key in place before the app's first request, where there is a way to. */
export async function signInBrowser(): Promise<void> {
  const endpoint = defaultEndpoint();
  const code = signInCode(window.location.hash);
  if (code) {
    // Out of the address and the history at once; the code is spent either way.
    window.history.replaceState(window.history.state, '', window.location.pathname);
    openedByLauncher = true;
    const key = await redeemSignInCode(endpoint, code).catch(() => undefined);
    if (key) storeAccessKey(endpoint, key);
  }
  await shareAccessKey(endpoint);
}

/** Ask the app's other tabs for the key when this one has none, and answer them later. */
async function shareAccessKey(endpoint: string): Promise<void> {
  if (typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel('clio.access-key');
  let given: (() => void) | undefined;
  channel.onmessage = (event: MessageEvent<{ ask?: string; endpoint?: string; key?: string }>) => {
    const { ask, endpoint: from, key } = event.data;
    if (ask) {
      const held = readAccessKey(ask);
      if (held) channel.postMessage({ endpoint: ask, key: held });
    } else if (from === endpoint && key && !readAccessKey(endpoint)) {
      storeAccessKey(endpoint, key);
      given?.();
    }
  };
  if (readAccessKey(endpoint)) return;
  await new Promise<void>((resolve) => {
    given = resolve;
    channel.postMessage({ ask: endpoint });
    window.setTimeout(resolve, SHARED_KEY_WAIT_MS);
  });
}
