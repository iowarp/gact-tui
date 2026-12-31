import type {
  JsonValue,
  ListenOutcome,
  PageCapability,
  ViewContext,
  ViewControls,
  ViewErrorReason,
  ViewFileFacts,
  ViewFileTarget,
  ViewMethodFrom,
  ViewOpenTarget,
  ViewParams,
  ViewParamsInput,
  ViewProposalState,
  ViewRequestId,
  ViewRequestMethod,
  ViewResult,
} from '@clio/core/v3';
import { Answers, type Answer } from './answer.js';
import { ClioMedia, onLiveConnection } from './media.js';
import { drawView, type ViewPicture } from './picture.js';
import { applyTheme } from './theme.js';

/**
 * The page's side of a view: what a plugin's page asks of CLIO and what CLIO asks of it. A
 * page has no origin, storage or token, so all of it goes through messages to its parent
 * (gact-tui `packages/core/src/v3/view-protocol.ts` has every message and its limits).
 *
 * ```html
 * <link rel="stylesheet" href="@clio/view-kit.css" />
 * <script type="module" src="crystal.js"></script>
 * ```
 * ```js
 * import { connect } from './@clio/view-kit.js';
 * const view = await connect({ control: ({ id }) => { if (id === 'reset') reset(); } });
 * draw(await view.readAll());
 * await view.controls({ buttons: [{ id: 'reset', label: 'Reset view', icon: 'rotate-ccw' }] });
 * view.ready();
 * ```
 */

/**
 * The protocol this kit speaks (`VIEW_PROTOCOL_VERSION`). The kit comes with the server and the
 * app from somewhere else, so this version is what the two agree on.
 */
export const PROTOCOL_VERSION = '1';

/** What became of edited files. A `conflict` waits for the person; the others end it. */
export const ProposalState = {
  /** A file changed after the page read it, and the person chooses which version to keep. */
  conflict: 'conflict',
  /** Saved. With Keep both, a file has the name the edited version was given. */
  saved: 'saved',
  /** The person did not save them, or newer ones took their place. */
  discarded: 'discarded',
  /** CLIO has them no more: the message says why. Offer them again. */
  failed: 'failed',
} as const satisfies { [S in ViewProposalState]: S };

/** What came of a proposal in the end. */
export type ProposalOutcome = ViewParams<'clio/file/proposal'>;

/** An edited file. */
export interface EditedFile {
  /** Which file: the open one unless you say another. */
  target?: ViewFileTarget;
  /** All of it, as it is to be. */
  bytes: ArrayBuffer;
  /** The version you edited, unless it is the one `read` or `readAll` gave last. */
  version?: string;
}

/** CLIO refused a request or could not answer it. `reason` is for code, the message for a person. */
export class ViewRequestError extends Error {
  public constructor(
    public readonly reason: ViewErrorReason,
    message: string,
  ) {
    super(message);
    this.name = 'ViewRequestError';
  }
}

type Awaitable<T> = T | Promise<T>;

/**
 * What a data function gave: a value, or bytes with their media type. Bytes that are a part of
 * something larger say where they start in it, and its size.
 */
export type DataResult<T = JsonValue> =
  | { revision: number; value: T; bytes?: undefined; mimeType?: undefined }
  | {
      revision: number;
      value?: undefined;
      bytes: ArrayBuffer;
      mimeType: string;
      start?: number;
      size?: number;
    };

/** What CLIO asks or tells the page. Each is optional; `connect` takes them all at once. */
export interface ViewHandlers {
  /** The person used a control of `controls`: a mode group comes with the option as `value`. */
  control?: (used: ViewParams<'clio/control'>) => Awaitable<void>;
  /** Show the entry or place at `locator`. Answer `false` when there is none. */
  focus?: (locator: string) => Awaitable<boolean>;
  /**
   * Draw what is on screen and answer a picture of it, for the agent and for comments. Without
   * it the kit draws the page itself; a page with a WebGL canvas should draw its scene and then
   * call `drawView` in the same task.
   */
  look?: (asked: ViewParams<'clio/look'>) => Awaitable<ViewPicture>;
  /** The bytes of a format declared in `controls.exports`. */
  export?: (id: string) => Awaitable<{ name: string; mimeType: string; bytes: ArrayBuffer }>;
  /** The contents as text, for Copy, when `controls.contents` is set. */
  contents?: () => Awaitable<string>;
  /** The open file or a companion is another now; `view.file` and `view.companions` are too. */
  fileChanged?: (file: ViewFileFacts, companions: readonly ViewFileFacts[]) => void;
  /** What a proposal has come to, `conflict` included: `propose` answers the end alone. */
  proposal?: (outcome: ProposalOutcome) => void;
  /** The theme, language, time zone, `allowed` or `enlarged` changed. The kit has applied it already. */
  context?: (context: Readonly<ViewContext>) => void;
}

