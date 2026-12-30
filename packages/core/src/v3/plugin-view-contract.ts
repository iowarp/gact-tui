import { z } from 'zod';
import {
  viewFileNameSchema,
  viewOffSchema,
  viewPlacementSchema,
  viewWorkspacePathSchema,
} from './view-protocol.js';

/**
 * What the server lists about plugin pages, and what it answers when the app opens one.
 * The server's twin is clio-agent `src/clio_agent/gact/views/contract.py` (rows, opening)
 * and `selection.py` (the viewer rule). What a page and CLIO say is `view-protocol.ts`.
 */

const rowId = z.string().regex(/^[^/\s]+\/[a-z0-9][a-z0-9-]{0,31}$/u, 'must be <plugin>/<view>');

const viewRowShape = {
  /** `<plugin>/<view>`. */
  id: rowId,
  plugin: z.string().min(1),
  /** The plugin's source; empty for one of the person's or the project's own. */
  marketplace: z.string().default(''),
  /** The plugin's display name, shown on the frame around the page. */
  plugin_title: z.string().default(''),
  view: z.string().min(1),
  /** In the language of the request. */
  title: z.string().min(1).max(40),
  /** The other languages the plugin declares, by BCP 47 tag. */
  titles: z.record(z.string()).default({}),
  /** A Lucide icon name; an unknown name shows a generic icon. */
  icon: z.string().default(''),
  available: z.boolean().default(true),
  /** Why it cannot be opened now, with a sentence in `detail`. */
  reason: z.string().default(''),
  detail: z.string().default(''),
};

/** A plugin's tab or left-bar page that is a page of its own, not an A2UI resource. */
export const pluginViewTabSchema = z.object({
  ...viewRowShape,
  /** Tells it from a `pluginTabSchema` row, which names a `server` and a `resource`. */
  content: z.literal('page'),
  placement: z.enum(['tab', 'primary']),
});
export type PluginViewTab = z.infer<typeof pluginViewTabSchema>;

export const viewerOriginValues = [
  /** Ships with CLIO. */
  'builtin',
  /** CLIO's pinned default marketplace. */
  'default_marketplace',
  /** Any other marketplace the person added. */
  'marketplace',
  /** My plugins. */
  'personal',
  /** This project's folder. */
  'project',
] as const;
export const viewerOriginSchema = z.enum(viewerOriginValues);
export type ViewerOrigin = z.infer<typeof viewerOriginSchema>;

/** A file name with `*` and `?`, matched against the name alone, ignoring case. */
export const viewerFilePatternSchema = z
  .string()
  .min(1)
  .max(100)

  .regex(/^[^/\\\u0000-\u001f]+$/u, 'must match a file name, not a path');

/** One viewer of an installed and trusted plugin. */
export const pluginViewerSchema = z.object({
  ...viewRowShape,
  files: z.array(viewerFilePatternSchema).min(1),
  companions: z.array(viewerFilePatternSchema).default([]),
  edits: z.boolean().default(false),
  origin: viewerOriginSchema,
  /** The viewer asks to be the default for its files; heeded only from CLIO's own origins. */
  default: z.boolean().default(false),
  /** The person set the plugin to "Only when I pick it". */
  only_when_picked: z.boolean().default(false),
  /** A project plugin's workspace; no other workspace offers it. */
  workspace_id: z.string().nullable().default(null),
});
export type PluginViewer = z.infer<typeof pluginViewerSchema>;

/** The viewers of a workspace, with what the person picked for each file type. */
export const pluginViewerListSchema = z.object({
  viewers: z.array(pluginViewerSchema),
  /** {@link fileTypeKey} to a viewer id, `clio` or `text`. */
  choices: z.record(z.string()).default({}),
});
export type PluginViewerList = z.infer<typeof pluginViewerListSchema>;

// -- the opening -----------------------------------------------------------------------

/** The file a viewer is opened on, as the app names it. The page only learns its name. */
export const viewFileSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('workspace_file'), path: viewWorkspacePathSchema }).strict(),
  /** One version of an artifact. */
  z
    .object({
      kind: z.literal('artifact'),
      id: z.string().min(1),
      version: z.number().int().positive(),
    })
    .strict(),
  /** A file the person attached. */
  z.object({ kind: z.literal('resource'), id: z.string().min(1) }).strict(),
]);
export type ViewFileSource = z.infer<typeof viewFileSourceSchema>;

