import {
  A2UI_VISUAL_REQUEST_EVENT,
  decodeEventEnvelope,
  type A2uiCaptureRequest,
  type A2uiViewerPush,
  type A2uiViewerReply,
  type A2uiViewerReport,
  type TransportFrame,
} from '@clio/core/v3';

/** A viewer of a server without push delivery reports this often to claim its requests. Unit: ms. */
const POLL_MS = 750;
/**
 * With push, how often a viewer re-reads its own view for a change nothing announced
 * (a map's camera on its canvas, tiles settling). It reports only when the view
 * changed. Unit: ms.
 */
const CHANGE_CHECK_MS = 1000;
/** With push, a failed report is retried after this. Unit: ms. */
const PUSH_RETRY_MS = 2000;

type Claim = () => void;
/** Per viewer id, every reporter running for it now; the newest claims. */
const claimants = new Map<string, Claim[]>();
/** A reporter's `closed` report still in flight, which its viewer's next report follows. */
const closing = new Map<string, Promise<unknown>>();
/** Every running reporter, so leaving the page ends their leases at once. */
const live = new Set<A2uiViewerReporter>();
let pageWatched = false;

function watchPage(): void {
  if (pageWatched) return;
  pageWatched = true;
  // A reload or close unmounts nothing, so without this a lease waits out `lease_s`.
  window.addEventListener('pagehide', () => {
    for (const reporter of live) reporter.close();
  });
  // A page restored from the back/forward cache reports again, restoring each lease.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) for (const reporter of live) reporter.wake();
  });
}

/** Hand a streamed `a2ui_visual_request` to the viewer it names, if it runs here. */
export function dispatchA2uiVisualRequestFrame(frame: TransportFrame): void {
  if (frame.eventName !== A2UI_VISUAL_REQUEST_EVENT) return;
  let payload: unknown;
  try {
    payload = decodeEventEnvelope(frame.data).payload;
  } catch {
    return; // Frame reduction owns malformed-envelope reporting.
  }
  const viewerId =
    payload && typeof payload === 'object' && 'viewer_id' in payload
      ? payload.viewer_id
      : undefined;
  if (typeof viewerId === 'string') claimants.get(viewerId)?.at(-1)?.();
}

/**
 * A session stream reconnected or reported a gap: a request event may have been
 * missed, so every viewer reports now and claims anything still waiting for it.
 * Live renderers (such as WebGL mesh viewports) can also listen for
 * `A2UI_VIEWERS_RECONNECTED_EVENT` to repaint or retry failed artifact reads.
 */
export const A2UI_VIEWERS_RECONNECTED_EVENT = 'clio:a2ui-viewers-reconnected';

export function notifyA2uiViewersReconnected(): void {
  for (const claims of claimants.values()) claims.at(-1)?.();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(A2UI_VIEWERS_RECONNECTED_EVENT));
  }
}

function signature(report: A2uiViewerReport): string {
  return JSON.stringify([
    report.surface_id,
    report.artifact_id,
    report.revision,
    report.view_revision,
    report.visible,
    report.ready,
  ]);
}

export interface A2uiViewerReporterOptions {
  viewerId: string;
  /** The viewer's current report; a changed view has a new `view_revision`. */
  report: () => A2uiViewerReport;
  /** `keepalive` lets the final `closed` report finish while the page unloads. */
  post: (
    report: A2uiViewerReport,
    signal: AbortSignal,
    keepalive?: boolean,
  ) => Promise<A2uiViewerReply>;
  /** Answer one claimed request; it may `send` reports of its own while it works. */
  respond: (request: A2uiCaptureRequest, reporter: A2uiViewerReporter) => Promise<void>;
  /**
   * With push, poll `report()` every second for unannounced canvas/tile changes.
   * Suspended viewers have no live canvas and pass `false`.
   */
  watchChanges?: boolean;
  /**
   * When returning `true`, scheduled keepalive ticks and periodic change checks
   * pause until `flushDeferredKeepalive()` is called; incoming push capture
   * claims still run immediately.
   */
  shouldDeferKeepalive?: () => boolean;
  /**
   * Wait this many milliseconds before sending the first report so transient
   * mounts (e.g. fast-scrolled rows) and initial hydration mutations coalesce
   * into one settled report. Incoming push capture claims bypass the wait.
   */
  initialDelayMs?: number;
}

/**
 * Reports one viewer to the service and answers the requests its reports claim.
 *
 * With a server that advertises push, the viewer reports when it mounts, when its
 * view changes, when a request event names it, when its stream reconnects and every
 * `keepalive_s`, and closes its lease when it stops. With an older server it polls
 * every 750 ms, as before. Requests stay queued until this viewer answers them.
 */
export class A2uiViewerReporter {
  private readonly controller = new AbortController();
  private readonly claimed: A2uiCaptureRequest[] = [];
  private push: A2uiViewerPush | undefined;
  private last: A2uiViewerReport | undefined;
  private sent = '';
  private running = false;
  private again = false;
  private stopped = false;
  private initialDeferred = false;
  private keepaliveDeferred = false;
  private checkDeferred = false;
  private timer = 0;
  private checker = 0;

