import {
  childToolInvocations,
  isA2uiLoopbackLink,
  type BrowserPage,
  type BrowserPagePresentation,
  type Message,
  type ToolInvocation,
} from '@clio/core/v3';

export interface ReplyBrowserTab {
  /** Stable chip key within the reply. */
  id: string;
  /** Recorded page ID from the tool call (`p1`, `p2`, ...). */
  pageId: string;
  /** Currently open live page ID when still active in this session. */
  livePageId?: string;
  /** Display title for the chip. */
  label: string;
  /** Effective URL to open (retaining local query credentials stripped by `replaceState`). */
  url: string;
  /** Workspace file path when opened via `browser_open(path=...)`. */
  filePath?: string;
  /** Whether the tab was opened as an app or website. */
  presentation: BrowserPagePresentation;
  /** Hostname for web URLs, empty for `file:`. */
  host: string;
  /** Live page favicon data URL when available. */
  favicon?: string;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

function urlPlace(raw: string): string {
  try {
    const parsed = new URL(raw);
    const scheme = parsed.protocol.toLowerCase();
    if (scheme === 'http:' || scheme === 'https:') {
      return `${scheme}//${parsed.host.toLowerCase()}`;
    }
    if (scheme === 'file:') {
      return `file://${parsed.hostname.toLowerCase()}${parsed.pathname}`;
    }
  } catch {
    // Ignore invalid URLs.
  }
  return '';
}

function normalizePath(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname || '/';
}

function normalizeDedupKey(raw: string): string {
  try {
    const parsed = new URL(raw);
    return `${parsed.protocol.toLowerCase()}//${parsed.host.toLowerCase()}${normalizePath(parsed.pathname)}${parsed.search}`;
  } catch {
    return raw.trim();
  }
}

/**
 * Compute the effective URL that re-opens a browser tab in one click, preserving
 * local app query tokens even when the page stripped them via `history.replaceState`
 * or when a sandbox loopback port mapped to a host loopback port.
 */
export function resolveEffectiveBrowserTabUrl(
  currentUrl: string,
  launchUrl: string,
  requestedUrl: string,
): string {
  if (launchUrl && (!currentUrl || urlPlace(launchUrl) === urlPlace(currentUrl))) {
    return launchUrl;
  }
  if (
    currentUrl &&
    requestedUrl &&
    isA2uiLoopbackLink(currentUrl) &&
    isA2uiLoopbackLink(requestedUrl)
  ) {
    try {
      const cur = new URL(currentUrl);
      const req = new URL(requestedUrl);
      if (!cur.search && req.search && normalizePath(cur.pathname) === normalizePath(req.pathname)) {
        cur.search = req.search;
        if (!cur.hash && req.hash) cur.hash = req.hash;
        return cur.toString();
      }
    } catch {
      // Fall back to currentUrl.
    }
  }
  return currentUrl || launchUrl || requestedUrl;
}

function fallbackLabelForUrl(rawUrl: string, filePath?: string): string {
  if (filePath) {
    const parts = filePath.split(/[\\/]/u).filter(Boolean);
    if (parts.length) return parts[parts.length - 1] ?? filePath;
  }
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'file:') {
      const segments = decodeURIComponent(parsed.pathname).split('/').filter(Boolean);
      return segments[segments.length - 1] || 'Local page';
    }
    const cleanPath = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
    return `${parsed.host}${cleanPath}`;
  } catch {
    return rawUrl;
  }
}

function isIgnorableUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return !lower || lower === 'about:blank' || lower.startsWith('chrome-error:');
}

/**
 * Collect browser tabs opened (and not closed) during `message`, including nested
 * `browser_open` / `browser_navigate` / `browser_close` calls inside `run_python`.
 */
