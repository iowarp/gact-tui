import { z } from 'zod';

/**
 * What a plugin's page and CLIO say to each other: JSON-RPC 2.0 in the MCP Apps message
 * format, sent with `postMessage`. A page runs in a frame with no origin, storage or
 * token, so everything it needs is one of the requests in {@link VIEW_METHODS}.
 *
 * The server's twin is clio-agent `src/clio_agent/gact/views/protocol.py`. Both decode the
 * same golden files (`fixtures/plugin-views/`, owned by clio-agent
 * `tests/fixtures/plugin_views/`).
 *
 * **Bytes** are `ArrayBuffer`s inside the message, handed over with a transfer list
 * ({@link viewMessageTransfers}), never base64: a reader must not use a buffer it sent.
 * Where a message has to be JSON (the golden files, a saved conversation) a buffer is
 * written `{"$bytes": "<base64>"}`.
 *
 * What a page sends is untrusted: an unknown method, an unknown field or a value over a
 * limit is refused with a {@link ViewErrorReason}, never cut or ignored. What CLIO sends a
 * page may gain fields within one protocol version.
 */

/** The version `ui/initialize` agrees on. A page that asks for another is refused. */
export const VIEW_PROTOCOL_VERSION = '1';

// Limits. The first group are the server's own numbers, by the module that has them.
/** `gact/file_views.py`: the lines of `clio/state`, and the characters of one. */
export const MAX_STATE_LINES = 64;
export const MAX_STATE_LINE_CHARS = 600;
/** `gact/file_views.py`: a file's name. */
export const MAX_FILE_NAME_CHARS = 400;
/** `gact/file_views.py`: a path, a locator or a reference. */
export const MAX_PATH_CHARS = 4096;
/** `gact/mcp_app_look.py`: a PNG of 16 MiB in base64. */
export const MAX_LOOK_BYTES = 12 * 1024 * 1024;
/** `gact/mcp_app_context.py`: a function's or tool's arguments, `clio/memory`, an A2UI action. */
export const MAX_JSON_BYTES = 128 * 1024;
/** `desktop/src-tauri/src/gact_http.rs`: one `clio/file/read`, one data result. */
export const MAX_TRANSFER_BYTES = 64 * 1024 * 1024;
/** `web/src/lib/runtime-limits.ts` (`TEXT_WINDOW_MAX_BYTES`): the text of `clio/contents`. */
export const MAX_CONTENTS_CHARS = 4_000_000;
// New here: nothing in CLIO had a number for these.
/** `clio/draft`, and what a selection says: as much as a full `clio/state`. */
export const MAX_TEXT_CHARS = MAX_STATE_LINES * MAX_STATE_LINE_CHARS;
/** A label, a fact or a title CLIO draws in its own frame. */
export const MAX_LABEL_CHARS = 80;
/** Buttons, mode groups, menu actions, facts or export formats, each. */
export const MAX_CONTROLS = 32;
export const MAX_PROPOSAL_FILES = 16;
/** One proposal, or one exported file. */
export const MAX_PROPOSAL_BYTES = 256 * 1024 * 1024;
/** One picture of a camera, or one run of samples. */
export const MAX_MEDIA_BYTES = 4 * 1024 * 1024;

export type ViewSide = 'page' | 'clio';

export const viewErrorReasonValues = [
  'invalid_request',
  'unknown_method',
  'too_large',
  /** The request came before `ui/initialize` was answered. */
  'not_initialized',
  'protocol_version_unsupported',
  /** This opening does not offer the request; `off` in the opening says why. */
  'off',
  /** The plugin declares no such data function or tool. */
  'not_declared',
  /** No such file, companion, artifact, entry or export here. */
  'not_found',
  /** The file is not the version the page read before. */
  'file_changed',
  /** The person, a rule or a behavior said no. */
  'refused',
  'cancelled',
  'timed_out',
  /** The plugin's own code failed; the message is the plugin's. */
  'plugin_failed',
  /** A data function tried to change something: that is for a tool, which the page calls. */
  'read_only',
  /** The plugin's process ended while its code ran. The next request starts another. */
  'plugin_stopped',
  /** The agent cannot be reached now. */
  'unavailable',
  /** The view was closed, its plugin turned off, or its lease ran out. */
  'view_closed',
] as const;
export const viewErrorReasonSchema = z.enum(viewErrorReasonValues);
export type ViewErrorReason = z.infer<typeof viewErrorReasonSchema>;

/** The JSON-RPC code each reason travels with; the reason is what code reads. */
export function viewErrorCode(reason: ViewErrorReason): number {
  if (reason === 'unknown_method') return -32601;
  if (reason === 'invalid_request' || reason === 'too_large') return -32602;
  return -32000;
}

