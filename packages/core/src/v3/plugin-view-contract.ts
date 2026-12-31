import { z } from 'zod';
import { pluginSignInSchema } from './plugin-sign-in-contract.js';
import {
  MAX_PROPOSAL_BYTES,
  MAX_PROPOSAL_FILES,
  pageCapabilitySchema,
  viewFileNameSchema,
  viewFileTargetSchema,
  viewOffSchema,
  viewPlacementSchema,
  viewSummarySchema,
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
  /** The schemes of links that open it, at the place the rest of the address names. */
  links: z.array(z.string()).default([]),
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

/** The browser engine a view is shown in. */
export const viewEngineNameSchema = z.enum([
  /** Chrome, Edge and any other browser built on Chromium. */
  'chromium',
  /** The desktop app on Windows. */
  'webview2',
  /**
   * The desktop app on Linux, with the WebKit features that open connections on a page's
   * behalf turned off. Not named when the app could not turn them off: that is `other`.
   */
  'webkitgtk',
  /** The desktop app on macOS. */
  'wkwebview',
  'firefox',
  /** Safari, and every browser on an iPhone or iPad. */
  'safari',
  'other',
]);
export type ViewEngineName = z.infer<typeof viewEngineNameSchema>;

/** The engine an opening is for, which decides how well it is contained. */
export const viewEngineSchema = z
  .object({
    name: viewEngineNameSchema,
    /** The engine's own version, empty when the app cannot tell. */
    version: z
      .string()
      .max(40)
      .regex(/^(?:[0-9]+(?:\.[0-9]+)*)?$/u)
      .default(''),
  })
  .strict();
export type ViewEngine = z.infer<typeof viewEngineSchema>;

/** What the engine keeps a page from doing. */
export const viewContainmentSchema = z.enum([
  /** Requests, navigation, and connections by other means are closed, and this was proven. */
  'contained',
  /**
   * Requests and navigation are closed. A page could still open a connection to a host its
   * plugin did not declare, by a peer connection or a connection made ahead of time, and
   * what it names or sends there leaves the computer.
   */
  'requests_only',
]);
export type ViewContainment = z.infer<typeof viewContainmentSchema>;

/** The body of `POST /v1/workspaces/{workspace}/views/openings`. */
export const viewOpeningRequestSchema = z
  .object({
    engine: viewEngineSchema,
    /** `<plugin>/<view>`. */
    view: rowId,
    placement: viewPlacementSchema,
    /**
     * The conversation it is opened in; a left-bar page's own context session. Without one a
     * viewer or a tab acts for the workspace.
     */
    session_id: z.string().min(1).nullable().default(null),
    /** Exactly for a viewer. */
    file: viewFileSourceSchema.nullable().default(null),
    /**
     * Nobody looks at it: the page draws once, for the app to keep what it reads in an exported
     * conversation. What works only in CLIO is off, and nobody is asked about it.
     */
    for_export: z.boolean().optional(),
  })
  .strict()
  .superRefine((request, ctx) => {
    if ((request.placement === 'viewer') !== (request.file !== null))
      ctx.addIssue({
        code: 'custom',
        path: ['file'],
        message: 'a viewer, and only one, has a file',
      });
    if (request.placement === 'page' && request.session_id === null)
      ctx.addIssue({ code: 'custom', path: ['session_id'], message: 'a page needs one' });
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
/**
 * Where a host is: the internet, the person's own network, or this computer, which for a page
 * is the one the app is shown on.
 */
export const hostPlaceSchema = z.enum(['internet', 'local_network', 'this_computer']);
export type HostPlace = z.infer<typeof hostPlaceSchema>;

const HOST_NAME =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/u;
const PORT = /^[1-9]\d{0,4}$/u;

/** The four numbers of an IPv4 address in its usual spelling. */
function ipv4(host: string): number[] | undefined {
  const parts = host.split('.');
  if (parts.length !== 4 || !parts.every((part) => /^(?:0|[1-9]\d{0,2})$/u.test(part)))
    return undefined;
  const numbers = parts.map(Number);
  return numbers.every((part) => part <= 255) ? numbers : undefined;
}

/**
 * An exact host as a plugin declares it and the person approves it: a lowercase name or an
 * IPv4 address, with `:port` when the port is not a usual one. No scheme, path or `*`. The
 * server also refuses a usual port written out.
 */
const networkHost = z.string().superRefine((entry, ctx) => {
  const [host = '', port, ...rest] = entry.split(':');
  const address = /^\d+$/u.test(host.split('.').at(-1)!);
  const numbers = address ? ipv4(host) : undefined;
  if (host.length > 253 || !HOST_NAME.test(host) || (address && !numbers))
    ctx.addIssue({ code: 'custom', message: 'must be an exact host name' });
  else if (host === '0.0.0.0' || (numbers && numbers[0]! >= 224 && numbers[0]! < 240))
    ctx.addIssue({ code: 'custom', message: 'must be the address of one computer' });
  if (rest.length || (port !== undefined && !(PORT.test(port) && validPort(Number(port)))))
    ctx.addIssue({ code: 'custom', message: 'must have a port other than 443, or none' });
});
const validPort = (port: number): boolean => port < 65536 && port !== 443;

/** What the app gets back when it opens a view. It ends on close, or when the lease runs out. */
export const viewOpeningSchema = z
  .object({
    /** Unguessable: who holds it can load the page and its assets, and nothing else. */
    id: openingId,
    /** The outer document's address on the service the app talks to. */
    frame: z.string(),
    /** The app renews the opening within this time while the view is mounted. */
    lease_seconds: z.number().int().positive(),
    /** How well the engine that asked keeps the page in. */
    containment: viewContainmentSchema,
    /** `<plugin>/<view>`. */
    view: rowId,
    placement: viewPlacementSchema,
    title: z.string().min(1),
    plugin_title: z.string(),
    /** The plugin version the page comes from; `ViewRenewal` says when another is in use. */
    plugin_version: z.string().min(1),
    scope: viewScopeSchema,
    workspace_id: z.string().min(1),
    session_id: z.string().nullable(),
    file: openedFileSchema.nullable(),
    companions: z.array(openedFileSchema).default([]),
    /** The plugin's one list of hosts, for its pages and its worker alike. */
    network: z.array(networkHost).default([]),
    /** The hosts the person approved for this plugin, apart from what it declares. */
    approved: z.array(networkHost).default([]),
    /** What its page may use beyond sound and video: stated by the plugin, or allowed. */
    allowed: z.array(pageCapabilitySchema).default([]),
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

/** What renewing an opening answers. */
export const viewRenewalSchema = z.object({
  /** The page is of the version of its plugin that is in use now. */
  current: z.boolean(),
});
export type ViewRenewal = z.infer<typeof viewRenewalSchema>;

/**
 * `view.host.requested` on `GET /v1/events`: a page tried to reach a host its plugin may
 * not, and the app is to ask the person. Sent for a view with no conversation; in one, the
 * question is a permission request like any other. The answer is a `ViewHostAnswer` to
 * `POST /v1/workspaces/{workspace}/views/openings/{opening}/hosts`.
 */
export const viewHostRequestedSchema = z.object({
  opening: openingId,
  plugin: z.string().min(1),
  plugin_title: z.string(),
  /** The view's title. */
  title: z.string().min(1),
  host: networkHost,
  place: hostPlaceSchema,
  /**
   * A yes does not help yet: CLIO is open over HTTPS, and a browser keeps such a page from a
   * service on the network that has none. The question says so.
   */
  needs_https: z.boolean().default(false),
  /** Another way of asking than reading, when that is what needs a yes; empty for the host. */
  method: z.string().default(''),
  /** The sign-in the request would carry, when that is what needs a yes. */
  sign_in: z.string().default(''),
});
export type ViewHostRequested = z.infer<typeof viewHostRequestedSchema>;

/** `view.host.settled`: that question was answered, here or by another app, or withdrawn. */
export const viewHostSettledSchema = z.object({
  opening: openingId,
  host: networkHost,
  /** As in the question that is over. */
  method: z.string().default(''),
  sign_in: z.string().default(''),
});
export type ViewHostSettled = z.infer<typeof viewHostSettledSchema>;

/** What the person answered. A yes is kept for the plugin, not for this view alone. */
export const viewHostAnswerSchema = z
  .object({
    host: networkHost,
    allow: z.boolean(),
    /** Repeated from the question, so that the yes is for what was asked. */
    method: z.string().default(''),
    sign_in: z.string().default(''),
  })
  .strict();
export type ViewHostAnswer = z.infer<typeof viewHostAnswerSchema>;

/**
 * `view.access.requested`: a view's plugin needs the person's word for what it may reach on this
 * computer, and the app is to ask. With a `file`, the open one names that file, outside the
 * workspace, and the plugin is to read it. With a `capability`, its page wants to use that. With a
 * `sign_in`, what it reads needs that, and it is not there: giving the plugin the secret answers.
 * Without any, the plugin has to start where nothing can confine its code. The answer goes to
 * `POST /v1/workspaces/{workspace}/views/openings/{opening}/access`.
 */
export const viewAccessRequestedSchema = z.object({
  opening: openingId,
  plugin: z.string().min(1),
  plugin_title: z.string(),
  /** The view's title. */
  title: z.string().min(1),
  /** The path of the file it is to read, on the computer the agent runs on. */
  file: z.string().default(''),
  /** What its page wants to use, which the plugin does not list; empty for the others. */
  capability: pageCapabilitySchema.or(z.literal('')).default(''),
  /** The plugin's source, to give it the sign-in and to open its page. */
  marketplace: z.string().default(''),
  sign_in: pluginSignInSchema.nullable().default(null),
});
export type ViewAccessRequested = z.infer<typeof viewAccessRequestedSchema>;

/** `view.access.settled`: that question is over. */
export const viewAccessSettledSchema = z.object({ opening: openingId });
export type ViewAccessSettled = z.infer<typeof viewAccessSettledSchema>;

/**
 * What the person answered. A yes to a plugin's own access is kept with their trust of it; one to
 * a file holds in the workspace while the service runs.
 */
export const viewAccessAnswerSchema = z
  .object({
    allow: z.boolean(),
    file: z.string().default(''),
    capability: pageCapabilitySchema.or(z.literal('')).default(''),
    /** The sign-in's name, never its value. */
    sign_in: z.string().default(''),
  })
  .strict();
export type ViewAccessAnswer = z.infer<typeof viewAccessAnswerSchema>;

/**
 * A page offers edited files, whose bytes follow one by one. `version` is the one the page
 * edited, `null` for a file it did not find. Nothing is written by this.
 */
export const viewProposalRequestSchema = z
  .object({
    summary: viewSummarySchema,
    files: z
      .array(
        z
          .object({
            target: viewFileTargetSchema,
            size: z.number().int().nonnegative().max(MAX_PROPOSAL_BYTES),
            version: z.string().min(1).nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(MAX_PROPOSAL_FILES),
  })
  .strict();
export type ViewProposalRequest = z.infer<typeof viewProposalRequestSchema>;

/** What saving would do to one file. */
export const proposedChangeSchema = z.object({
  name: z.string().min(1),
  size: z.number().int().nonnegative(),
  /** What it holds now; `null`: there is no such file, and Save makes it. */
  size_now: z.number().int().nonnegative().nullable(),
  /** From the file as it is now to the proposed one, for small text; empty for anything else. */
  diff: z.string(),
  /** Its contents are those already. */
  same: z.boolean(),
  /** It is not the version the page edited any more: the person says which to keep. */
  changed_since: z.boolean(),
  /** What it holds now stays, as an earlier version. */
  keeps_earlier: z.boolean(),
});
export type ProposedChange = z.infer<typeof proposedChangeSchema>;

/** What the app shows beside Save. `review` names it: a save of anything else is refused. */
export const proposalReviewSchema = z.object({
  proposal: z.string().min(1),
  review: z.string().min(1),
  summary: z.string().min(1),
  changes: z.array(proposedChangeSchema).min(1),
});
export type ProposalReview = z.infer<typeof proposalReviewSchema>;

/**
 * The person pressed Save. `keep` is their word on a file that changed since the page read it:
 * their edited version in its place, or both, the edited one beside it. To keep the file as it
 * is, the proposal is dropped.
 */
export const viewSaveRequestSchema = z
  .object({ review: z.string().min(1), keep: z.enum(['mine', 'both']).nullable() })
  .strict();
export type ViewSaveRequest = z.infer<typeof viewSaveRequestSchema>;

const saveMessage = z.string();
/** What became of a save: the files with their new versions, or what there is to decide. */
export const viewSaveOutcomeSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('saved'),
    files: z.array(openedFileSchema),
    conflict: z.null(),
    /** What the person should know although it was saved. */
    message: saveMessage,
  }),
  z.object({
    state: z.literal('conflict'),
    files: z.array(openedFileSchema),
    conflict: proposalReviewSchema,
    message: saveMessage,
  }),
]);
export type ViewSaveOutcome = z.infer<typeof viewSaveOutcomeSchema>;

/** `view.reload`: load the frame of this opening again, because its policy has changed. */
export const viewReloadSchema = z.object({
  opening: openingId,
  /** As in the opening, now. */
  approved: z.array(networkHost),
  allowed: z.array(pageCapabilitySchema).default([]),
});
export type ViewReload = z.infer<typeof viewReloadSchema>;

/**
 * `view.changed`: what the view shows may be another now, so read the data functions the page
 * follows again. A hint that is not kept for replay: an app that was away reads again.
 */
export const viewChangedSchema = z.object({
  opening: openingId,
  /** The open file, when it or a companion changed. */
  file: openedFileSchema.nullable().default(null),
  companions: z.array(openedFileSchema).default([]),
  /**
   * The followed data functions that read something which is another now, by the key the answer
   * to their last read had. The app reads these again, and only these.
   */
  follows: z.array(z.string().min(1)).default([]),
});
export type ViewChanged = z.infer<typeof viewChangedSchema>;

/** A plugin's page a person used, in the question about the call it made and in its record. */
export const callingPageSchema = z.object({
  /** `<plugin>/<view>`. */
  view: z.string(),
  title: z.string(),
  plugin: z.string(),
  plugin_title: z.string(),
});
export type CallingPage = z.infer<typeof callingPageSchema>;

/** `view.tool.progress`: how far a tool a page called is, by the id the app gave the call. */
export const viewToolProgressSchema = z.object({
  opening: openingId,
  call: z.string().min(1),
  progress: z.number(),
  total: z.number().nullable(),
  message: z.string().nullable(),
});
export type ViewToolProgress = z.infer<typeof viewToolProgressSchema>;

export const viewOpeningRefusalValues = [
  /** The plugin is off, removed or not trusted. */
  'view_plugin_off',
  /** The plugin has no such view for this placement. */
  'view_not_found',
  /** The tab works in a conversation alone, and it was opened without one. */
  'view_needs_conversation',
  'view_file_not_found',
  /** The viewer's patterns do not match the file's name. */
  'view_file_not_matched',
  /** The page file is missing from the installed version. */
  'view_page_missing',
  /** CLIO is open at an address no content policy can name, such as `[::1]`. */
  'view_address_unsupported',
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