/** The body of `POST /v1/workspaces/{workspace}/views/openings`. */
export const viewOpeningRequestSchema = z
  .object({
    /** `<plugin>/<view>`. */
    view: rowId,
    placement: viewPlacementSchema,
    /** The conversation it is opened in; a left-bar page's own context session. */
    session_id: z.string().min(1).nullable().default(null),
    /** Exactly for a viewer. */
    file: viewFileSourceSchema.nullable().default(null),
  })
  .strict()
  .superRefine((request, ctx) => {
    if ((request.placement === 'viewer') !== (request.file !== null))
      ctx.addIssue({
        code: 'custom',
        path: ['file'],
        message: 'a viewer, and only one, has a file',
      });
    if (request.placement !== 'viewer' && request.session_id === null)
      ctx.addIssue({ code: 'custom', path: ['session_id'], message: 'a tab or page needs one' });
  });
export type ViewOpeningRequest = z.infer<typeof viewOpeningRequestSchema>;

const openedFileSchema = z.object({
  name: viewFileNameSchema,
  media_type: z.string(),
  size: z.number().int().nonnegative(),
  version: z.string().min(1),
});
export type OpenedViewFile = z.infer<typeof openedFileSchema>;

export const viewScopeValues = [
  /** In a conversation: its records and permissions. */
  'conversation',
  /** A left-bar page, in the context session CLIO keeps for it. No agent reads it. */
  'page',
  /** No conversation: the plugin's records and data are the workspace's. */
  'workspace',
] as const;
export const viewScopeSchema = z.enum(viewScopeValues);
export type ViewScope = z.infer<typeof viewScopeSchema>;

const openingId = z.string().regex(/^[A-Za-z0-9_-]{22,128}$/u);
/** An exact host, as the manifest allows it: no scheme, port, path or `*`, and not this computer. */
const networkHost = z
  .string()
  .max(253)
  .regex(
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/u,
    'must be an exact host name',
  )
  .refine((host) => {
    const labels = host.split('.');
    if (!/^\d+$/u.test(labels.at(-1)!)) return labels.at(-1) !== 'localhost';
    const address =
      labels.length === 4 && labels.every((part) => /^(?:0|[1-9]\d{0,2})$/u.test(part));
    if (!address || labels.some((part) => Number(part) > 255)) return false;
    return labels[0] !== '127' && host !== '0.0.0.0' && !host.startsWith('169.254.');
  }, 'must be a host that is not this computer');

/** What the app gets back when it opens a view. It ends on close, or when the lease runs out. */
export const viewOpeningSchema = z
  .object({
    /** Unguessable: who holds it can load the page and its assets, and nothing else. */
    id: openingId,
    /** The outer document's address on the service the app talks to. */
    frame: z.string(),
    /** The app renews the opening within this time while the view is mounted. */
    lease_seconds: z.number().int().positive(),
    /** `<plugin>/<view>`. */
    view: rowId,
    placement: viewPlacementSchema,
    title: z.string().min(1),
    plugin_title: z.string(),
    /** The plugin version the page comes from; a newer one shows after Reload. */
    plugin_version: z.string().min(1),
    scope: viewScopeSchema,
    workspace_id: z.string().min(1),
    session_id: z.string().nullable(),
    file: openedFileSchema.nullable(),
    companions: z.array(openedFileSchema).default([]),
    /** The plugin's one list of hosts, for its pages and its worker alike. */
    network: z.array(networkHost).default([]),
    /** Requests answered with `off`, for the page's `ui/initialize`. */
    off: z.array(viewOffSchema).default([]),
  })
  .superRefine((opening, ctx) => {
    if (opening.frame !== `/v1/views/${opening.id}/frame`)
      ctx.addIssue({ code: 'custom', path: ['frame'], message: 'is not this opening' });
    if ((opening.scope === 'workspace') !== (opening.session_id === null))
      ctx.addIssue({ code: 'custom', path: ['session_id'], message: 'does not fit the scope' });
    if ((opening.placement === 'viewer') !== (opening.file !== null))
      ctx.addIssue({
        code: 'custom',
        path: ['file'],
        message: 'a viewer, and only one, has a file',
      });
  });
export type ViewOpening = z.infer<typeof viewOpeningSchema>;

export const viewOpeningRefusalValues = [
  /** The plugin is off, removed or not trusted. */
  'view_plugin_off',
  /** The plugin has no such view for this placement. */
  'view_not_found',
  'view_file_not_found',
  /** The viewer's patterns do not match the file's name. */
  'view_file_not_matched',
  /** The page file is missing from the installed version. */
  'view_page_missing',
] as const;
/** The error codes of the opening route. */
export type ViewOpeningRefusal = (typeof viewOpeningRefusalValues)[number];

// -- which viewer opens a file ---------------------------------------------------------

/** The choice that names the viewer CLIO itself has for a file, and the plain text one. */
export const CLIO_VIEWER = 'clio';
export const TEXT_VIEWER = 'text';

const COMPRESSIONS = new Set(['gz', 'bz2', 'xz', 'zst', 'lz4', 'br']);