/**
 * A message this protocol refuses. The message is for a person, whom the page may show it;
 * `detail` is for the plugin's author.
 */
export class ViewProtocolError extends Error {
  public constructor(
    public readonly reason: ViewErrorReason,
    message: string,
    public readonly detail?: string,
  ) {
    super(message);
    this.name = 'ViewProtocolError';
  }
}

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

const utf8 = new TextEncoder();

/** Any JSON value, present and at most `limit` bytes as JSON text. */
function json(limit: number) {
  return z.custom<JsonValue>().superRefine((value, ctx) => {
    let text: string | undefined;
    try {
      text = JSON.stringify(value);
    } catch {
      text = undefined;
    }
    if (text === undefined) {
      ctx.addIssue({ code: 'custom', message: 'must be a JSON value' });
    } else if (text.length > limit || utf8.encode(text).length > limit) {
      ctx.addIssue({
        code: 'too_big',
        type: 'string',
        maximum: limit,
        inclusive: true,
        message: `is over ${limit} bytes as JSON`,
      });
    }
  });
}

/**
 * A JSON object of at most {@link MAX_JSON_BYTES}, read as it is sent: a property that is
 * `undefined` is not in JSON, so a page that names one (`{ face: picked.face }` with nothing
 * picked) has sent an object without it. Nothing else about the object is changed.
 */
const jsonObject = json(MAX_JSON_BYTES)
  .pipe(z.record(json(MAX_JSON_BYTES).optional()))
  .transform(
    (object) =>
      Object.fromEntries(
        Object.entries(object).filter(([, value]) => value !== undefined),
      ) as Record<string, JsonValue>,
  );

function bytes(limit: number) {
  return z.instanceof(ArrayBuffer).superRefine((value, ctx) => {
    if (value.byteLength > limit)
      ctx.addIssue({
        code: 'too_big',
        type: 'array',
        maximum: limit,
        inclusive: true,
        message: `is over ${limit} bytes`,
      });
  });
}

const label = z.string().min(1).max(MAX_LABEL_CHARS);
const controlId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u);
const icon = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/u);
const reference = z.string().min(1).max(MAX_PATH_CHARS);
const stateLines = z.array(z.string().max(MAX_STATE_LINE_CHARS)).max(MAX_STATE_LINES);
const requestId = z.union([z.string().min(1).max(80), z.number().int().nonnegative()]);
export type ViewRequestId = z.infer<typeof requestId>;

/** The name of a file beside the open one. Never a path: a page is not told where files are. */
export const viewFileNameSchema = z
  .string()
  .min(1)
  .max(MAX_FILE_NAME_CHARS)

  .regex(/^(?!\.{1,2}$)[^/\\\u0000-\u001f]+$/u, 'must be a file name, not a path');

/** A place in the workspace, relative to its folder, with `/` between names. */
export const viewWorkspacePathSchema = z
  .string()
  .min(1)
  .max(MAX_PATH_CHARS)
  .regex(
    /^(?!\/|[A-Za-z]:|(?:.*\/)?\.\.(?:\/|$))[^\\\u0000-\u001f]+$/u,
    'must be a path inside the workspace',
  );

/** What an object says when a page may add nothing to it, and when CLIO may. */
const fromPage = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();
const fromClio = <T extends z.ZodRawShape>(shape: T) => z.object(shape);
const nothing = fromPage({});

/**
 * The file a read or a proposal is about. `artifact` is one CLIO keeps in the opening's
 * scope, by the reference a data function, a tool or an A2UI component gave
 * (`artifact:<id>` or `artifact://<workspace>/<name>@v3`); that is also how an A2UI
 * component's data is read.
 */
export const viewFileTargetSchema = z.discriminatedUnion('kind', [
  fromPage({ kind: z.literal('open') }),
  fromPage({ kind: z.literal('companion'), name: viewFileNameSchema }),
  fromPage({ kind: z.literal('artifact'), uri: reference.regex(/^artifact:/u) }),
]);
export type ViewFileTarget = z.infer<typeof viewFileTargetSchema>;

/** A file as a page knows it. `version` changes when its content does. */
export const viewFileFactsSchema = fromClio({
  name: viewFileNameSchema,
  mimeType: z.string(),
  size: z.number().int().nonnegative(),
  version: z.string().min(1),
});
export type ViewFileFacts = z.infer<typeof viewFileFactsSchema>;

/**
 * CLIO's look, resolved: the MCP Apps style variables (`--color-background-primary`...), and the
 * theme's own tokens as `--clio-<token>`.
 */
const themeSchema = fromClio({
  mode: z.enum(['light', 'dark']),
  variables: z.record(z.string().regex(/^--/u), z.string()),
});