export function collectMessageBrowserTabs(
  message: Message,
  tools: Readonly<Record<string, ToolInvocation>>,
  livePages?: readonly BrowserPage[],
): ReplyBrowserTab[] {
  if (message.role !== 'assistant') return [];

  const visitedToolIds = new Set<string>();
  const orderedCalls: ToolInvocation[] = [];
  const visit = (tool: ToolInvocation | undefined) => {
    if (!tool || visitedToolIds.has(tool.id)) return;
    visitedToolIds.add(tool.id);
    orderedCalls.push(tool);
    for (const child of childToolInvocations(tools, tool.id)) {
      visit(child);
    }
  };

  for (const block of message.blocks) {
    if (block.type === 'tool') {
      visit(tools[block.tool_id]);
    }
  }

  const byPageKey = new Map<string, ReplyBrowserTab>();
  for (const call of orderedCalls) {
    if (call.state !== 'succeeded') continue;
    const name = call.name;
    if (name !== 'browser_open' && name !== 'browser_navigate' && name !== 'browser_close') {
      continue;
    }
    const inp = asRecord(call.input) ?? {};
    const out = asRecord(call.output);
    const pageObj = asRecord(out?.page);
    const presSummary = call.presentation?.summary ?? '';
    const linkBlock = call.presentation?.blocks.find(
      (block) => block.id === 'page' && block.type === 'link',
    );
    const summaryPageId =
      /^(?:Opened|Closed)\s+(\S+?)(?:\s+as an app)?$/u.exec(presSummary)?.[1] ?? '';
    const pageId = String(pageObj?.id ?? inp.page ?? summaryPageId).trim();

    if (name === 'browser_close') {
      if (pageId) byPageKey.delete(pageId);
      continue;
    }

    if (name === 'browser_navigate' && String(inp.action ?? '') !== 'goto') {
      continue;
    }

    const currentUrl = String(pageObj?.url ?? linkBlock?.uri ?? '').trim();
    const launchUrl = String(pageObj?.launch_url ?? '').trim();
    const requestedUrl = String(inp.url ?? '').trim();
    const filePath = typeof inp.path === 'string' && inp.path.trim() ? inp.path.trim() : undefined;
    const effectiveUrl = resolveEffectiveBrowserTabUrl(currentUrl, launchUrl, requestedUrl);
    if (isIgnorableUrl(effectiveUrl)) continue;

    const existing = pageId ? byPageKey.get(pageId) : undefined;
    const isPresentedAsApp =
      presSummary.endsWith('as an app') ||
      Boolean(
        call.presentation?.blocks.some(
          (block) => block.id === 'presentation' && block.text?.includes('as an app'),
        ),
      );
    const presentation: BrowserPagePresentation =
      out?.presentation === 'app' ||
      inp.presentation === 'app' ||
      isPresentedAsApp ||
      effectiveUrl.toLowerCase().startsWith('file:')
        ? 'app'
        : (existing?.presentation ?? 'browser');
    const explicitLabel = typeof inp.label === 'string' ? inp.label.trim() : '';
    const pageTitle = String(pageObj?.title ?? linkBlock?.label ?? '').trim();
    const label =
      explicitLabel ||
      pageTitle ||
      existing?.label ||
      fallbackLabelForUrl(effectiveUrl, filePath ?? existing?.filePath);
    const host =
      typeof pageObj?.host === 'string' && pageObj.host.trim()
        ? pageObj.host.trim()
        : (() => {
            try {
              return new URL(effectiveUrl).hostname.toLowerCase();
            } catch {
              return '';
            }
          })();

    const key = pageId || normalizeDedupKey(effectiveUrl);
    byPageKey.set(key, {
      id: key,
      pageId,
      label,
      url: effectiveUrl,
      filePath: filePath ?? existing?.filePath,
      presentation,
      host,
    });
  }

  if (byPageKey.size === 0) return [];

  // Deduplicate tabs within the same reply that resolve to the same target URL, keeping the latest.
  const dedupedByUrl = new Map<string, ReplyBrowserTab>();
  for (const tab of byPageKey.values()) {
    const urlKey = tab.filePath ? `path:${tab.filePath}` : normalizeDedupKey(tab.url);
    if (dedupedByUrl.has(urlKey)) dedupedByUrl.delete(urlKey);
    dedupedByUrl.set(urlKey, tab);
  }

  const openLivePages = (livePages ?? []).filter((page) => !page.closed);
  return [...dedupedByUrl.values()].map((tab) => {
    const tabNorm = normalizeDedupKey(tab.url);
    const tabPlace = urlPlace(tab.url);
    let tabPath = '/';
    try {
      tabPath = normalizePath(new URL(tab.url).pathname);
    } catch {
      tabPath = '/';
    }
    const live =
      openLivePages.find(
        (candidate) =>
          tab.pageId &&
          candidate.id === tab.pageId &&
          (!tabPlace || urlPlace(candidate.url) === tabPlace),
      ) ??
      openLivePages.find(
        (candidate) =>
          normalizeDedupKey(candidate.launch_url || candidate.url) === tabNorm ||
          normalizeDedupKey(candidate.url) === tabNorm,
      ) ??
      openLivePages.find((candidate) => {
        if (!tabPlace || urlPlace(candidate.url) !== tabPlace) return false;
        try {
          return normalizePath(new URL(candidate.url).pathname) === tabPath;
        } catch {
          return false;
        }
      });
    if (!live) return tab;
    const liveEffectiveUrl = resolveEffectiveBrowserTabUrl(live.url, live.launch_url, tab.url);
    return {
      ...tab,
      livePageId: live.id,
      url: liveEffectiveUrl || tab.url,
      label: live.label || live.title || tab.label,
      presentation: live.presentation || tab.presentation,
      favicon: live.favicon || undefined,
    };
  });
}