  constructor(private readonly options: A2uiViewerReporterOptions) {
    const claims = claimants.get(options.viewerId) ?? [];
    claimants.set(options.viewerId, [...claims, this.claim]);
    live.add(this);
    watchPage();
    document.addEventListener('visibilitychange', this.check);
    const delay = options.initialDelayMs ?? 0;
    if (delay > 0) {
      this.timer = window.setTimeout(this.onInitialTick, delay);
    } else if (options.shouldDeferKeepalive?.()) {
      this.initialDeferred = true;
    } else {
      void this.run();
    }
  }

  get signal(): AbortSignal {
    return this.controller.signal;
  }

  /** Report the view now, claiming any requests; reports are coalesced while one runs. */
  readonly wake = (): void => {
    if (this.stopped) return;
    this.initialDeferred = false;
    this.keepaliveDeferred = false;
    this.checkDeferred = false;
    if (this.running) this.again = true;
    else void this.run();
  };

  /** Fire an initial report, keepalive, or change check deferred during scrolling. */
  readonly flushDeferredKeepalive = (): void => {
    if (this.stopped) return;
    if (this.initialDeferred || this.keepaliveDeferred) {
      this.initialDeferred = false;
      this.keepaliveDeferred = false;
      this.checkDeferred = false;
      this.wake();
      return;
    }
    if (this.checkDeferred) {
      this.checkDeferred = false;
      this.check();
    }
  };

  private readonly onInitialTick = (): void => {
    if (this.stopped) return;
    if (this.options.shouldDeferKeepalive?.()) {
      this.initialDeferred = true;
      return;
    }
    this.initialDeferred = false;
    void this.run();
  };

  private readonly onKeepaliveTick = (): void => {
    if (this.stopped) return;
    if (this.options.shouldDeferKeepalive?.()) {
      this.keepaliveDeferred = true;
      return;
    }
    this.keepaliveDeferred = false;
    this.wake();
  };

  /** Report only if the view changed since the last report. */
  readonly check = (): void => {
    if (this.stopped || this.running) return;
    // Before the first report runs, mutations fold into that initial report.
    if (!this.sent) return;
    if (this.options.shouldDeferKeepalive?.()) {
      this.checkDeferred = true;
      return;
    }
    this.checkDeferred = false;
    if (signature(this.options.report()) !== this.sent) this.wake();
  };

  /** A request names this viewer: claim it now, even while another is being answered. */
  private readonly claim = (): void => {
    if (this.stopped) return;
    this.initialDeferred = false;
    window.clearTimeout(this.timer);
    if (!this.running) return this.wake();
    void this.send().catch(() => undefined);
  };

  /** Report `current`, keeping any requests it claims until they are answered. */
  async send(current = this.options.report()): Promise<void> {
    const pending = closing.get(this.options.viewerId);
    if (pending) await pending;
    // Never before the server advertised it: an older server refuses unknown fields.
    const body: A2uiViewerReport = this.push ? { ...current, push: true } : current;
    const reply = await this.options.post(body, this.controller.signal);
    if (this.stopped) return;
    this.last = current;
    this.sent = signature(current);
    if (Boolean(reply.push) !== Boolean(this.push)) {
      this.push = reply.push;
      this.watch();
    } else this.push = reply.push;
    this.claimed.push(...reply.requests);
    if (!this.running && this.claimed.length) this.wake();
  }

  private async run(): Promise<void> {
    this.running = true;
    window.clearTimeout(this.timer);
    let delay: number | undefined;
    try {
      do {
        this.again = false;
        await this.send();
        for (let request = this.claimed.shift(); request; request = this.claimed.shift()) {
          if (this.stopped) return;
          await this.options.respond(request, this);
        }
      } while (!this.stopped && (this.again || this.claimed.length));
      delay = this.push ? this.push.keepalive_s * 1000 : POLL_MS;
    } catch (error) {
      // An older server has no capture capability; it is not asked again. A network
      // failure lets the lease expire, so the agent hears the viewer is unavailable.
      if (!(error instanceof Error && 'status' in error && error.status === 404))
        delay = this.push ? PUSH_RETRY_MS : POLL_MS;
    } finally {
      this.running = false;
    }
    if (this.stopped || delay === undefined) return;
    this.timer = window.setTimeout(this.onKeepaliveTick, delay);
  }

  /** With push, re-read the view for changes; polling already reports them. */
  private watch(): void {
    window.clearInterval(this.checker);
    this.checker =
      this.push && !this.stopped && this.options.watchChanges !== false
        ? window.setInterval(this.check, CHANGE_CHECK_MS)
        : 0;
  }

  /** Stop reporting; with push, end the lease now instead of letting it run out. */
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.controller.abort();
    window.clearTimeout(this.timer);
    window.clearInterval(this.checker);
    document.removeEventListener('visibilitychange', this.check);
    live.delete(this);
    const rest = (claimants.get(this.options.viewerId) ?? []).filter(
      (claim) => claim !== this.claim,
    );
    if (rest.length) claimants.set(this.options.viewerId, rest);
    else claimants.delete(this.options.viewerId);
    this.close();
  }

  /**
   * With push, end the lease now. The page is leaving or the viewer stopped; a
   * page that comes back reports again and takes a new lease.
   */
  close(): void {
    if (!this.push || !this.last) return;
    const viewerId = this.options.viewerId;
    const done: Promise<unknown> = this.options
      .post({ ...this.last, push: true, closed: true }, new AbortController().signal, true)
      .catch(() => undefined)
      .finally(() => {
        if (closing.get(viewerId) === done) closing.delete(viewerId);
      });
    closing.set(viewerId, done);
  }
}