export interface CallOptions {
  /** Aborting it cancels the request. */
  signal?: AbortSignal;
}

export interface ProgressOptions extends CallOptions {
  /** Hears how far the work is. */
  progress?: (at: ViewParams<'notifications/progress'>) => void;
}

export interface ReadOptions extends CallOptions {
  /** Which file: the open one unless you say another. */
  target?: ViewFileTarget;
  /** Fail with `file_changed` when the file is no longer this version. */
  version?: string;
}

/** A connected view. */
export interface View {
  /** The theme, language, time zone, the view, the place to show first, `memory`, `settings`. */
  readonly context: Readonly<ViewContext>;
  /** The open file, in a viewer. */
  readonly file: ViewFileFacts | undefined;
  readonly companions: readonly ViewFileFacts[];
  /** Whether this opening answers a request, so that its control can be left out if not. */
  offers(request: ViewMethodFrom<'page'>): boolean;
  /** The page has drawn: CLIO takes its loading state away. */
  ready(): void;

  /**
   * One of the plugin's data functions, once. Aborting `options.signal` stops it. `progress` hears
   * in words what CLIO gets ready before it runs: the first use installs the plugin's packages,
   * which can take minutes.
   */
  data<T = JsonValue>(name: string, args?: Args, options?: ProgressOptions): Promise<DataResult<T>>;
  /**
   * The function's result now, and again when something it read is another. Answers a function
   * that stops it.
   * `failed` is told when following cannot start or ends by itself.
   */
  follow<T = JsonValue>(
    name: string,
    args: Args,
    changed: (result: DataResult<T>) => void,
    failed?: (error: ViewRequestError) => void,
  ): () => void;

  /** `length` bytes from `start`, fewer at the end of the file. At most 64 MiB. */
  read(start: number, length: number, options?: ReadOptions): Promise<ViewResult<'clio/file/read'>>;
  /** The whole file, read in pieces of one version. For files that fit in memory. */
  readAll(options?: ReadOptions): Promise<ArrayBuffer>;
  /**
   * Offer edited files to the person's Save, with one sentence that says what changed. CLIO shows
   * the change above the page, and nothing is written before the click. Answers once it is over:
   * check `state` for `ProposalState.saved`. A newer proposal takes the place of one that waits,
   * and aborting `options.signal` withdraws it. A file that cannot be saved is thrown (`refused`,
   * with why). Check `offers('clio/file/propose')` first: it is off for a file that is read-only.
   */
  propose(files: EditedFile[], summary: string, options?: CallOptions): Promise<ProposalOutcome>;

  /**
   * Run a tool of the plugin, when the person uses the page. It goes where the agent's calls go:
   * the person may be asked first, and it is kept in the conversation. `isError` is the tool's
   * own failure, with its text in `content`; a refusal is thrown (`refused`). Check
   * `offers('tools/call')` first: without a conversation there are no tools.
   */
  callTool(
    name: string,
    args?: Args,
    options?: ProgressOptions,
  ): Promise<ViewResult<'tools/call'>>;

