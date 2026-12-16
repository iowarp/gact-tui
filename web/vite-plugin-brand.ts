import { existsSync, readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import type { HtmlTagDescriptor, Plugin } from 'vite';

interface RawBrand {
  name: string;
  wordmark?: string;
  tagline?: string;
  homeUrl?: string;
  markGlyph?: string;
  logoSvg?: string;
  logoImage?: string;
  iconSvg?: string;
  faviconSvg?: string;
  webIcons?: string;
  wordmarkImage?: string;
  /** A mark the UI draws itself (in theme colours, animated when working) instead of an image. */
  drawnMark?: 'clio';
  accent?: string;
  /** Native product label, e.g. window/app/installer identity. Defaults to `${name} Desktop`. */
  productName?: string;
  /** What the running agent is called in first-person UI copy. Defaults to `name`. */
  agentName?: string;
  /** Grammar of `agentName`; see {@link AgentNameType}. Defaults to "proper". */
  agentNameType?: AgentNameType;
  /** The noun for a project/session container, e.g. "workspace". Defaults to "workspace". */
  workspaceNoun?: string;
  /** Release index for the installed desktop product. */
  desktopReleaseUrl?: string;
  /** Release index for the connected agent service. */
  agentReleaseUrl?: string;
  /** Legacy shared release index; used as the default for both products. */
  releaseUrl?: string;
  themeTokens?: Record<string, string>;
  /** Where the agent's port is configured; see desktop/scripts/gen-brand-backend.mjs. */
  backend?: {
    portConfig?: { default?: number };
    attachPort?: number;
  };
  landing?: {
    eyebrow?: string;
    headline?: string;
    description?: string;
  };
  workspace?: {
    greeting?: string;
    /** The welcome composer's invitation; `{agent}` names the chosen agent. */
    placeholder?: string;
  };
  /**
   * Product copy in other interface languages, keyed by locale (`es`, `ja`).
   * Each entry may set any of the copy fields; the rest stay as above.
   */
  locales?: Record<string, BrandCopy>;
}

/** The brand fields that are words a person reads, which may differ by language. */
export interface BrandCopy {
  /** Only for a generic-noun wordmark; a product name stays as it is. */
  wordmark?: string;
  tagline?: string;
  agentName?: string;
  /** See {@link AgentNameType}. */
  agentNameType?: AgentNameType;
  workspaceNoun?: string;
  landing?: { eyebrow?: string; headline?: string; description?: string };
  workspace?: { greeting?: string; placeholder?: string };
}

/**
 * How a language uses the agent's name in a sentence: `proper` for a product
 * name read bare (CLIO), `common` for a generic noun that takes an article
 * (Spanish "el agente"). Catalogs read it as the `{agentNameType}` variable.
 */
export type AgentNameType = 'proper' | 'common';

export interface ResolvedBrand {
  name: string;
  wordmark: string;
  tagline: string;
  homeUrl: string | null;
  markGlyph: string;
  accent: string | null;
  productName: string;
  agentName: string;
  agentNameType: AgentNameType;
  workspaceNoun: string;
  desktopReleaseUrl: string | null;
  agentReleaseUrl: string | null;
  /** The agent's default port: the brand's `backend.portConfig.default`. */
  agentPort: number;
  themeTokens: Record<string, string>;
  landing: {
    eyebrow: string;
    headline: string;
    description: string;
  };
  workspace: {
    greeting: string;
    placeholder: string | null;
  };
  /** Copy for other interface languages; applied by the `@brand` module at load. */
  locales: Record<string, BrandCopy>;
  logoSvg: string | null;
  logoImage: string | null;
  iconSvg: string | null;
  faviconSvg: string | null;
  wordmarkImage: string | null;
  drawnMark: 'clio' | null;
}

function mimeType(path: string): string {
  switch (extname(path).toLowerCase()) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.webp':
      return 'image/webp';
    case '.svg':
      return 'image/svg+xml';
    default:
      return 'application/octet-stream';
  }
}

function readAsset(
  profileDirectory: string,
  path: string | undefined,
  inlineSvg: boolean,
): string | null {
  if (!path) return null;
  const absolutePath = resolve(profileDirectory, path);
  if (!existsSync(absolutePath)) {
    throw new Error(`[brand] referenced asset does not exist: ${absolutePath}`);
  }
  if (inlineSvg) return readFileSync(absolutePath, 'utf8');
  return `data:${mimeType(absolutePath)};base64,${readFileSync(absolutePath).toString('base64')}`;
}