/** What a page may use only when its plugin lists it or the person allowed it. */
export const pageCapabilityValues = [
  /** Live audio, video and data connections (WebRTC), which go to any computer. */
  'live_connections',
  'microphone',
  'camera',
  /** The agent's answer in the conversation, as it is written. */
  'answer',
  /** Its visible thinking, beside the answer. */
  'thinking',
  /** Send what the person said to CLIO as their message, when they stop talking. */
  'send_messages',
  /** Save what the person changes in the page without them pressing Save. */
  'save_changes',
] as const;
export const pageCapabilitySchema = z.enum(pageCapabilityValues);
export type PageCapability = z.infer<typeof pageCapabilitySchema>;

export const viewPlacementValues = ['tab', 'page', 'viewer'] as const;
export const viewPlacementSchema = z.enum(viewPlacementValues);
/** A tab of a conversation, a plugin's own page in the left bar, or a file's viewer. */
export type ViewPlacement = z.infer<typeof viewPlacementSchema>;

export const viewOffReasonValues = [
  /** No conversation: nobody to tell, and no permissions to act under. */
  'no_conversation',
  /** The conversation does not have the plugin, so its tools are not there. */
  'plugin_not_in_conversation',
  /** The view shows no file. */
  'no_file',
  /** The viewer does not declare `edits`. */
  'edits_not_declared',
  /** An earlier version, or a file CLIO may not write. */
  'file_read_only',
  /** A version that was kept, or an attached file: a save makes another of it. */
  'fixed_version',
  /** The page is shown in an exported conversation, or for one: it is a saved copy. */
  'saved_copy',
] as const;
export const viewOffReasonSchema = z.enum(viewOffReasonValues);

/** A request this opening refuses with `off`, so a page can leave its control out. */
export const viewOffSchema = fromClio({ request: z.string(), reason: viewOffReasonSchema });
export type ViewOff = z.infer<typeof viewOffSchema>;

const viewContextSchema = fromClio({
  theme: themeSchema,
  /** The person's CLIO language (BCP 47) and time zone, not the browser's. */
  locale: z.string().min(2),
  timeZone: z.string().min(1),
  view: fromClio({
    plugin: z.string().min(1),
    id: z.string().min(1),
    title: z.string().min(1),
    placement: viewPlacementSchema,
  }),
  /** The open file and the files beside it that match `companions`. Viewers only. */
  file: viewFileFactsSchema.optional(),
  companions: z.array(viewFileFactsSchema).default([]),
  /** What to show first: a place in the file, or an entry of the tab. */
  locator: reference.optional(),
  /** What the page last gave `clio/memory`, after a reload. */
  memory: json(MAX_JSON_BYTES).optional(),
  /** What it last gave with `everywhere`: the person's settings of this view on this device. */
  settings: json(MAX_JSON_BYTES).optional(),
  /** What the page may use beyond sound and video. The person may turn one off. */
  allowed: z.array(pageCapabilitySchema).default([]),
  /** The view covers the conversation too, by `clio/enlarge` or the person's own control. */
  enlarged: z.boolean().default(false),
});
export type ViewContext = z.infer<typeof viewContextSchema>;

const viewErrorSchema = fromClio({
  reason: viewErrorReasonSchema,
  message: z.string(),
  /** What led to it in the plugin, and what to do there: for its author. */
  detail: z.string().optional(),
});

const dataValue = fromClio({
  revision: z.number().int().nonnegative(),
  value: json(MAX_TRANSFER_BYTES),
});
const dataBytes = fromClio({
  revision: z.number().int().nonnegative(),
  bytes: bytes(MAX_TRANSFER_BYTES),
  mimeType: z.string().min(1),
  /** Of bytes that are a part of something larger: where they start, and its size. */
  start: z.number().int().nonnegative().optional(),
  size: z.number().int().nonnegative().optional(),
});

const buttonSchema = fromPage({
  id: controlId,
  label,
  icon,
  /** A toggle's state; absent for a plain button. */
  pressed: z.boolean().optional(),
  disabled: z.boolean().optional(),
});
const modesSchema = fromPage({
  id: controlId,
  label,
  /** The option in use. */
  value: controlId,
  options: z
    .array(fromPage({ id: controlId, label, icon }))
    .min(1)
    .max(MAX_CONTROLS),
});
const menuActionSchema = fromPage({
  id: controlId,
  label,
  icon: icon.optional(),
  checked: z.boolean().optional(),
  disabled: z.boolean().optional(),
});
const exportFormatSchema = fromPage({
  id: controlId,
  label,
  description: z.string().max(MAX_STATE_LINE_CHARS).optional(),
});