/**
 * What "this file type" is when the person picks a viewer: `.step`, `.tar.gz`, or the whole
 * name of a file without an extension. Lowercase.
 */
export function fileTypeKey(fileName: string): string {
  const name = fileName.toLowerCase();
  const parts = name.split('.');
  if (parts.length < 2 || !parts.at(-1)) return name;
  const last = parts.at(-1)!;
  const before = parts.length > 2 ? parts.at(-2) : '';
  return before && COMPRESSIONS.has(last) ? `.${before}.${last}` : `.${last}`;
}

/** Whether a pattern of `*` and `?` matches the whole name, ignoring case. Linear in both. */
export function matchesFilePattern(pattern: string, fileName: string): boolean {
  const glob = [...pattern.toLowerCase()];
  const name = [...fileName.toLowerCase()];
  let g = 0;
  let star = -1;
  let from = 0;
  for (let n = 0; n < name.length; ) {
    if (glob[g] === '*') {
      star = g;
      from = n;
      g += 1;
    } else if (g < glob.length && (glob[g] === '?' || glob[g] === name[n])) {
      g += 1;
      n += 1;
    } else if (star >= 0) {
      from += 1;
      n = from;
      g = star + 1;
    } else return false;
  }
  while (glob[g] === '*') g += 1;
  return g === glob.length;
}

export interface ViewerSelectionInput {
  /** The file's name, without folders. */
  fileName: string;
  /** The workspace the file is opened in. */
  workspaceId: string;
  /** Every viewer the server lists, in any order. */
  viewers: readonly PluginViewer[];
  /** What the person picked for {@link fileTypeKey}, if anything. */
  choice?: string;
  /** Whether the app itself has a viewer for the file (a PDF, an image, a table). */
  clioViewer: boolean;
  /** Viewers that answered `clio/unsupported` for this file. */
  declined?: readonly string[];
}

export interface ViewerSelection {
  /** A viewer id, {@link CLIO_VIEWER} or {@link TEXT_VIEWER}. */
  viewer: string;
  why: 'chosen' | 'default' | 'installed' | 'text';
  /** Everything Open with lists, in order, the selected one included. */
  openWith: string[];
}

/** Code unit order: the same on every machine and in the server. */
function byIdentity(a: PluginViewer, b: PluginViewer): number {
  const [left, right] = [a, b].map((row) => [row.marketplace, row.plugin, row.view]);
  for (let index = 0; index < 3; index += 1) {
    if (left![index]! < right![index]!) return -1;
    if (left![index]! > right![index]!) return 1;
  }
  return 0;
}

/**
 * Which viewer opens a file. The first that applies:
 *
 * 1. what the person picked for the file type, while that viewer fits;
 * 2. CLIO's default: a viewer flagged `default` from CLIO's own origins, then the viewer
 *    the app itself has;
 * 3. another viewer from CLIO's own origins, in identity order;
 * 4. text.
 *
 * A viewer fits when it is available, a pattern matches the name, it has not declined the
 * file, and, for a project's plugin, the file is opened in that project. CLIO's own origins
 * are what ships with CLIO and its pinned marketplace. Everything else, and every plugin set
 * to "Only when I pick it", is offered under Open with and opens nothing until picked.
 *
 * The choice is kept by the server for the person, so desktop, browser and phone agree.
 */
export function selectViewer(input: ViewerSelectionInput): ViewerSelection {
  const fitting = input.viewers
    .filter(
      (row) =>
        row.available &&
        !input.declined?.includes(row.id) &&
        (row.origin !== 'project' || row.workspace_id === input.workspaceId) &&
        row.files.some((pattern) => matchesFilePattern(pattern, input.fileName)),
    )
    .sort(byIdentity);
  const byItself = (row: PluginViewer) =>
    (row.origin === 'builtin' || row.origin === 'default_marketplace') && !row.only_when_picked;
  const ids = (rows: PluginViewer[]) => rows.map((row) => row.id);
  const defaults = [
    ...ids(fitting.filter((row) => byItself(row) && row.default)),
    ...(input.clioViewer ? [CLIO_VIEWER] : []),
  ];
  const installed = ids(fitting.filter((row) => byItself(row) && !row.default));
  const picked = ids(fitting.filter((row) => !byItself(row)));
  const openWith = [...defaults, ...installed, ...picked, TEXT_VIEWER];
  if (input.choice !== undefined && openWith.includes(input.choice))
    return { viewer: input.choice, why: 'chosen', openWith };
  if (defaults[0]) return { viewer: defaults[0], why: 'default', openWith };
  if (installed[0]) return { viewer: installed[0], why: 'installed', openWith };
  return { viewer: TEXT_VIEWER, why: 'text', openWith };
}
