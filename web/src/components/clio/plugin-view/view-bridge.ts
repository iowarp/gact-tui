import {
  decodeViewMessage,
  decodeViewResult,
  viewError,
  viewFrameEnvelopeSchema,
  viewMessageTransfers,
  ViewProtocolError,
  type ViewErrorReason,
  type ViewMethodFrom,
  type ViewParams,
  type ViewParamsInput,
  type ViewRequestId,
  type ViewRequestMethod,
  type ViewResult,
} from '@clio/core/v3';

/**
 * The app's end of the messages with one page. A message counts only when it comes from this
 * opening's own frame window and names this opening; anything else is not a word to CLIO. What
 * the page says is decoded against the protocol and refused with its reason, never cut.
 */

export type PageRequest = ViewRequestMethod & ViewMethodFrom<'page'>;
type PageNotification = Exclude<ViewMethodFrom<'page'>, ViewRequestMethod>;

export interface PageCall {
  id: ViewRequestId;
  /** Aborted when the page cancels the request or the view ends. */
  signal: AbortSignal;
}

/** One answer for each request of the page. A refusal is a thrown `ViewProtocolError`. */
export type PageRequests = {
  [M in PageRequest]: (
    params: ViewParams<M>,
    call: PageCall,
  ) => ViewResult<M> | Promise<ViewResult<M>>;
};

export type PageNotifications = {
  [M in Exclude<PageNotification, 'notifications/cancelled'>]: () => void;
} & {
  /** After the request's own signal: ends what outlives its answer, a follow or a proposal. */
  'notifications/cancelled': (request: ViewRequestId) => void;
};

/** A page that asks for more than this at once waits for its answers first. */
const MAX_RUNNING = 64;

export class ViewBridge {
  private readonly running = new Map<ViewRequestId, AbortController>();
  private readonly waiting = new Map<
    number,
    { method: ViewRequestMethod; resolve: (value: never) => void; reject: (error: Error) => void }
  >();
  private next = 1;
  private initialized = false;

  constructor(
    private readonly opening: string,
    /** The outer document's window now: a reload makes another. */
    private readonly target: () => Window | null | undefined,
    private readonly requests: PageRequests,
    private readonly notifications: PageNotifications,
    /** The page is directly in the app's frame: its messages have no envelope. */
    private readonly bare = false,
  ) {}

  /** Listen until the returned function is called. */
  listen(): () => void {
    const receive = (event: MessageEvent<unknown>) => this.receive(event);
    window.addEventListener('message', receive);
    return () => {
      window.removeEventListener('message', receive);
      this.restart();
    };
  }

  /** The frame loads again: nothing of the page before it is still wanted. */
  restart(): void {
    this.initialized = false;
    for (const controller of this.running.values()) controller.abort();
    this.running.clear();
    // i18n-ignore: a reason for code; the view says what happened
    for (const { reject } of this.waiting.values())
      reject(new ViewProtocolError('view_closed', 'The view was closed.'));
    this.waiting.clear();
  }

  notify<M extends Exclude<ViewMethodFrom<'clio'>, ViewRequestMethod>>(
    method: M,
    params: ViewParamsInput<M>,
  ): void {
    if (this.initialized) this.post({ jsonrpc: '2.0', method, params });
  }