const controlsSchema = fromPage({
  buttons: z.array(buttonSchema).max(MAX_CONTROLS).default([]),
  modes: z.array(modesSchema).max(MAX_CONTROLS).default([]),
  menu: z.array(menuActionSchema).max(MAX_CONTROLS).default([]),
  /** Short facts beside the title ("365x720 float32"); `error` marks a failure. */
  facts: z
    .array(fromPage({ text: label, error: z.boolean().optional() }))
    .max(MAX_CONTROLS)
    .default([]),
  /** Formats for the frame's Export to; CLIO asks for the bytes with `clio/export`. */
  exports: z.array(exportFormatSchema).max(MAX_CONTROLS).default([]),
  /** Whether Copy offers the contents; CLIO asks for the text with `clio/contents`. */
  contents: z.boolean().default(false),
  /** What the shown thing is called, when that is not the file's name. */
  title: label.optional(),
  /** The person's edits are not saved: CLIO says so, and asks before the view is closed. */
  unsaved: z.boolean().default(false),
}).superRefine((controls, ctx) => {
  const ids = [...controls.buttons, ...controls.modes, ...controls.menu].map((row) => row.id);
  if (new Set(ids).size !== ids.length)
    ctx.addIssue({ code: 'custom', message: 'control ids must be unique' });
});
export type ViewControls = z.infer<typeof controlsSchema>;

const conversation = z.string().min(1).max(200).optional();
const entityId = z.string().min(1).max(400);

/** What `clio/open` can open in CLIO. */
export const viewOpenTargetSchema = z.discriminatedUnion('kind', [
  fromPage({
    kind: z.literal('file'),
    path: viewWorkspacePathSchema,
    locator: reference.optional(),
    line: z.number().int().positive().optional(),
    page: z.number().int().positive().optional(),
  }),
  fromPage({ kind: z.literal('folder'), path: viewWorkspacePathSchema }),
  fromPage({ kind: z.literal('artifact'), id: entityId }),
  fromPage({ kind: z.literal('call'), id: entityId, conversation }),
  fromPage({ kind: z.literal('run'), id: entityId, conversation }),
  fromPage({ kind: z.literal('task'), id: entityId, conversation }),
  fromPage({ kind: z.literal('question'), id: entityId, conversation }),
  /** With `call`, at that call of it. */
  fromPage({ kind: z.literal('conversation'), id: entityId, call: entityId.optional() }),
]);
export type ViewOpenTarget = z.infer<typeof viewOpenTargetSchema>;

