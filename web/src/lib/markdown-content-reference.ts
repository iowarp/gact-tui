export const CONTENT_REFERENCE_PATH = '/__clio_content_reference__/';
import { SCOPED_DOCUMENT_LINK } from '@/components/clio/scoped-document-navigation';
import type { FileSearchLocation } from './search-matches';

export type MarkdownContentReference =
  | ({ kind: 'file'; path: string } & FileSearchLocation)
  | { kind: 'artifact'; uri: string }
  | { kind: 'resource'; id: string; workspaceId?: string }
  | { kind: 'memory'; name: string; fact?: string }
  /** A plugin's own address: its tab with this scheme among its `links` opens at `place`. */
  | { kind: 'plugin-place'; scheme: string; place: string }
  | {
      kind: 'session';
      workspaceId: string;
      sessionId: string;
      messageId?: string;
      partId?: string;
      find?: string;
    };

function validIdentity(value: string): boolean {
  return (
    Boolean(value) &&
    value !== '.' &&
    value !== '..' &&
    !/[\\/?#]/u.test(value) &&
    !Array.from(value).some(
      (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  );
}

/** Addresses with a meaning of their own in CLIO, in A2UI or in a browser: never a plugin's. */
const TAKEN = new Set(
  (
    'about artifact blob data file ftp http https javascript mailto memory plugin-asset resource ' +
    'session tel ui workspace-file ws wss'
  ).split(' '),
);

/** `bench://run-3` as the scheme and the place it names, when it can be a plugin's. */
export function pluginPlace(uri: string): { scheme: string; place: string } | undefined {
  const [, scheme, place] = /^([a-z][a-z0-9-]{1,31}):\/\/([^\s?#]{1,400})$/u.exec(uri) ?? [];
  return scheme && place && !TAKEN.has(scheme) ? { scheme, place } : undefined;
}

/** Recognize explicit CLIO references without guessing from filenames or URLs. */
export function isMarkdownContentReference(uri: string): boolean {
  return (
    /^(?:workspace-file|artifact|resource|session|memory):/iu.test(uri) || Boolean(pluginPlace(uri))
  );
}

/** Decode an explicit reference; filesystem reads retain the connected service's policy. */
export function parseMarkdownContentReference(uri: string): MarkdownContentReference | undefined {
  const separator = uri.indexOf(':');
  const scheme = uri.slice(0, separator).toLowerCase();
  const body = uri.slice(separator + 1);
  if (scheme === 'workspace-file') {
    if (!body || body.includes('#')) return undefined;
    const [target, query, extra] = body.split('?');
    if (extra !== undefined) return undefined;
    const params = new URLSearchParams(query);
    if ([...params.keys()].some((key) => !['line', 'find', 'locator'].includes(key)))
      return undefined;
    // An object inside the file (an HDF5 dataset such as /entry/data) opens the viewer there.
    const locator = params.get('locator') ?? undefined;
    const controlCharacter = (character: string) =>
      character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127;
    if (
      locator !== undefined &&
      (!locator.startsWith('/') || Array.from(locator).some(controlCharacter))
    )
      return undefined;
    const line = params.has('line') ? Number(params.get('line')) : undefined;
    if (line !== undefined && (!Number.isSafeInteger(line) || line < 1)) return undefined;
    let path: string;
    let workspaceId: string | undefined;
    try {
      if (target.startsWith('//')) {
        const slash = target.indexOf('/', 2);
        if (slash < 0) return undefined;
        workspaceId = decodeURIComponent(target.slice(2, slash));
        if (!validIdentity(workspaceId)) return undefined;
        path = decodeURIComponent(target.slice(slash + 1));
      } else path = decodeURIComponent(target);
    } catch {
      return undefined;
    }
    const hasControl = Array.from(path).some((character) => {
      const code = character.charCodeAt(0);
      return code < 32 || code === 127;
    });
    if (!path.trim() || hasControl) return undefined;
    if (path.split(/[\\/]/u).some((segment) => segment === '..')) return undefined;
    return {
      kind: 'file',
      path,
      ...(workspaceId ? { workspaceId } : {}),
      ...(line ? { line } : {}),
      ...(params.has('find') ? { find: params.get('find')! } : {}),
      ...(locator ? { locator } : {}),
    };
  }
  if (scheme === 'artifact' && body && body !== '//') return { kind: 'artifact', uri };
  if (scheme === 'resource') {
    const parts = body.replace(/^\/\//u, '').split('/');
    const id = parts.at(-1);
    if (!id || !/^res_[A-Za-z0-9]+$/u.test(id) || parts.length > 2) return undefined;
    const workspaceId = parts.length === 2 ? parts[0] : undefined;
    if (workspaceId === '') return undefined;
    return { kind: 'resource', id, ...(workspaceId ? { workspaceId } : {}) };
  }
  if (scheme === 'memory') {
    const [target, fragment, extra] = body.replace(/^\/\//u, '').split('#');
    if (extra !== undefined || !target) return undefined;
    try {
      const name = decodeURIComponent(target);
      const segments = name.split('/');
      const validRecord =
        (segments[0] === 'user' && segments.length === 3) ||
        (segments[0] === 'project' && segments.length === 4);
      if (!validRecord || segments.some((segment) => !validIdentity(segment))) return undefined;
      const fact = fragment ? decodeURIComponent(fragment) : undefined;
      if (fact !== undefined && !validIdentity(fact)) return undefined;
      return { kind: 'memory', name, ...(fact ? { fact } : {}) };
    } catch {
      return undefined;
    }
  }
  if (scheme === 'session') {
    const [target, fragment, extra] = body.split('#');
    if (extra !== undefined || !target.startsWith('//')) return undefined;
    const parts = target.slice(2).split('/');
    if (parts.length !== 2) return undefined;
    try {
      const [workspaceId, sessionId] = parts.map(decodeURIComponent);
      const invalid = (part: string) =>
        !part ||
        part === '.' ||
        part === '..' ||
        /[\\/?#]/u.test(part) ||
        Array.from(part).some(
          (character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
        );
      if (invalid(workspaceId) || invalid(sessionId)) return undefined;
      if (fragment !== undefined && !fragment.startsWith('message-')) return undefined;
      const [messageTarget, query, extraQuery] = fragment?.slice(8).split('?') ?? [];
      if (extraQuery !== undefined) return undefined;
      const params = new URLSearchParams(query);
      if ([...params.keys()].some((key) => !['part', 'find'].includes(key))) return undefined;
      const partId = params.get('part') ?? undefined;
      if (partId !== undefined && invalid(partId)) return undefined;
      const messageId = messageTarget === undefined ? undefined : decodeURIComponent(messageTarget);
      if (messageId !== undefined && invalid(messageId)) return undefined;
      return {
        kind: 'session',
        workspaceId,
        sessionId,
        ...(messageId ? { messageId } : {}),
        ...(partId ? { partId } : {}),
        ...(params.has('find') ? { find: params.get('find')! } : {}),
      };
    } catch {
      return undefined;
    }
  }
  const own = pluginPlace(uri);
  if (own) return { kind: 'plugin-place', ...own };
  return undefined;
}

interface MarkdownNode {
  type: string;
  url?: string;
  children?: MarkdownNode[];
}

/** Links that Streamdown's rehype-harden accepts without injecting a literal "[blocked]" suffix. */
function isAllowedMarkdownLink(url: string): boolean {
  return (
    url.startsWith(CONTENT_REFERENCE_PATH) ||
    url.startsWith(SCOPED_DOCUMENT_LINK) ||
    /^https?:\/\//iu.test(url) ||
    /^mailto:/iu.test(url) ||
    url.startsWith('#')
  );
}

/**
 * Preserve supported link schemes before generic Markdown URL sanitization. Any
 * link that rehype-harden would otherwise reject (path-relative links, rooted
 * filesystem paths, Windows drive paths, or unsupported schemes) keeps its words
 * as plain text rather than getting a literal "[blocked]" mark injected.
 */
export function remarkContentReferences() {
  return (tree: MarkdownNode) => {
    const routeReference = (node: MarkdownNode) => {
      if (node.type !== 'link' || !node.url) return;
      // Route conversation paths through the same ID and message checks as session: links.
      const route = /^\/workspaces\/([^/?#]+)\/sessions\/([^/?#]+(?:#message-[^/?#]+)?)$/u.exec(
        node.url,
      );
      if (route) {
        const uri = `session://${route[1]}/${route[2]}`;
        if (parseMarkdownContentReference(uri)) node.url = uri;
      }
      if (isMarkdownContentReference(node.url)) {
        try {
          node.url = `${CONTENT_REFERENCE_PATH}${encodeURIComponent(node.url)}`;
        } catch {
          // Malformed Unicode from untrusted prose must not crash the transcript.
          node.url = CONTENT_REFERENCE_PATH;
        }
      }
    };
    const visit = (node: MarkdownNode) => {
      routeReference(node);
      // Route child references first, so a citation is not unwrapped as an unsupported link.
      node.children?.forEach(routeReference);
      if (
        node.children?.some((child) => child.type === 'link' && !isAllowedMarkdownLink(child.url ?? ''))
      ) {
        node.children = node.children.flatMap((child) =>
          child.type === 'link' && !isAllowedMarkdownLink(child.url ?? '')
            ? (child.children ?? [])
            : [child],
        );
      }
      node.children?.forEach(visit);
    };
    visit(tree);
  };
}