  /**
   * The buttons, modes, menu, facts and formats of CLIO's frame. The whole set each time. With
   * `unsaved`, the person has edits that are not saved: the frame says so, and CLIO asks before
   * the view is closed.
   */
  controls(controls: Partial<ViewControls>): Promise<void>;
  /** What is on screen, as lines the agent reads. */
  state(lines: string[]): Promise<void>;
  /** What the person selected, offered as Add to message; `null` for nothing. */
  selection(selection: ViewParams<'clio/selection'>['selection']): Promise<void>;
  /**
   * Settings to get back in `context.memory` after a reload: of this file or tab, while CLIO is
   * open. With `everywhere`, such as for a color map, they are for every file the view opens on
   * this device, stay there, and come back in `context.settings`.
   */
  remember(value: JsonValue, options?: { everywhere?: boolean }): Promise<void>;
  /** Open something of CLIO's. */
  open(target: ViewOpenTarget): Promise<void>;
  /**
   * Whether the page may use something its plugin does not list in `capabilities`: the person is
   * asked when nobody said. Not needed for sound and video, which every page may play. A yes to
   * `live_connections` loads the page again. What it may use already is in `context.allowed`.
   */
  allow(capability: PageCapability, options?: CallOptions): Promise<boolean>;
  /**
   * The person's microphone or camera, as a stream to play, record or send. CLIO opens it, since
   * a browser gives neither to a page, and shows above the view that it is on. The person can turn
   * it off there: its track then ends. Stop the track when you are done. The page's own
   * `navigator.mediaDevices.getUserMedia` answers with the same, for a library that calls it.
   *
   * @throws {ViewRequestError} `refused` when the person or their computer says no, `not_found`
   *   when there is none.
   */
  media(kind: 'microphone' | 'camera', options?: CallOptions): Promise<MediaStream>;
  /**
   * Cover the conversation with the view (`true`) or go back beside it (`false`), while the
   * person looks at it. They can always undo it, with the canvas's button or Escape;
   * `context.enlarged` says how it is, and the `context` handler hears of each change. Answers
   * how the view is now.
   */
  enlarge(enlarged: boolean): Promise<boolean>;
  /**
   * What the agent answers in the conversation, as it writes it: `changed` has the newest answer
   * now, when there is one, and each time it grows. With `thinking`, its visible thinking too.
   * Never its tool calls: a data function has those (`host.calls`). Answers a function that stops
   * it. The person is asked when the plugin lists neither `answer` nor `thinking`.
   */
  followAnswer(
    changed: (answer: Answer) => void,
    options?: { thinking?: boolean; failed?: (error: ViewRequestError) => void },
  ): () => void;
  /**
   * Have CLIO listen, with its own dictation, for the person to talk in place of typing. CLIO
   * shows that it listens and the person can stop it; the page has neither the microphone nor the
   * words. They go in the message box, and are sent when the plugin lists `send_messages` and the
   * person has not turned that off. Answers what became of them, once it is over: by itself when
   * they stop talking, unless `untilPause` is false, or with `stopListening`. Aborting
   * `options.signal` drops what was said. `talkButton` makes a button of it.
   */
  listen(options?: CallOptions & { untilPause?: boolean }): Promise<ListenOutcome>;
  /** The person has said it: take the words, or with `discard` drop them. */
  stopListening(options?: { discard?: boolean }): Promise<void>;
  /** Put text in the message box. Only the person sends it. */
  draft(text: string): Promise<void>;
  /** Show the person an address to open. `false`: they did not. */
  link(url: string): Promise<boolean>;
  /** Say that this file cannot be shown here. CLIO opens the next viewer that fits. */
  unsupported(message: string): Promise<void>;
  /** Any request of the protocol, for what has no method above. */
  request<M extends ViewRequestMethod & ViewMethodFrom<'page'>>(
    method: M,
    params: ViewParamsInput<M>,
    options?: CallOptions,
  ): Promise<ViewResult<M>>;
}

type Args = { [name: string]: JsonValue };

interface Waiting {
  resolve: (result: never) => void;
  reject: (error: ViewRequestError) => void;
}

interface Follower {
  changed: (result: DataResult<never>) => void;
  failed: ((error: ViewRequestError) => void) | undefined;
}

type Incoming = {
  jsonrpc?: unknown;
  id?: ViewRequestId;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { message: string; data?: { reason?: ViewErrorReason } };
};

/** One piece of `readAll`. The desktop app holds a whole piece in memory a few times over. */
const PIECE_BYTES = 8 * 1024 * 1024;

const buffersOf = (value: unknown): ArrayBuffer[] => {
  if (value instanceof ArrayBuffer) return [value];
  if (Array.isArray(value)) return value.flatMap(buffersOf);
  if (value && typeof value === 'object') return Object.values(value).flatMap(buffersOf);
  return [];
};