const linkUrl = z
  .string()
  .max(MAX_PATH_CHARS)
  .regex(/^https?:\/\/[^\s/?#@]+(?:[/?#]\S*)?$/iu, 'must be an http or https address');

/** What a proposal changes, in one sentence. */
export const viewSummarySchema = z.string().min(1).max(MAX_STATE_LINE_CHARS);

/** What became of a proposal: a `conflict` waits for the person, the others end it. */
export const viewProposalStateValues = ['conflict', 'saved', 'discarded', 'failed'] as const;
export type ViewProposalState = (typeof viewProposalStateValues)[number];

/** Text the agent wrote: all of a part after `start`, in place of what the page has there. */
const answerPartSchema = fromClio({
  id: z.string().min(1),
  kind: z.enum(['text', 'thinking']),
  start: z.number().int().nonnegative(),
  text: z.string(),
});
/** The newest answer. `ended`: it is whole, or was stopped. */
const answerNowSchema = fromClio({
  id: z.string().min(1),
  parts: z.array(answerPartSchema),
  ended: z.boolean(),
});

/** What became of what the person said to CLIO's dictation. */
export const listenOutcomeValues = [
  'sent',
  /** It waits in the message box. */
  'drafted',
  /** Nothing was heard. */
  'nothing',
  /** The person or the page stopped it. */
  'discarded',
] as const;
export type ListenOutcome = (typeof listenOutcomeValues)[number];

interface ViewMethodSpec {
  from: ViewSide;
  params: z.ZodTypeAny;
  /** A request's result; a notification has none. */
  result?: z.ZodTypeAny;
}

/** Every message of the protocol, by method: who sends it, what it carries, what answers it. */
export const VIEW_METHODS = {
  /** First, always. Anything before its answer is refused with `not_initialized`. */
  'ui/initialize': {
    from: 'page',
    params: fromPage({ protocolVersion: z.string().min(1).max(40) }),
    result: fromClio({
      protocolVersion: z.string(),
      hostInfo: fromClio({ name: z.string(), version: z.string() }),
      hostContext: viewContextSchema,
      off: z.array(viewOffSchema),
    }),
  },
  /** The page has drawn; CLIO takes its loading state away. */
  'ui/notifications/initialized': { from: 'page', params: nothing },
  /**
   * Ends what a request began: a running call, a followed data function (also after its
   * first answer), a proposal nobody has saved.
   */
  'notifications/cancelled': { from: 'page', params: fromPage({ requestId }) },
  /** One of the plugin's data functions. With `follow`, `clio/data/changed` comes after. */
  'clio/data': {
    from: 'page',
    params: fromPage({
      name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_-]{0,63}$/u),
      args: jsonObject.default({}),
      follow: z.boolean().default(false),
      /** With a token, `notifications/progress` tells what CLIO gets ready before it runs. */
      _meta: fromPage({ progressToken: requestId }).optional(),
    }),
    result: z.union([dataValue, dataBytes]),
  },
  /** `length` bytes from `start`, fewer at the end of the file. */
  'clio/file/read': {
    from: 'page',
    params: fromPage({
      target: viewFileTargetSchema,
      start: z.number().int().nonnegative(),
      length: z.number().int().positive().max(MAX_TRANSFER_BYTES),
      /** Refused with `file_changed` when the file is no longer this version. */
      version: z.string().min(1).max(200).optional(),
    }),
    result: fromClio({
      bytes: bytes(MAX_TRANSFER_BYTES),
      size: z.number().int().nonnegative(),
      version: z.string().min(1),
      mimeType: z.string(),
    }),
  },
  /**
   * Edited versions, offered to the person's Save. A newer proposal takes the place of one
   * nobody has saved. `clio/file/proposal` says what became of it.
   */
  'clio/file/propose': {
    from: 'page',
    params: fromPage({
      files: z
        .array(
          fromPage({
            target: viewFileTargetSchema,
            bytes: bytes(MAX_PROPOSAL_BYTES),
            /** The version that was edited; without it, the one the page read last. */
            version: z.string().min(1).max(200).optional(),
          }),
        )
        .min(1)
        .max(MAX_PROPOSAL_FILES),
      /** One sentence for the person and the agent: what changed. */
      summary: viewSummarySchema,
    }).superRefine(({ files }, ctx) => {
      const total = files.reduce((sum, file) => sum + file.bytes.byteLength, 0);
      if (total > MAX_PROPOSAL_BYTES)
        ctx.addIssue({
          code: 'too_big',
          type: 'array',
          maximum: MAX_PROPOSAL_BYTES,
          inclusive: true,
          message: `is over ${MAX_PROPOSAL_BYTES} bytes together`,
        });
      const targets = new Set(files.map((file) => JSON.stringify(file.target)));
      if (targets.size !== files.length)
        ctx.addIssue({ code: 'custom', message: 'a file may be proposed once' });
    }),
    result: fromClio({ proposal: z.string().min(1) }),
  },
  /**
   * The person's edits of one file, saved by the page itself (`save_changes`). It is written only
   * while the file is still `version`: for another, `file_changed` says so, and the page puts the
   * edits into the newer one and saves again.
   */
  'clio/file/save': {
    from: 'page',
    params: fromPage({
      target: viewFileTargetSchema,
      /** The version that was edited; empty for a companion the page found none of. */
      version: z.string().max(200),
      bytes: bytes(MAX_PROPOSAL_BYTES),
      /** One sentence for the agent: what changed. */
      summary: viewSummarySchema,
    }),
    /** The file as it is now: what the page edits next is this version. */
    result: fromClio({ file: viewFileFactsSchema }),
  },
  /** One of the plugin's own tools. `isError` is the tool's own failure, not a refusal. */
  'tools/call': {
    from: 'page',
    params: fromPage({
      name: z.string().min(1).max(128),
      arguments: jsonObject.default({}),
      /** With a token, `notifications/progress` carries it. */
      _meta: fromPage({ progressToken: requestId }).optional(),
    }),
    result: fromClio({
      content: z.array(z.object({ type: z.string() }).passthrough()),
      structuredContent: z.record(z.unknown()).optional(),
      isError: z.boolean().optional(),
    }),
  },
  /** The whole set each time. CLIO draws it and reports clicks with `clio/control`. */
  'clio/controls': { from: 'page', params: controlsSchema, result: nothing },
  /** What is on screen, as lines the agent reads. The whole state each time. */
  'clio/state': { from: 'page', params: fromPage({ lines: stateLines }), result: nothing },
  /** What the person selected, offered as Add to message; `null` when nothing is. */
  'clio/selection': {
    from: 'page',
    params: fromPage({
      selection: fromPage({
        label,
        /** Where it is in the file or tab, for `clio/focus` to return to. */
        locator: reference.optional(),
        text: z.string().max(MAX_TEXT_CHARS),
      }).nullable(),
    }),
    result: nothing,
  },
  /**
   * View settings CLIO hands back in `hostContext.memory` after a reload: of this file or tab,
   * while the app runs. With `everywhere` they are for every file and conversation the view is
   * opened with on this device, kept there, and come back in `hostContext.settings`.
   */
  'clio/memory': {
    from: 'page',
    params: fromPage({ value: json(MAX_JSON_BYTES), everywhere: z.boolean().default(false) }),
    result: nothing,
  },
  'clio/open': {
    from: 'page',
    params: fromPage({ target: viewOpenTargetSchema }),
    result: nothing,
  },
  /** Text for the message box. Only the person sends it. */
  'clio/draft': {
    from: 'page',
    params: fromPage({ text: z.string().min(1).max(MAX_TEXT_CHARS) }),
    result: nothing,
  },
  /** CLIO shows the address and waits for the person's click. */
  'clio/link': {
    from: 'page',
    params: fromPage({ url: linkUrl }),
    result: fromClio({ opened: z.boolean() }),
  },
  /**
   * Cover the conversation with the view, or go back beside it: the canvas's own control, which
   * the person undoes with the same button or Escape.
   */
  'clio/enlarge': {
    from: 'page',
    params: fromPage({ enlarged: z.boolean() }),
    result: fromClio({ enlarged: z.boolean() }),
  },
  /**
   * Something the page needs. The person is asked when nobody said that it may. A yes to
   * `live_connections` loads the page again.
   */
  'clio/allow': {
    from: 'page',
    params: fromPage({ capability: pageCapabilitySchema }),
    result: fromClio({ allowed: z.boolean() }),
  },
  /**
   * The agent's answer in the view's conversation, as it is written, and with `thinking` its
   * visible thinking. Never what it asks of its tools, or what they return. What comes after
   * follows as `clio/answer/changed`, until the page cancels the request.
   */
  'clio/answer': {
    from: 'page',
    params: fromPage({ thinking: z.boolean().default(false) }),
    /** The newest answer as it is now; null: the agent has not answered yet. */
    result: fromClio({ answer: answerNowSchema.nullable() }),
  },
  /**
   * CLIO's own dictation, for the person to talk in place of typing. The page never has the
   * microphone or the words: they go in the message box, and are sent when the page may
   * (`send_messages`). `start` is answered once it is over; with `untilPause` that is when the
   * person stops talking.
   */
  'clio/listen': {
    from: 'page',
    params: fromPage({
      action: z.enum(['start', 'finish', 'discard']).default('start'),
      untilPause: z.boolean().default(true),
    }),
    /** Null for `finish` and `discard`: the `start` request has the outcome. */
    result: fromClio({ outcome: z.enum(listenOutcomeValues).nullable() }),
  },
  /**
   * The person's microphone or camera, which CLIO opens: a browser gives neither to a page
   * without an origin. What it gives follows as `clio/media/data`, until the page cancels the
   * request or `clio/media/ended` comes.
   */
  'clio/media': {
    from: 'page',
    params: fromPage({ kind: z.enum(['microphone', 'camera']) }),
    /** Single-channel 32-bit float samples at `rate` a second, or JPEG pictures of this size. */
    result: fromClio({
      mimeType: z.string().min(1),
      rate: z.number().int().positive().optional(),
      width: z.number().int().positive().optional(),
      height: z.number().int().positive().optional(),
    }),
  },
  /**
   * An action of an A2UI component the page shows (the kit's renderer sends it). One meant
   * for the agent becomes a draft: a page never sends a message.
   */
  'clio/a2ui/action': {
    from: 'page',
    params: fromPage({
      catalogId: z.string().min(1).max(MAX_PATH_CHARS),
      /** The A2UI client message, as `a2ui/` defines it: `{version, action}`. */
      message: jsonObject,
    }),
    /** The reply of an action on any surface (`a2uiActionReplySchema`). */
    result: z.object({ status: z.string() }).passthrough(),
  },
  /** The page cannot show this file. CLIO opens the next viewer that fits, with the reason. */
  'clio/unsupported': {
    from: 'page',
    params: fromPage({ message: z.string().min(1).max(MAX_STATE_LINE_CHARS) }),
    result: nothing,
  },

  /**
   * The person pressed Escape in the page: the keyboard goes back to CLIO. A page's other keys
   * stay its own; CLIO's shortcuts do not work while it has the keyboard.
   */
  'clio/leave': { from: 'page', params: nothing },

  /** The theme, language, time zone or what the page may use changed: the new values, whole. */
  'ui/notifications/host-context-changed': {
    from: 'clio',
    params: viewContextSchema
      .pick({ theme: true, locale: true, timeZone: true, allowed: true, enlarged: true })
      .partial(),
  },
  'notifications/progress': {
    from: 'clio',
    params: fromClio({
      progressToken: requestId,
      progress: z.number(),
      total: z.number().optional(),
      message: z.string().optional(),
    }),
  },
  /** A followed function's new result, or why following it ended. */
  'clio/data/changed': {
    from: 'clio',
    params: z.union([
      dataValue.extend({ request: requestId }),
      dataBytes.extend({ request: requestId }),
      fromClio({ request: requestId, error: viewErrorSchema }),
    ]),
  },
  /** What was written since. Another `id` is a new answer. */
  'clio/answer/changed': {
    from: 'clio',
    params: answerNowSchema.extend({ request: requestId }),
  },
  /** The next samples of a microphone, or the next picture of a camera. */
  'clio/media/data': {
    from: 'clio',
    params: fromClio({ request: requestId, bytes: bytes(MAX_MEDIA_BYTES) }),
  },
  /** The microphone or camera is off: the person turned it off, or it went. */
  'clio/media/ended': { from: 'clio', params: fromClio({ request: requestId }) },
  /** The open file or a companion changed, was added or removed: all of them as they are now. */
  'clio/file/changed': {
    from: 'clio',
    params: fromClio({
      file: viewFileFactsSchema,
      companions: z.array(viewFileFactsSchema),
    }),
  },
  /**
   * `conflict`: a file changed underneath and the person is choosing. The others end it.
   * `saved` lists the files written, with their new versions.
   */
  'clio/file/proposal': {
    from: 'clio',
    params: fromClio({
      proposal: z.string().min(1),
      state: z.enum(viewProposalStateValues),
      files: z.array(viewFileFactsSchema).default([]),
      message: z.string().default(''),
    }),
  },
  /** The person used a control: a button or menu action by id, a mode group with its option. */
  'clio/control': {
    from: 'clio',
    params: fromClio({ id: controlId, value: controlId.optional() }),
  },
  /** Something in CLIO links to an entry or a place of this view. */
  'clio/focus': {
    from: 'clio',
    params: fromClio({ locator: reference }),
    result: fromPage({ found: z.boolean() }),
  },
  /** A picture of what the page shows, answered after drawing. */
  'clio/look': {
    from: 'clio',
    params: fromClio({
      /** The longest side of the picture, in pixels. */
      maxSide: z.number().int().positive(),
      /** The screen's device pixel ratio. */
      scale: z.number().positive(),
    }),
    result: fromPage({
      /** A PNG. */
      image: bytes(MAX_LOOK_BYTES),
      /** The page's size on screen, in CSS pixels, and the picture's scale to it. */
      width: z.number().positive(),
      height: z.number().positive(),
      scale: z.number().positive(),
      /** What the picture leaves out, and why. */
      skipped: z
        .array(
          fromPage({
            what: label,
            reason: label,
            count: z.number().int().positive().optional(),
          }),
        )
        .max(MAX_STATE_LINES)
        .default([]),
      /** The view state at that moment, as `clio/state` gives it. */
      lines: stateLines.default([]),
    }),
  },
  /** The person chose a format the page declared in `clio/controls`. */
  'clio/export': {
    from: 'clio',
    params: fromClio({ id: controlId }),
    result: fromPage({
      name: viewFileNameSchema,
      mimeType: z.string().min(1).max(200),
      bytes: bytes(MAX_PROPOSAL_BYTES),
    }),
  },
  /** The person chose Copy: the contents as text. */
  'clio/contents': {
    from: 'clio',
    params: fromClio({}),
    result: fromPage({ text: z.string().max(MAX_CONTENTS_CHARS) }),
  },
} as const satisfies Record<string, ViewMethodSpec>;

