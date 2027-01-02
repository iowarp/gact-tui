import { init, parse } from 'es-module-lexer';
import frameScript from './saved-page-frame.js?raw';

/**
 * A plugin's page in an exported conversation: the page itself, from the files it loaded when it
 * was exported, in a frame without an origin, a network or an address of its own.
 *
 * The export opens from `file://`, where a frame can load no file beside it, so the files are in
 * the export and come to the frame in one message. The frame is a `srcdoc` document: it inherits
 * the export's own content policy, which reaches no network, and allows scripts by a nonce, by
 * hash, and from `blob:`. Modules import each other through an import map, which every engine has.
 */

/** Where the page believes its files are. `.invalid` names nothing, and the policy blocks it. */
const ADDRESS = 'https://saved-view.invalid/';

export interface SavedPageFile {
  /** Relative to the folder of the page's plugin, as the page's address was. */
  path: string;
  type: string;
  bytes: Uint8Array;
}

/** The message that starts the frame, and what moves with it. */
export interface SavedPageStart {
  message: object;
  transfer: ArrayBuffer[];
}

const relative = (specifier: string) => /^\.{0,2}\//u.test(specifier);
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);

/** What the page's own import map says a name stands for, asked for from the module at `at`. */
type Named = (name: string, at: string) => string | undefined;

/** The names of the npm packages of the page's plugin. CLIO writes the map into the page; here it
 * gives way to the one of whole addresses. */
function namesOf(html: Document, page: string): Named {
  const script = html.querySelector('script[type="importmap"]');
  const stated = JSON.parse(script?.textContent || '{}') as {
    imports?: Record<string, string>;
    scopes?: Record<string, Record<string, string>>;
  };
  script?.remove();
  const scopes = Object.entries(stated.scopes ?? {})
    .map(([scope, names]) => [new URL(scope, page).href, names] as const)
    .sort(([one], [other]) => other.length - one.length);
  return (name, at) => {
    const within = scopes.filter(([scope]) => at.startsWith(scope)).map(([, names]) => names);
    for (const names of [...within, stated.imports ?? {}]) {
      const exact = names[name];
      if (exact) return new URL(exact, page).href;
      const folder = Object.keys(names)
        .filter((key) => key.endsWith('/') && name.startsWith(key))
        .sort((one, other) => other.length - one.length)[0];
      if (folder) return new URL(names[folder] + name.slice(folder.length), page).href;
    }
    return undefined;
  };
}

/** A module whose imports are whole addresses, for the import map to find. */
function placed(source: string, at: string, named: Named): string {
  let out = '';
  let done = 0;
  const put = (start: number, end: number, value: string) => {
    out += source.slice(done, start) + value;
    done = end;
  };
  const [imports] = parse(source);
  for (const { n: name, s: start, e: end, d: dynamic } of imports) {
    if (start < done) continue;
    if (dynamic === -2) {
      if (source.startsWith('.url', end)) put(start, end + 4, JSON.stringify(at));
    } else if (name !== undefined) {
      const whole = relative(name) ? new URL(name, at).href : named(name, at);
      if (whole === undefined) continue;
      put(start, end, dynamic > -1 ? JSON.stringify(whole) : whole);
    } else {
      // An address made while it runs.
      put(start, end, `new URL(${source.slice(start, end)},${JSON.stringify(at)}).href`);
    }
  }
  return out + source.slice(done);
}

function dataUrl({ type, bytes }: SavedPageFile): string {
  let raw = '';
  for (let at = 0; at < bytes.length; at += 8192)
    raw += String.fromCharCode(...bytes.subarray(at, at + 8192));
  return `data:${type};base64,${btoa(raw)}`;
}

/** What the frame needs of a page: its files, with the style sheets in the document itself. */
export async function savedPageStart(
  entry: string,
  files: readonly SavedPageFile[],
): Promise<SavedPageStart> {
  await init;
  const byAddress = new Map(files.map((file) => [new URL(file.path, ADDRESS).href, file]));
  const pageAddress = new URL(entry, ADDRESS).href;
  const page = byAddress.get(pageAddress);
  if (!page) throw new Error('The page was not saved.');
  const html = new DOMParser().parseFromString(text(page.bytes), 'text/html');
  for (const link of html.querySelectorAll<HTMLLinkElement>('link[href]')) {
    const address = new URL(link.getAttribute('href')!, pageAddress).href;
    const sheet = byAddress.get(address);
    if (link.rel !== 'stylesheet' || !sheet) {
      link.remove();
      continue;
    }
    const style = html.createElement('style');
    style.textContent = text(sheet.bytes).replaceAll(
      /url\(\s*(["']?)([^"')]+)\1\s*\)/gu,
      (whole, _quote, asked: string) => {
        const file = URL.canParse(asked, address) && byAddress.get(new URL(asked, address).href);
        return file ? `url("${dataUrl(file)}")` : whole;
      },
    );
    link.replaceWith(style);
  }
  const named = namesOf(html, pageAddress);
  const map: string[] = [];
  const sent = files
    .filter(({ type }) => type !== 'text/html' && type !== 'text/css')
    .map(({ path, type, bytes }) => {
      const address = new URL(path, ADDRESS).href;
      if (type !== 'text/javascript') return { path, type, bytes: bytes.slice() };
      const source = text(bytes);
      map.push(address);
      return { path, type, bytes: new TextEncoder().encode(moduleOr(source, address, named)) };
    });
  return {
    message: {
      savedPage: {
        address: ADDRESS,
        page: pageAddress,
        html: `<!doctype html>${html.documentElement.outerHTML}`,
        files: sent,
        map,
      },
    },
    transfer: sent.map(({ bytes }) => bytes.buffer as ArrayBuffer),
  };
}

/** A classic script, such as one a worker loads, is no module and stays as it is. */
function moduleOr(source: string, address: string, named: Named): string {
  try {
    return placed(source, address, named);
  } catch {
    return source;
  }
}

/** The frame's own document: its script, under the nonce of the export's policy. */
export function savedPageDocument(): string {
  const policy = document.querySelector('meta[http-equiv="Content-Security-Policy"]');
  const nonce = /'nonce-([^']+)'/u.exec(policy?.getAttribute('content') ?? '')?.[1] ?? '';
  return (
    '<!doctype html><html><head><meta charset="utf-8"></head><body>' +
    `<script nonce="${nonce}">${frameScript}</script></body></html>`
  );
}