  /** Ask the page. Fails when it is not there, or answers with an error or nonsense. */
  request<M extends ViewRequestMethod & ViewMethodFrom<'clio'>>(
    method: M,
    params: ViewParamsInput<M>,
  ): Promise<ViewResult<M>> {
    if (!this.initialized)
      // i18n-ignore: a reason for code; the caller words it for the person
      return Promise.reject(new ViewProtocolError('not_initialized', 'The page is still loading.'));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { method, resolve, reject });
      this.post({ jsonrpc: '2.0', id, method, params });
    });
  }

  private post(message: object): void {
    this.target()?.postMessage(
      this.bare ? message : { opening: this.opening, message },
      '*',
      viewMessageTransfers(message),
    );
  }

  private receive({ source, data }: MessageEvent<unknown>): void {
    if (!source || source !== this.target()) return;
    const envelope = viewFrameEnvelopeSchema.safeParse(
      this.bare ? { opening: this.opening, message: data } : data,
    );
    if (!envelope.success || envelope.data.opening !== this.opening) return;
    const { message } = envelope.data;
    const given = (message as { id?: unknown }).id;
    const id = typeof given === 'string' || typeof given === 'number' ? given : undefined;
    let decoded;
    try {
      decoded = decodeViewMessage('page', message);
    } catch (error) {
      if (!(error instanceof ViewProtocolError)) throw error;
      console.warn('A plugin page sent a message CLIO refused:', error.message);
      if (id !== undefined && 'method' in message) this.refuse(id, error.reason, error.message);
      return;
    }
    if (decoded.kind === 'request') void this.answer(decoded.id, decoded.method, decoded.params);
    else if (decoded.kind === 'notification') {
      if (decoded.method === 'notifications/cancelled') {
        const { requestId } = decoded.params;
        this.running.get(requestId)?.abort();
        this.notifications[decoded.method](requestId);
      } else this.notifications[decoded.method]();
    } else this.settle(decoded);
  }

  private settle(
    answer:
      | { kind: 'result'; id: ViewRequestId; result: unknown }
      | { kind: 'error'; id: ViewRequestId; reason: ViewErrorReason; message: string },
  ): void {
    const waiting = this.waiting.get(answer.id as number);
    if (!waiting) return;
    this.waiting.delete(answer.id as number);
    if (answer.kind === 'error') {
      waiting.reject(new ViewProtocolError(answer.reason, answer.message));
      return;
    }
    try {
      waiting.resolve(decodeViewResult(waiting.method, answer.result) as never);
    } catch (error) {
      waiting.reject(error as Error);
    }
  }

  private async answer<M extends PageRequest>(
    id: ViewRequestId,
    method: M,
    params: ViewParams<M>,
  ): Promise<void> {
    const problem: [ViewErrorReason, string] | undefined =
      !this.initialized && method !== 'ui/initialize'
        ? // i18n-ignore: errors for the page's author, in English like the protocol
          ['not_initialized', 'ui/initialize comes first.']
        : this.running.has(id)
          ? // i18n-ignore: errors for the page's author, in English like the protocol
            ['invalid_request', `A request ${id} is running already.`]
          : this.running.size >= MAX_RUNNING
            ? // i18n-ignore: errors for the page's author, in English like the protocol
              ['too_large', `At most ${MAX_RUNNING} requests run at once.`]
            : undefined;
    if (problem) {
      this.refuse(id, ...problem);
      return;
    }
    const controller = new AbortController();
    this.running.set(id, controller);
    try {
      const result = await this.requests[method](params, { id, signal: controller.signal });
      if (this.running.get(id) !== controller) return; // The frame it was for is gone.
      if (method === 'ui/initialize') this.initialized = true;
      if (!controller.signal.aborted) this.post({ jsonrpc: '2.0', id, result });
      // i18n-ignore: an error for the page's author, in English like the protocol
      else this.refuse(id, 'cancelled', 'The request was cancelled.');
    } catch (error) {
      if (this.running.get(id) !== controller) return;
      if (controller.signal.aborted)
        // i18n-ignore: an error for the page's author, in English like the protocol
        this.refuse(id, 'cancelled', 'The request was cancelled.');
      else if (error instanceof ViewProtocolError)
        this.refuse(id, error.reason, error.message, error.detail);
      else {
        console.error(`Answering a plugin page's ${method} failed:`, error);
        this.refuse(id, 'unavailable', error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (this.running.get(id) === controller) this.running.delete(id);
    }
  }

  private refuse(
    id: ViewRequestId,
    reason: ViewErrorReason,
    message: string,
    detail?: string,
  ): void {
    this.post(viewError(id, reason, message, detail));
  }
}