export type ViewMethod = keyof typeof VIEW_METHODS;
export type ViewRequestMethod = {
  [M in ViewMethod]: (typeof VIEW_METHODS)[M] extends { result: z.ZodTypeAny } ? M : never;
}[ViewMethod];
/** The methods one side sends. */
export type ViewMethodFrom<S extends ViewSide> = {
  [M in ViewMethod]: (typeof VIEW_METHODS)[M]['from'] extends S ? M : never;
}[ViewMethod];

export type ViewParams<M extends ViewMethod> = z.infer<(typeof VIEW_METHODS)[M]['params']>;
/** What a sender writes: fields with a default may be left out. */
export type ViewParamsInput<M extends ViewMethod> = z.input<(typeof VIEW_METHODS)[M]['params']>;
export type ViewResult<M extends ViewRequestMethod> = z.infer<(typeof VIEW_METHODS)[M]['result']>;

export type ViewErrorBody = {
  code: number;
  message: string;
  data: { reason: ViewErrorReason; detail?: string };
};

/** One decoded message from `S`. */
export type ViewMessage<S extends ViewSide = ViewSide> =
  | {
      [M in ViewMethodFrom<S>]: M extends ViewRequestMethod
        ? { kind: 'request'; id: ViewRequestId; method: M; params: ViewParams<M> }
        : { kind: 'notification'; method: M; params: ViewParams<M> };
    }[ViewMethodFrom<S>]
  /** The answer to a request the reader sent: decode it with {@link decodeViewResult}. */
  | { kind: 'result'; id: ViewRequestId; result: unknown }
  | { kind: 'error'; id: ViewRequestId; reason: ViewErrorReason; message: string };