const errorCode = (reason: ViewErrorReason): number =>
  reason === 'unknown_method' ? -32601 : reason === 'invalid_request' ? -32602 : -32000;

/**
 * Connect the page to CLIO: agree on the protocol, apply CLIO's look, and answer what CLIO
 * asks with `handlers`. Call it once, first.
 *
 * @throws {ViewRequestError} `unavailable` when the page is not shown by CLIO, and
 *   `protocol_version_unsupported` when the app is too old or too new for this kit.
 */
export async function connect(handlers: ViewHandlers = {}): Promise<View> {
  const host = window.parent;
  if (host === window)
    throw new ViewRequestError('unavailable', 'Open this page as a view of its plugin in CLIO.');

  const waiting = new Map<ViewRequestId, Waiting>();
  const followers = new Map<ViewRequestId, Follower>();
  const proposed = new Map<string, (outcome: ProposalOutcome) => void>();
  const progress = new Map<ViewRequestId, (at: ViewParams<'notifications/progress'>) => void>();
  let next = 1;
  let context: ViewContext;
  let file: ViewFileFacts | undefined;
  let companions: readonly ViewFileFacts[] = [];
  let off = new Set<string>();
  let shown: string[] = [];

  const post = (message: object) =>
    host.postMessage({ jsonrpc: '2.0', ...message }, '*', buffersOf(message));
  const tell = (method: ViewMethodFrom<'page'>, params: object = {}) => post({ method, params });

  const send = <T>(method: string, params: object, { signal }: CallOptions = {}) => {
    const id = next++;
    const answer = new Promise<T>((resolve, reject) => {
      const cancel = () => {
        if (!waiting.delete(id)) return;
        tell('notifications/cancelled', { requestId: id });
        reject(new ViewRequestError('cancelled', `${method} was cancelled.`));
      };
      if (signal?.aborted) {
        reject(new ViewRequestError('cancelled', `${method} was cancelled.`));
        return;
      }
      const settled = () => signal?.removeEventListener('abort', cancel);
      signal?.addEventListener('abort', cancel, { once: true });
      waiting.set(id, {
        resolve: (result) => (settled(), resolve(result)),
        reject: (error) => (settled(), reject(error)),
      });
      post({ id, method, params });
    });
    return { id, answer };
  };
  /** Send a request whose progress `options.progress` hears until it is answered. */
  const hearing = <T>(
    { progress: heard, ...options }: ProgressOptions,
    begin: (meta: object, call: CallOptions) => { answer: Promise<T> },
  ): Promise<T> => {
    if (!heard) return begin({}, options).answer;
    const token = next++;
    progress.set(token, heard);
    return begin({ _meta: { progressToken: token } }, options).answer.finally(() =>
      progress.delete(token),
    );
  };
  const media = new ClioMedia(
    (kind, options) => send<ViewResult<'clio/media'>>('clio/media', { kind }, options),
    (requestId) => tell('notifications/cancelled', { requestId }),
  );
  const answers = new Map<ViewRequestId, Answers>();
  const done = (method: string, params: object) =>
    send<object>(method, params).answer.then(() => undefined);

  const picture = async (asked: ViewParams<'clio/look'>) => {
    const {
      image,
      width,
      height,
      scale,
      skipped = [],
    } = await (handlers.look ? handlers.look(asked) : drawView(document.body, asked));
    return { image, width, height, scale, skipped, lines: shown };
  };
  const requests: Record<string, (params: never) => Awaitable<object>> = {
    'clio/focus': async ({ locator }: ViewParams<'clio/focus'>) => ({
      found: (await handlers.focus?.(locator)) ?? false,
    }),
    'clio/look': picture,
    'clio/export': async ({ id }: ViewParams<'clio/export'>) => {
      if (!handlers.export) throw new ViewRequestError('not_found', `This view exports no ${id}.`);
      const { name, mimeType, bytes } = await handlers.export(id);
      return { name, mimeType, bytes };
    },
    'clio/contents': async () => {
      if (!handlers.contents)
        throw new ViewRequestError('not_found', 'This view has no contents to copy.');
      return { text: await handlers.contents() };
    },
  };
  const told: Record<string, (params: never) => void> = {
    'clio/control': (used: ViewParams<'clio/control'>) => void handlers.control?.(used),
    'clio/data/changed': ({ request, ...row }: ViewParams<'clio/data/changed'>) => {
      const follower = followers.get(request);
      if (!follower) return;
      if (!('error' in row)) {
        follower.changed(row as DataResult<never>);
        return;
      }
      followers.delete(request);
      follower.failed?.(new ViewRequestError(row.error.reason, row.error.message));
    },
    'clio/answer/changed': ({ request, ...now }: ViewParams<'clio/answer/changed'>) =>
      answers.get(request)?.take(now),
    'clio/media/data': ({ request, bytes }: ViewParams<'clio/media/data'>) =>
      media.data(request, bytes),
    'clio/media/ended': ({ request }: ViewParams<'clio/media/ended'>) => media.ended(request),
    'clio/file/changed': (now: ViewParams<'clio/file/changed'>) => {
      ({ file, companions } = now);
      handlers.fileChanged?.(now.file, now.companions);
    },
    'clio/file/proposal': (outcome: ProposalOutcome) => {
      handlers.proposal?.(outcome);
      if (outcome.state === ProposalState.conflict) return;
      proposed.get(outcome.proposal)?.(outcome);
      proposed.delete(outcome.proposal);
    },
    'notifications/progress': (at: ViewParams<'notifications/progress'>) =>
      progress.get(at.progressToken)?.(at),
    'ui/notifications/host-context-changed': (
      changed: ViewParams<'ui/notifications/host-context-changed'>,
    ) => {
      context = { ...context, ...changed };
      applyTheme(context);
      handlers.context?.(context);
    },
  };

  const answer = async (id: ViewRequestId, method: string, params: unknown) => {
    try {
      const handler = requests[method];
      if (!handler) throw new ViewRequestError('unknown_method', `This kit has no ${method}.`);
      post({ id, result: await handler(params as never) });
    } catch (error) {
      const reason = error instanceof ViewRequestError ? error.reason : 'plugin_failed';
      const message = error instanceof Error ? error.message : String(error);
      post({ id, error: { code: errorCode(reason), message, data: { reason } } });
    }
  };

  window.addEventListener('message', ({ source, data }: MessageEvent<Incoming | null>) => {
    if (source !== host || data?.jsonrpc !== '2.0') return;
    const { id, method, params, result, error } = data;
    if (method !== undefined) {
      if (id === undefined) told[method]?.((params ?? {}) as never);
      else void answer(id, method, params ?? {});
      return;
    }
    const request = id === undefined ? undefined : waiting.get(id);
    if (!request) return;
    waiting.delete(id!);
    if (error)
      request.reject(new ViewRequestError(error.data?.reason ?? 'plugin_failed', error.message));
    else request.resolve(result as never);
  });
  // The page has the keyboard to itself. Escape gives it back to CLIO, unless the page used it.
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing) tell('clio/leave');
  });

  const started = await send<ViewResult<'ui/initialize'>>('ui/initialize', {
    protocolVersion: PROTOCOL_VERSION,
  }).answer;
  context = started.hostContext;
  file = context.file;
  companions = context.companions ?? [];
  off = new Set(started.off.map((row) => row.request));
  applyTheme(context);

  const allow: View['allow'] = async (capability, options) =>
    context.allowed.includes(capability) ||
    (await send<{ allowed: boolean }>('clio/allow', { capability }, options).answer).allowed;
  media.offer();
  // A library opens its connection by itself, so the page that uses one need not know to ask.
  onLiveConnection(() => {
    if (!context.allowed.includes('live_connections'))
      allow('live_connections').catch((error) => console.warn(error));
  });

  const read: View['read'] = (start, length, { signal, ...options } = {}) => {
    const { target = { kind: 'open' }, version } = options;
    const params = { target, start, length, ...(version === undefined ? {} : { version }) };
    return send<ViewResult<'clio/file/read'>>('clio/file/read', params, { signal }).answer;
  };

  return {
    get context() {
      return context;
    },
    get file() {
      return file;
    },
    get companions() {
      return companions;
    },
    offers: (request) => !off.has(request),
    ready: () => tell('ui/notifications/initialized'),

    data: (name, args = {}, options = {}) =>
      hearing(options, (meta, call) =>
        send<never>('clio/data', { name, args, follow: false, ...meta }, call),
      ),
    follow: (name, args, changed, failed) => {
      const { id, answer: first } = send<DataResult<never>>('clio/data', {
        name,
        args,
        follow: true,
      });
      followers.set(id, { changed: changed as Follower['changed'], failed });
      first.then(
        (result) => {
          if (followers.has(id)) (changed as Follower['changed'])(result);
        },
        (error: ViewRequestError) => {
          if (followers.delete(id)) failed?.(error);
        },
      );
      return () => {
        if (followers.delete(id)) tell('notifications/cancelled', { requestId: id });
      };
    },

    read,
    readAll: async (options = {}) => {
      const first = await read(0, PIECE_BYTES, options);
      const { size, version } = first;
      if (first.bytes.byteLength >= size) return first.bytes;
      const whole = new Uint8Array(size);
      whole.set(new Uint8Array(first.bytes));
      for (let at = first.bytes.byteLength; at < size; ) {
        const { bytes } = await read(at, PIECE_BYTES, { ...options, version });
        if (!bytes.byteLength) break;
        whole.set(new Uint8Array(bytes), at);
        at += bytes.byteLength;
      }
      return whole.buffer;
    },
    propose: async (files, summary, options = {}) => {
      const { signal } = options;
      const { id, answer: accepted } = send<{ proposal: string }>(
        'clio/file/propose',
        { files: files.map((file) => ({ target: { kind: 'open' }, ...file })), summary },
        options,
      );
      const { proposal } = await accepted;
      return new Promise((resolve, reject) => {
        const withdraw = () => {
          if (!proposed.delete(proposal)) return;
          tell('notifications/cancelled', { requestId: id });
          reject(new ViewRequestError('cancelled', 'The proposal was withdrawn.'));
        };
        signal?.addEventListener('abort', withdraw, { once: true });
        proposed.set(proposal, (outcome) => {
          signal?.removeEventListener('abort', withdraw);
          resolve(outcome);
        });
      });
    },

    callTool: (name, args = {}, options = {}) =>
      hearing(options, (meta, call) =>
        send<ViewResult<'tools/call'>>('tools/call', { name, arguments: args, ...meta }, call),
      ),

    controls: (controls) => done('clio/controls', controls),
    state: (lines) => {
      shown = lines;
      // Without a conversation nobody reads it. A picture still carries it.
      return off.has('clio/state') ? Promise.resolve() : done('clio/state', { lines });
    },
    selection: (selection) =>
      off.has('clio/selection') ? Promise.resolve() : done('clio/selection', { selection }),
    remember: (value, { everywhere = false } = {}) => done('clio/memory', { value, everywhere }),
    open: (target) => done('clio/open', { target }),
    allow,
    enlarge: async (enlarged) =>
      (await send<{ enlarged: boolean }>('clio/enlarge', { enlarged }).answer).enlarged,
    followAnswer: (changed, { thinking = false, failed } = {}) => {
      const { id, answer: first } = send<ViewResult<'clio/answer'>>('clio/answer', { thinking });
      const taken = new Answers(changed);
      answers.set(id, taken);
      first.then(
        ({ answer }) => answer && answers.has(id) && taken.take(answer),
        (error: ViewRequestError) => {
          if (answers.delete(id)) failed?.(error);
        },
      );
      return () => {
        if (answers.delete(id)) tell('notifications/cancelled', { requestId: id });
      };
    },
    listen: async ({ untilPause = true, ...options } = {}) =>
      (
        await send<{ outcome: ListenOutcome }>(
          'clio/listen',
          { action: 'start', untilPause },
          options,
        ).answer
      ).outcome,
    stopListening: ({ discard = false } = {}) =>
      done('clio/listen', { action: discard ? 'discard' : 'finish' }),
    media: (kind, options) => media.open(kind, options),
    draft: (text) => done('clio/draft', { text }),
    link: async (url) => (await send<{ opened: boolean }>('clio/link', { url }).answer).opened,
    unsupported: (message) => done('clio/unsupported', { message }),
    request: (method, params, options) => send<never>(method, params as object, options).answer,
  };
}