/** The agent port when a brand names none. Mirrors desktop/scripts/gen-brand-backend.mjs. */
const DEFAULT_AGENT_PORT = 17800;

/** The brand's default agent port, resolved like `resolvePortConfig` in gen-brand-backend.mjs. */
export function resolveAgentPort(backend: RawBrand['backend']): number {
  const port = Number(backend?.portConfig?.default ?? backend?.attachPort ?? DEFAULT_AGENT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`[brand] backend.portConfig.default must be a TCP port, got ${port}`);
  }
  return port;
}

function trimmed(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function resolveAgentNameType(value: unknown, where: string): AgentNameType {
  if (value === undefined) return 'proper';
  if (value === 'proper' || value === 'common') return value;
  throw new Error(`[brand] ${where}: agentNameType must be "proper" or "common"`);
}

/** Keep only the copy fields a brand may translate, dropping empty values. */
export function resolveBrandLocales(
  locales: RawBrand['locales'],
  brandPath = 'brand.json',
): Record<string, BrandCopy> {
  if (locales === undefined) return {};
  if (!locales || typeof locales !== 'object' || Array.isArray(locales)) {
    throw new Error(`[brand] ${brandPath}: locales must map a locale to its copy`);
  }
  const resolved: Record<string, BrandCopy> = {};
  for (const [locale, copy] of Object.entries(locales)) {
    if (!/^[a-z]{2,3}(?:-[A-Za-z0-9]+)*$/u.test(locale)) {
      throw new Error(`[brand] ${brandPath}: locales.${locale} is not a language tag`);
    }
    const entry: BrandCopy = {};
    for (const key of ['wordmark', 'tagline', 'agentName', 'workspaceNoun'] as const) {
      const value = trimmed(copy?.[key]);
      if (value) entry[key] = value;
    }
    if (copy?.agentNameType !== undefined) {
      entry.agentNameType = resolveAgentNameType(
        copy.agentNameType,
        `${brandPath}: locales.${locale}`,
      );
    }
    const landing = {
      eyebrow: trimmed(copy?.landing?.eyebrow),
      headline: trimmed(copy?.landing?.headline),
      description: trimmed(copy?.landing?.description),
    };
    if (Object.values(landing).some(Boolean)) {
      entry.landing = Object.fromEntries(Object.entries(landing).filter(([, value]) => value));
    }
    const workspace = {
      greeting: trimmed(copy?.workspace?.greeting),
      placeholder: trimmed(copy?.workspace?.placeholder),
    };
    if (Object.values(workspace).some(Boolean)) {
      entry.workspace = Object.fromEntries(Object.entries(workspace).filter(([, value]) => value));
    }
    resolved[locale] = entry;
  }
  return resolved;
}

/**
 * The `@brand` module source: the resolved brand with the active interface
 * language's copy laid over it. The language is active before any application
 * module loads (web/src/main.tsx), so every reader sees its own language.
 */
export function brandModuleSource(brand: ResolvedBrand, assets: readonly string[] = []): string {
  const { locales, ...base } = brand;
  return [
    `import { i18n } from '@/i18n/instance';`,
    `const base = ${JSON.stringify(base)};`,
    `const locales = ${JSON.stringify(locales)};`,
    `const copyIn = (loc) => locales[loc] ?? locales[loc.split('-')[0]] ?? {};`,
    `const activeCopy = () => copyIn(i18n.locale || '');`,
    `export const agentNameTypeIn = (locale) => copyIn(locale).agentNameType ?? base.agentNameType;`,
    `export const brand = {`,
    `  ...base,`,
    `  get wordmark() { return activeCopy().wordmark ?? base.wordmark; },`,
    `  get tagline() { return activeCopy().tagline ?? base.tagline; },`,
    `  get agentName() { return activeCopy().agentName ?? base.agentName; },`,
    `  get agentNameType() { return activeCopy().agentNameType ?? base.agentNameType; },`,
    `  get workspaceNoun() { return activeCopy().workspaceNoun ?? base.workspaceNoun; },`,
    `  get landing() { return { ...base.landing, ...activeCopy().landing }; },`,
    `  get workspace() { return { ...base.workspace, ...activeCopy().workspace }; },`,
    `};`,
    // Every message can read the name's grammar: {agentNameType, select, common {…} other {…}}.
    `i18n.setVariable('agentNameType', () => brand.agentNameType);`,
    ...assets,
    `export default brand;`,
  ].join('\n');
}

export function loadBrand(brandingRoot: string, profile: string) {
  const profileDirectory = resolve(brandingRoot, profile);
  const brandPath = resolve(profileDirectory, 'brand.json');
  if (!existsSync(brandPath)) throw new Error(`[brand] profile not found: ${brandPath}`);
  const raw = JSON.parse(readFileSync(brandPath, 'utf8')) as RawBrand;
  if (typeof raw.name !== 'string' || !raw.name.trim()) {
    throw new Error(`[brand] ${brandPath} requires a non-empty name`);
  }
  const name = raw.name.trim();
  const brand: ResolvedBrand = {
    name,
    wordmark: raw.wordmark?.trim() || name,
    tagline: raw.tagline?.trim() || '',
    homeUrl: raw.homeUrl?.trim() || null,
    markGlyph: raw.markGlyph?.trim().slice(0, 1) || name.slice(0, 1).toUpperCase(),
    accent: raw.accent?.trim() || null,
    productName: raw.productName?.trim() || `${name} Desktop`,
    agentName: raw.agentName?.trim() || name,
    agentNameType: resolveAgentNameType(raw.agentNameType, brandPath),
    workspaceNoun: raw.workspaceNoun?.trim() || 'workspace',
    desktopReleaseUrl: raw.desktopReleaseUrl?.trim() || raw.releaseUrl?.trim() || null,
    agentReleaseUrl: raw.agentReleaseUrl?.trim() || raw.releaseUrl?.trim() || null,
    agentPort: resolveAgentPort(raw.backend),
    themeTokens: { ...(raw.themeTokens ?? {}) },
    landing: {
      eyebrow: raw.landing?.eyebrow?.trim() || name,
      headline: raw.landing?.headline?.trim() || `Connect to ${name}`,
      description:
        raw.landing?.description?.trim() || raw.tagline?.trim() || 'Open your agent workspace.',
    },
    workspace: {
      greeting: raw.workspace?.greeting?.trim() || 'What can I help you with?',
      placeholder: raw.workspace?.placeholder?.trim() || null,
    },
    locales: resolveBrandLocales(raw.locales, brandPath),
    logoSvg: readAsset(profileDirectory, raw.logoSvg, true),
    logoImage: readAsset(profileDirectory, raw.logoImage, false),
    iconSvg: readAsset(profileDirectory, raw.iconSvg, true),
    faviconSvg: readAsset(profileDirectory, raw.faviconSvg ?? raw.logoSvg, true),
    wordmarkImage: readAsset(profileDirectory, raw.wordmarkImage, false),
    drawnMark: raw.drawnMark === 'clio' ? 'clio' : null,
  };
  return { ...brand, webIcons: raw.webIcons };
}

const VIRTUAL_ID = '@brand';
const RESOLVED_ID = '\0@brand';

function browserAssets(brand: ReturnType<typeof loadBrand>, directory: string) {
  const files = new Map<string, { type: string; source: string | Buffer }>();
  if (brand.faviconSvg) {
    files.set('favicon.svg', { type: 'image/svg+xml', source: brand.faviconSvg });
  }
  if (brand.webIcons) {
    const root = resolve(directory, brand.webIcons);
    files.set('favicon.ico', {
      type: 'image/x-icon',
      source: readFileSync(resolve(root, 'icon.ico')),
    });
    const icons = [192, 512].map((size) => ({
      src: `icon-${size}.png`,
      sizes: `${size}x${size}`,
      type: 'image/png',
    }));
    for (const file of ['apple-touch-icon.png', ...icons.map(({ src }) => src)]) {
      files.set(file, { type: 'image/png', source: readFileSync(resolve(root, file)) });
    }
    files.set('manifest.webmanifest', {
      type: 'application/manifest+json',
      source: JSON.stringify({ name: brand.name, start_url: './', display: 'standalone', icons }),
    });
  }
  return files;
}

/** The theme ids a brand's accent and theme tokens restyle; Debug keeps its own values. */
export const BRANDED_THEMES = ['light', 'dark'] as const;

export function brandPlugin(brandingRoot: string, profile: string, inlineAssets = false): Plugin {
  const profileDirectory = resolve(brandingRoot, profile);
  let cached: ReturnType<typeof loadBrand> | undefined;
  let files: ReturnType<typeof browserAssets> | undefined;
  let base: string;
  let production = false;
  const getBrand = () => (cached ??= loadBrand(brandingRoot, profile));
  const getFiles = () => (files ??= browserAssets(getBrand(), profileDirectory));
  return {
    name: 'workspace-brand',
    enforce: 'pre',
    configResolved(config) {
      production = config.command === 'build';
      base = config.base;
    },
    resolveId(id) {
      return id === VIRTUAL_ID ? RESOLVED_ID : null;
    },
    load(id) {
      if (id !== RESOLVED_ID) return null;
      const { webIcons: _webIcons, ...brand } = getBrand();
      const assets: string[] = [];
      if (production && !inlineAssets) {
        for (const key of ['logoImage', 'wordmarkImage'] as const) {
          const value = brand[key];
          if (!value) continue;
          const comma = value.indexOf(',');
          const mime = value.slice(5, value.indexOf(';'));
          // SVG's MIME suffix is not a file extension; static hosts must serve image/svg+xml.
          const extension = mime === 'image/svg+xml' ? 'svg' : mime.split('/')[1];
          const ref = this.emitFile({
            type: 'asset',
            name: `brand-${key}.${extension}`,
            source: Buffer.from(value.slice(comma + 1), 'base64'),
          });
          brand[key] = null;
          assets.push(`brand.${key} = import.meta.ROLLUP_FILE_URL_${ref};`);
        }
      }
      return brandModuleSource(brand, assets);
    },
    transformIndexHtml() {
      const brand = getBrand();
      // A brand restyles the Light and Dark themes; Debug keeps its own
      // values. Its tokens must hold AA contrast on both. `html:root` outranks the theme blocks in
      // web/src/theme/themes.css, and the rule is in place before first paint.
      const brandTokens = {
        ...brand.themeTokens,
        ...(brand.accent ? { '--action': brand.accent } : {}),
      };
      const declarations = Object.entries(brandTokens)
        .map(([token, value]) => `${token}: ${value};`)
        .join(' ');
      const tags: HtmlTagDescriptor[] = [{ tag: 'title', children: brand.name }];
      if (declarations) {
        tags.push({
          tag: 'style',
          attrs: { 'data-brand-tokens': '' },
          children: `html:root:is(${BRANDED_THEMES.map((id) => `[data-theme='${id}']`).join(', ')}) { ${declarations} }`,
        });
      }
      if (brand.faviconSvg) {
        const href = inlineAssets
          ? `data:image/svg+xml,${encodeURIComponent(brand.faviconSvg)}`
          : `${base}favicon.svg`;
        tags.push({ tag: 'link', attrs: { rel: 'icon', type: 'image/svg+xml', href } });
      }
      if (brand.webIcons && !inlineAssets) {
        tags.push(
          {
            tag: 'link',
            attrs: {
              rel: 'apple-touch-icon',
              sizes: '180x180',
              href: `${base}apple-touch-icon.png`,
            },
          },
          { tag: 'link', attrs: { rel: 'manifest', href: `${base}manifest.webmanifest` } },
        );
      }
      return tags;
    },
    generateBundle() {
      if (inlineAssets) return;
      for (const [fileName, { source }] of getFiles()) {
        this.emitFile({ type: 'asset', fileName, source });
      }
    },
    configureServer(server) {
      server.watcher.add(profileDirectory);
      server.watcher.on('change', (path) => {
        if (!resolve(path).startsWith(profileDirectory)) return;
        cached = undefined;
        files = undefined;
        const module = server.moduleGraph.getModuleById(RESOLVED_ID);
        if (module) void server.reloadModule(module);
      });
      server.middlewares.use((req, res, next) => {
        const path = req.url?.split('?')[0];
        const file = path?.startsWith(base) && getFiles().get(path.slice(base.length));
        if (!file) return next();
        res.setHeader('Content-Type', file.type);
        res.end(file.source);
      });
    },
  };
}