function refusal(what: string, error: z.ZodError): ViewProtocolError {
  const reason = error.issues.every((issue) => issue.code === 'too_big')
    ? 'too_large'
    : 'invalid_request';
  const issue = error.issues[0]!;
  const where = issue.path.length ? `${issue.path.join('.')}: ` : '';
  return new ViewProtocolError(reason, `${what}: ${where}${issue.message}`);
}

const envelopeSchema = z
  .object({
    jsonrpc: z.literal('2.0'),
    id: requestId.optional(),
    method: z.string().optional(),
    params: z.unknown(),
    result: z.unknown(),
    error: z
      .object({
        code: z.number(),
        message: z.string(),
        data: z.object({ reason: viewErrorReasonSchema }),
      })
      .strict()
      .optional(),
  })
  .strict();

/**
 * Decodes one message sent by `from`.
 *
 * @throws {@link ViewProtocolError} with `unknown_method`, `too_large` or `invalid_request`.
 */
export function decodeViewMessage<S extends ViewSide>(from: S, value: unknown): ViewMessage<S> {
  const envelope = envelopeSchema.safeParse(value);
  if (!envelope.success) throw refusal('message', envelope.error);
  const { id, method, params, result, error } = envelope.data;
  if (method === undefined) {
    if (id === undefined || (result === undefined) === (error === undefined))
      throw new ViewProtocolError('invalid_request', 'message: is no request, result or error');
    return error
      ? { kind: 'error', id, reason: error.data.reason, message: error.message }
      : { kind: 'result', id, result };
  }
  if (result !== undefined || error !== undefined)
    throw new ViewProtocolError('invalid_request', 'message: is both a request and an answer');
  const spec: ViewMethodSpec | undefined = Object.hasOwn(VIEW_METHODS, method)
    ? VIEW_METHODS[method as ViewMethod]
    : undefined;
  if (spec?.from !== from)
    throw new ViewProtocolError('unknown_method', `${method}: is not a method the ${from} sends`);
  if ((spec.result === undefined) !== (id === undefined))
    throw new ViewProtocolError(
      'invalid_request',
      spec.result ? `${method}: needs an id` : `${method}: takes no id`,
    );
  const decoded = spec.params.safeParse(params ?? {});
  if (!decoded.success) throw refusal(method, decoded.error);
  return (
    id === undefined
      ? { kind: 'notification', method, params: decoded.data }
      : { kind: 'request', id, method, params: decoded.data }
  ) as ViewMessage<S>;
}

/**
 * Decodes the result of a request, which the reader sent and remembers by id.
 *
 * @throws {@link ViewProtocolError} with `too_large` or `invalid_request`.
 */
export function decodeViewResult<M extends ViewRequestMethod>(
  method: M,
  result: unknown,
): ViewResult<M> {
  const decoded = VIEW_METHODS[method].result.safeParse(result);
  if (!decoded.success) throw refusal(`${method} result`, decoded.error);
  return decoded.data as ViewResult<M>;
}

/** The error answer to a request. */
export function viewError(
  id: ViewRequestId,
  reason: ViewErrorReason,
  message: string,
  detail?: string,
) {
  const data = detail ? { reason, detail } : { reason };
  const error: ViewErrorBody = { code: viewErrorCode(reason), message, data };
  return { jsonrpc: '2.0' as const, id, error };
}

/**
 * The buffers a message carries, for `postMessage`'s transfer list. Transferring moves
 * them without a copy, so each hop (CLIO, the outer document, the page) passes the list on.
 */
export function viewMessageTransfers(message: unknown): ArrayBuffer[] {
  const found = new Set<ArrayBuffer>();
  const visit = (value: unknown): void => {
    if (value instanceof ArrayBuffer) found.add(value);
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === 'object') Object.values(value).forEach(visit);
  };
  visit(message);
  return [...found];
}

/**
 * How CLIO and the outer document of a view hand each other the page's messages. The page
 * itself sends and receives bare messages: the outer document knows it by `event.source`.
 * Both sides drop an envelope that names another opening.
 */
export const viewFrameEnvelopeSchema = z
  .object({ opening: z.string().min(1), message: z.object({}).passthrough() })
  .strict();
