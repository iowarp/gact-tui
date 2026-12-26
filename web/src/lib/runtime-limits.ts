/**
 * Operational tunables for the web surface.
 *
 * Every value here is an engineering trade-off (freshness vs. request volume,
 * fidelity vs. memory, completeness vs. layout) — never a user preference, so
 * none of them belong in Settings. Change one here and every surface that
 * depends on it moves together.
 *
 * Two kinds of limit deliberately live elsewhere:
 *   - per-store retention bounds that only make sense beside the store they
 *     guard (recent connections, live-store frame gaps, presentation overrides);
 *   - wire/protocol caps, which are owned by the generated `clio-schemas`
 *     contract in `@clio/core/v3` and must never be restated here.
 */

// ## Polling
// Cadences for surfaces that cannot be driven by the live stream. Lower means
// fresher data and more requests against the backend; raise these first if a
// deployment reports request pressure.

/**
 * Refetch cadence for the focused session's mutable state (session list while a
 * turn is in flight, pending approvals). Unit: milliseconds.
 * Raise it if the backend is request-bound; lower it only if a surface that has
 * no stream event still feels stale.
 */
export const ACTIVE_SESSION_POLL_MS = 1_500;

/**
 * Refetch cadence for the same reads while the focused session's live stream is
 * connected. Stream events invalidate these reads as they change, so the poll
 * only catches a frame that never arrived. Unit: milliseconds.
 */
export const LIVE_STREAM_FALLBACK_POLL_MS = 15_000;

/**
 * Shortest gap between execution-provenance refreshes driven by a streaming
 * turn's events; the turn's completion always refreshes it. Unit: milliseconds.
 */
export const LIVE_PROVENANCE_REFRESH_MS = 10_000;

/**
 * Shortest gap between session-list and work-rail refreshes driven by a
 * streaming turn's events; the turn's completion always refreshes them. The live
 * stream carries the open session's own state, so these lists may trail by up
 * to this long. Unit: milliseconds.
 */
export const LIVE_SESSION_LIST_REFRESH_MS = 2_000;

/**
 * Refetch cadence for the active transcript page while a turn runs and no live
 * stream is connected. Unit: milliseconds.
 */
export const ACTIVE_TRANSCRIPT_POLL_MS = 5_000;

/**
 * Messages per transcript page. Opening a conversation reads this many of its
 * newest messages; scrolling to the top reads the same number of older ones.
 * Larger pages mean fewer requests while scrolling back and a slower first paint.
 */
export const TRANSCRIPT_PAGE_SIZE = 40;

/**
 * Maximum transcript pages held in memory for one conversation at a time.
 * Farther pages are evicted from the live store and refetched on scroll-back,
 * keeping JS heap flat across 1×, 10×, and 72-hour sessions.
 */
export const TRANSCRIPT_WINDOW_MAX_PAGES = 4;

/** Maximum messages retained in the active transcript window. */
export const MAX_TRANSCRIPT_WINDOW_MESSAGES = TRANSCRIPT_PAGE_SIZE * TRANSCRIPT_WINDOW_MAX_PAGES;

/**
 * Refetch cadence for the sessions waiting on a person (the attention badges of
 * conversations that are not open). The live stream and every pending-interaction
 * event refresh it sooner. Unit: milliseconds.
 */
export const WAITING_SESSIONS_POLL_MS = 30_000;

/**
 * Refetch cadence for each open rail's newest conversations, the only way the
 * rail learns of activity in a conversation that is not open: the agent streams
 * events for the open one alone. Paused in a hidden tab. Unit: milliseconds.
 */
export const RAIL_ACTIVITY_POLL_MS = 30_000;

/**
 * Refetch cadence for infrastructure inventories (relays, MCP servers, hosts).
 * Unit: milliseconds. These change on human timescales, so the cadence exists to
 * notice an operator's out-of-band change, not to track live progress.
 */
export const INFRASTRUCTURE_POLL_MS = 20_000;
/** How often a server list is re-read while one of its MCP servers is being prepared. */
export const MCP_PREPARING_POLL_MS = 2_000;
/**
 * Re-read cadence for the service's capabilities while reading them fails for a reason
 * other than "not offered" (a restart, a dropped request). Unit: milliseconds.
 */
export const CAPABILITIES_RETRY_MS = 2_000;

/**
 * Refetch cadence for operations/administration panels (schedules, health,
 * relay settings). Unit: milliseconds. Slowest tier: these panels are opened
 * deliberately and read, not watched.
 */
export const OPERATIONS_POLL_MS = 30_000;

/**
 * How long a list may load before it says why and offers a retry and a way to
 * stop waiting. Unit: milliseconds.
 */
export const LOAD_STALL_MS = 30_000;

/**
 * Refetch cadence for the runs list, which advances while work executes.
 * Unit: milliseconds. Faster than the operations tier because a run's state is
 * the thing the page exists to show.
 */
export const RUNS_POLL_MS = 5_000;

/**
 * Readiness poll cadence for the desktop-managed backend during startup.
 * Unit: milliseconds. Tight because it is a one-shot boot wait against a local
 * process, and every extra interval is startup latency the user watches.
 */
export const MANAGED_BACKEND_POLL_MS = 150;

/**
 * Readiness poll cadence while the desktop prepares the bundled runtime (first-use
 * package preparation). Unit: milliseconds. Preparation takes tens of seconds, so a
 * tight poll only adds supervisor round trips without making the wait shorter.
 */
export const MANAGED_BACKEND_PREPARE_POLL_MS = 500;

/**
 * Re-probe cadence for each remembered service on the connection picker.
 * Unit: milliseconds. One request per saved connection per interval, against
 * services the person is not connected to, so it sits at the slow end: it
 * exists to notice a service coming back, not to track it.
 */
export const CONNECTION_PROBE_POLL_MS = 30_000;

/**
 * Re-probe cadence for the connected service once it stopped answering, so the line
 * under CLIO ("Can't reach …, retrying") clears soon after the service is back.
 * Unit: milliseconds.
 */
export const CONNECTION_LOST_PROBE_POLL_MS = 5_000;

/**
 * Delay before the connected service's probe tries once more. A single slow or
 * dropped `/v1/capabilities` read under load is retried after this short pause
 * before the line under CLIO says it can't reach the service. Unit: milliseconds.
 */
export const CONNECTION_LOST_PROBE_RETRY_MS = 750;

/**
 * How long a connection state must hold before it is read aloud, so a momentary gap
 * in the event stream is not announced. Unit: milliseconds.
 */
export const CONNECTION_ANNOUNCE_SETTLE_MS = 1_000;

/**
 * Shortest gap between re-checks of the connected service triggered by requests that
 * found nothing answering. Unit: milliseconds.
 */
export const CONNECTION_UNREACHABLE_RECHECK_MS = 5_000;

/**
 * Re-probe cadence while a remembered service is starting, or has not answered yet
 * (it may have been started together with this page). Unit: milliseconds.
 */
export const CONNECTION_PROBE_STARTING_MS = 1_000;

/**
 * Ceiling for the re-probe cadence of a service that keeps reporting "starting"; the
 * cadence grows from `CONNECTION_PROBE_STARTING_MS` with the time spent starting.
 * Unit: milliseconds.
 */
export const CONNECTION_PROBE_STARTING_MAX_MS = 5_000;

/**
 * Failed probes re-checked at the starting cadence before falling back to the slow
 * poll, about two minutes. Unit: probe attempts.
 */
export const CONNECTION_PROBE_FAST_ATTEMPTS = 120;

/**
 * How long a connect attempt that nothing answered is treated as a service still
 * starting (the page waits and connects by itself) before it is shown as a failure.
 * Unit: milliseconds.
 */
export const CONNECTION_WAIT_FOR_START_MS = 120_000;

/**
 * First delay before a connect attempt that failed because the service is still starting
 * (503 `task_runtime_starting`, or nothing answered) is retried. Doubles per retry.
 * Unit: milliseconds. Never zero: an immediate retry against a starting service is a
 * tight request loop that also slows the service down.
 */
export const CONNECTION_RETRY_MIN_MS = 250;

/** Longest delay between automatic connect retries. Unit: milliseconds. */
export const CONNECTION_RETRY_MAX_MS = 2_000;

/**
 * Poll cadence while waiting out a sandbox setup already in flight
 * (`sandbox_setup_in_progress`) or watching one this tab just started.
 * Unit: milliseconds. A one-shot wait for a local, human-paced event (a UAC
 * elevation prompt) rather than a background watch, so it sits with the
 * desktop-boot tier, not the slow "notice something changed" tier.
 */
export const SANDBOX_SETUP_POLL_MS = 1_000;

/**
 * Poll cadence for the start-up sandbox verdict. Unit: milliseconds. While the
 * service has not resolved its fence (`resolved: false`) the verdict is
 * seconds away; while the fence is off the banner only needs to notice it
 * coming on (a restart or setup elsewhere), the slow tier.
 */
export const SANDBOX_RESOLVING_POLL_MS = 1_000;
export const SANDBOX_INACTIVE_POLL_MS = 30_000;
/**
 * Poll cadence for the default-agents health row. Unit: milliseconds. Booting,
 * the row appears once the boot install settles; while it is failed, only a fix
 * made elsewhere (a restart, another window's retry) needs noticing.
 */
export const DEFAULT_AGENTS_BOOT_POLL_MS = 2_000;
export const DEFAULT_AGENTS_UNAVAILABLE_POLL_MS = 30_000;

// ## Streaming and reconnect backoff
// The client reconnects a dropped SSE stream with exponential backoff between
// these two bounds.

/**
 * First reconnect delay after a stream drop, doubled on each further failure.
 * Unit: milliseconds. Also the coalescing window for externally triggered
 * reconnects (network online, tab visible, desktop resume) so a burst of those
 * events opens one stream, not several.
 * Raise it if a flapping backend is being hammered; lower it for snappier
 * recovery on a reliable local backend.
 */
export const STREAM_RECONNECT_BASE_MS = 250;

/**
 * Ceiling for the reconnect backoff. Unit: milliseconds. Caps how long a
 * recovered backend stays unnoticed; raise it to be gentler on a backend that
 * is down for long stretches.
 */
export const STREAM_RECONNECT_MAX_MS = 8_000;

/**
 * How long a session stream may keep failing before each retry also probes
 * `/v1/health`. Unit: milliseconds. A probe that cannot reach the service turns
 * "Resuming updates" into "Can't reach …, retrying"; a short blip never probes.
 */
export const STREAM_OFFLINE_AFTER_MS = 5_000;

/**
 * First wait between reads of a workspace resource that is still `uploading`
 * after its bytes were delivered, doubled on each further read up to the
 * ceiling below. Unit: milliseconds. The service finishes hashing and type
 * detection out of band, so this is the gap between "bytes delivered" and
 * "registered", not a network retry.
 */
export const RESOURCE_READY_POLL_BASE_MS = 150;

/** Ceiling for the resource-readiness backoff. Unit: milliseconds. */
export const RESOURCE_READY_POLL_MAX_MS = 2_000;

/**
 * Reads of a still-`uploading` resource before the upload reports that custody
 * has not registered it. Unit: attempts. With the backoff above this waits a
 * little over 20 seconds, then hands the decision back to the person rather
 * than blocking a send indefinitely; the bytes are already in custody, so a
 * retry resumes rather than restarts.
 */
export const RESOURCE_READY_POLL_ATTEMPTS = 12;

// ## Timeouts
// Bounds on how long the client waits before calling an operation failed.

/**
 * How long desktop startup waits for the managed backend to report ready before
 * surfacing a startup failure. Unit: milliseconds. Generous because a first run
 * may install the service; shorten it only if a faster failure beats a slow
 * success.
 */
export const MANAGED_BACKEND_READY_TIMEOUT_MS = 90_000;

/** First-use package preparation has its own budget, before service readiness. */
export const MANAGED_BACKEND_PREPARE_TIMEOUT_MS = 15 * 60_000;

/**
 * Timeout for the signed desktop update check. Unit: milliseconds. Bounded so a
 * slow or unreachable update feed cannot hang the Settings panel.
 */
export const UPDATE_CHECK_TIMEOUT_MS = 15_000;

/**
 * How often the version status asks whether the desktop's own runtime has
 * finished starting. Unit: milliseconds. One local command per tick.
 */
export const RUNTIME_START_POLL_MS = 1_000;

/**
 * How long a source build's comparison with its branch on GitHub is reused.
 * Unit: milliseconds. GitHub allows 60 anonymous requests an hour, shared
 * with the release feed; a branch moves rarely within this window.
 */
export const SOURCE_COMPARISON_STALE_MS = 10 * 60 * 1_000;

/**
 * Cadence of the automatic background update check. Unit: milliseconds.
 * A signed release is not expected more than a few times a week, so this
 * only needs to notice one within a working day; every check also costs the
 * update feed a request from every installed desktop app.
 */
export const BACKGROUND_UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1_000;

/**
 * Minimum gap enforced between two background update checks, backed by the
 * persisted "last checked" timestamp. Unit: milliseconds. Guards against a
 * burst of checks from window focus, reconnect, and interval firing close
 * together — never a rate limit on the deliberate "Check for updates" button.
 */
export const BACKGROUND_UPDATE_CHECK_MIN_INTERVAL_MS = 60 * 1_000;

/**
 * How long one availability probe waits for a remembered service before it is
 * called unreachable. Unit: milliseconds. Much tighter than an ordinary request
 * budget because the picker probes every saved connection at once and a service
 * that is down is the expected case — the row should settle quickly rather than
 * sit on "Checking" for the length of a real request.
 */
export const CONNECTION_PROBE_TIMEOUT_MS = 3_500;

/**
 * Whole-request budget the desktop bridge applies to an ordinary API call.
 * Unit: milliseconds. Only the native transport enforces one — the browser
 * leaves the wait to `fetch` — and it mirrors `DEFAULT_TIMEOUT_MS` in
 * `desktop/src-tauri/src/gact_http.rs`, which applies it when a request names
 * no budget of its own.
 */
export const GACT_HTTP_TIMEOUT_MS = 30_000;

/**
 * Budget the desktop bridge applies to a transfer of bytes — a resource upload
 * chunk on the way out, artifact or document bytes on the way in.
 * Unit: milliseconds. Far above the ordinary budget because these move
 * megabytes over a link whose speed the client cannot know, and the ordinary
 * budget turns a large but healthy upload into a failed one.
 *
 * A request that is slow for a reason the transport cannot see — a synchronous
 * server-side conversion — carries its own `timeoutMs` instead.
 */
export const GACT_HTTP_TRANSFER_TIMEOUT_MS = 600_000;

// ## Retention
// How much history a surface holds or asks for.

/**
 * Most provenance records one execution-provenance view may ask for, after the
 * user has loaded earlier pages. Unit: records.
 */
export const EXECUTION_PROVENANCE_LIMIT = 10_000;

/**
 * Provenance records requested per page, newest first; "Load earlier" asks for
 * one more page. Unit: records. A long session's full history is megabytes and
 * seconds to read, and the Activity list shows the latest work first.
 */
export const EXECUTION_PROVENANCE_PAGE = 200;

// ## Preview budgets
// Ceilings on how much of an artifact the client will fetch and render inline.
// These protect the tab's memory and main thread; the full resource is always
// reachable through its own viewer.

/**
 * Largest artifact the client will read into the tab for an inline preview.
 * Unit: bytes. Above this the card explains the budget instead of fetching.
 */
export const INLINE_PREVIEW_MAX_BYTES = 8 * 1024 * 1024;

/**
 * How long a closed viewer's file bytes stay cached. Unit: milliseconds.
 * Long enough that reopening or remounting (maximize, restore) doesn't refetch;
 * short enough that closed PDFs, images and text don't sit in the tab's memory.
 */
export const VIEWER_BYTES_GC_TIME_MS = 30_000;

/**
 * Largest workspace text file read whole. Unit: bytes. Larger files, and files
 * whose size the listing did not report, are read in ranged windows instead.
 */
export const TEXT_FULL_READ_MAX_BYTES = 1_000_000;

/** One ranged window of a large text file (head chunk, each load-more, the tail). Unit: bytes. */
export const TEXT_WINDOW_CHUNK_BYTES = 512 * 1024;

/**
 * Most of a large text file held in the tab across load-more windows. Unit: bytes.
 * Past this the viewer says the rest is too large to show here.
 */
export const TEXT_WINDOW_MAX_BYTES = 4_000_000;

/**
 * Largest text artifact fetched for a transcript card's text preview.
 * Unit: bytes. Much tighter than the inline budget because a card preview is a
 * glance, not a read.
 */
export const TEXT_PREVIEW_MAX_BYTES = 256_000;

/**
 * Memory kept for parsed 3D meshes (`clio.mesh-viewport.v1`) that no viewport
 * is showing right now. Unit: bytes of typed arrays (positions, indices,
 * field values). A mesh shown on screen is always held; this budget bounds
 * only the ones kept for quick reopening, least recently used first out. A
 * mesh larger than the whole budget is shown but never kept.
 */
export const MESH_CACHE_MAX_BYTES = 256_000_000;

/**
 * Characters of a fetched text preview actually rendered into a card.
 * Unit: characters. Bounds layout and paint cost independently of the fetch
 * budget above.
 */
export const TEXT_PREVIEW_RENDER_CHARS = 4_000;

/**
 * Rows requested and rendered for a tabular preview (CSV samples, artifact
 * table previews, plotted series). Unit: rows.
 * The backend enforces its own ceiling; this is the client's ask, and
 * `@clio/core/v3` carries the matching default for direct repository callers.
 */
export const PREVIEW_ROW_LIMIT = 1_000;

/**
 * Rows rendered from an inline JSON record collection. Unit: rows.
 * Higher than the tabular preview limit because the payload is already in the
 * tab — this bounds grid rendering, not a fetch.
 */
export const JSON_TABLE_ROW_LIMIT = 5_000;

/**
 * Most rows a chart asks the artifact table-query endpoint for. Unit: rows.
 * A producer's `dataQuery.limit` is honored up to this; the server enforces
 * its own ceiling (default 50,000) and says when it truncated or downsampled.
 * Raise it only with the server ceiling: every row becomes a Vega tuple and a
 * canvas mark, so this bounds chart memory and redraw time.
 */
export const TABLE_QUERY_ROW_LIMIT = 50_000;

/**
 * Largest Mermaid source accepted for rendering. Unit: characters.
 * A security and responsiveness bound: the renderer is synchronous, so an
 * unbounded diagram blocks the main thread.
 */
export const MAX_DIAGRAM_SOURCE_CHARS = 16_384;

/**
 * Pages kept mounted on each side of the PDF viewer's visible window.
 * Unit: pages. Each mounted page is a canvas plus a text and an annotation
 * layer, so this is the direct trade between scroll smoothness and the tab's
 * memory: a page of a letter-size document at full width costs a few megabytes,
 * and a long document has hundreds of them. Two pages of overscan cover a fast
 * flick without holding a document-sized bitmap.
 */
export const PDF_PAGE_OVERSCAN = 2;

/**
 * Height-to-width ratio used to reserve space for a PDF page the viewer has not
 * rendered yet. Unit: ratio. ISO 216 (A4, and close enough to US Letter) so the
 * scrollbar is roughly right on the first paint; the viewer replaces it with the
 * height of the first page it actually renders.
 */
export const PDF_PAGE_ESTIMATED_ASPECT_RATIO = 1.4142;

/**
 * Vertical gap between two pages in the viewer's continuous scroll. Unit:
 * pixels. Must match the `gap-3` the page list is laid out with, because the
 * windowing spacers stand in for whole page boxes including their gap.
 */
export const PDF_PAGE_GAP_PX = 12;

/**
 * Scroll speed above which the PDF viewer treats a scroll as a fling and leaves
 * pages entering its window unpainted until it settles. Unit: pixels per
 * millisecond. A wheel notch or PgDn reads well under it; a flick or a held
 * scrollbar drag passes it, when painting each passing page is wasted work.
 */
export const PDF_FLING_PX_PER_MS = 3;

/** Quiet time after a fling before the pages in view paint. Unit: milliseconds. */
export const PDF_FLING_SETTLE_MS = 140;

// ## Truncation
// Where generated prose is cut for a compact surface. All of these are applied
// through `truncate` in `@/lib/format`, which appends the ellipsis within the
// budget, so the value is the maximum rendered length.

/**
 * Maximum length of a one-line summary (tool result, turn headline, tool
 * description). Unit: characters. Roughly two lines at the surfaces that render
 * these.
 */
export const SUMMARY_TRUNCATE_CHARS = 180;

/**
 * Maximum length of a run's state reason in the runs table. Unit: characters.
 * Shorter than a summary because it shares a table row with other columns.
 */
export const RUN_REASON_TRUNCATE_CHARS = 140;

/**
 * Maximum length of a label drawn inside a generated diagram node.
 * Unit: characters. Bounded by what the node box can show, not by readability.
 */
export const DIAGRAM_LABEL_TRUNCATE_CHARS = 160;

/**
 * Characters of a message kept for a transcript minimap preview.
 * Unit: characters. The rail's hover card and the outline list both render a
 * short projection of a message that can itself be arbitrarily long, so the
 * string is cut before it reaches the markdown renderer rather than hidden with
 * CSS afterwards. Wide enough to fill the three lines the hover card shows.
 */
export const TRANSCRIPT_PREVIEW_TRUNCATE_CHARS = 320;

// ## Query policy
// Defaults applied to every cached read, and the shared options for reads that
// can never go stale.

/**
 * How long a cached query result is served without a background refetch.
 * Unit: milliseconds. Short enough that navigating back to a surface shows
 * current data, long enough to absorb a burst of remounts.
 */
export const QUERY_STALE_TIME_MS = 10_000;

/**
 * How long the discovered provider/model catalog is served without a background
 * refetch. Unit: milliseconds. Much longer than the default stale time because
 * the catalog is the product of a provider handshake, not a cheap read, and it
 * is invalidated outright by `provider_catalog.refreshed` whenever a refresh
 * actually changes it — so this only bounds how long a change made outside the
 * stream goes unnoticed.
 */
export const PROVIDER_CATALOG_STALE_TIME_MS = 30_000;

/**
 * Freshness of a session's A2UI catalog list and capabilities. Catalogs change
 * only when a pack is installed or activated, and a surface naming an unknown
 * catalog refetches at once, so revisiting a conversation reuses the list
 * instead of downloading it again. Unit: milliseconds.
 */
export const A2UI_CATALOG_STALE_TIME_MS = 10 * 60_000;

/**
 * Automatic retries for a failed read. Unit: attempts after the first.
 * One retry covers a dropped connection without masking a real backend failure
 * behind a long retry ladder.
 */
export const QUERY_RETRY_COUNT = 1;

/**
 * Retries for a read the service refused because it is still starting (503
 * `task_runtime_starting`) when the response omitted an explicit `Retry-After`.
 * Unit: attempts after the first. At the 2 s backoff ceiling this waits about three
 * minutes, longer than a slow agent start, before showing the failure and its Retry.
 */
export const STARTING_READ_RETRIES = 90;

/**
 * Total startup wait window for reads refused with 503 `task_runtime_starting` and an
 * explicit `Retry-After` / `retry_after_s`. Unit: milliseconds. Sizing the retry budget
 * against this window preserves the ~3 minute coverage whether the server asks for 1 s,
 * 2 s, or a longer cadence.
 */
export const STARTING_READ_WAIT_MS = 180_000;

/**
 * Retries for one service availability probe. Unit: attempts after the first.
 * One more than an ordinary read because a probe's own timeout is short enough
 * that a briefly busy service can miss it; the label should say "Unavailable"
 * only after the service has genuinely failed to answer.
 */
export const CONNECTION_PROBE_RETRIES = 2;

/** First delay between availability-probe retries. Unit: milliseconds. */
export const CONNECTION_PROBE_RETRY_BASE_MS = 250;

/** Ceiling for the availability-probe retry backoff. Unit: milliseconds. */
export const CONNECTION_PROBE_RETRY_MAX_MS = 1_000;

/**
 * How long a probe result is served before the picker re-probes on demand.
 * Unit: milliseconds. Short: this backs a status label the person is reading
 * while deciding which service to open.
 */
export const CONNECTION_PROBE_STALE_TIME_MS = 5_000;

/**
 * Query options for content addressed by an immutable identity — registered
 * artifact bytes, text, and table previews. That content cannot change under a
 * given key, so refetching it only costs bandwidth.
 */
export const IMMUTABLE_QUERY = { staleTime: Number.POSITIVE_INFINITY } as const;

/**
 * Most other root sessions this workspace fans a per-root pending-interactions
 * read out to, so a busy workspace with many background sessions cannot open
 * one request per session on every render. Unit: root sessions.
 */
export const PENDING_INTERACTIONS_FANOUT_CAP = 20;

/**
 * How long a background root's pending-interactions read is served without a
 * refetch. Unit: milliseconds. These feed only the attention indicator, not a
 * surface the reader is actively acting on, so they can go slightly stale
 * without a background refetch storm across every root session at once.
 */
export const PENDING_INTERACTIONS_FANOUT_STALE_TIME_MS = 5_000;

/**
 * Safety re-read of the other root sessions' requests when no conversation is open.
 * They are re-read as soon as the waiting-sessions list changes (a session starts
 * or stops waiting, or a waiting one moves on), so this only catches what that
 * list cannot show. Unit: milliseconds.
 */
export const PENDING_INTERACTIONS_FANOUT_POLL_MS = 60_000;

// ## Interaction
// Values a person feels directly: input latency and how much of a list a
// surface shows before it asks to expand.

/**
 * Idle time after the last keystroke before a search query is sent.
 * Unit: milliseconds. Below roughly 150 ms a fast typist issues a request per
 * character; above roughly 250 ms the results feel detached from the typing.
 */
export const SEARCH_DEBOUNCE_MS = 180;

/**
 * Reference rows the composer's popover keeps from one workspace listing.
 * Unit: rows. A server that predates the bounded reference search can answer
 * with a whole workspace inventory, and every row is a mounted command item, so
 * this is what keeps the palette responsive against one of them. The person
 * narrows the list by typing rather than by scrolling past a thousand rows.
 */
export const REFERENCE_ROW_LIMIT = 100;

/**
 * Widest an inline reference token grows in the composer before its label is
 * truncated. Unit: CSS length. Long enough for a recognisable file name, short
 * enough that two or three tokens still share a line with the prose.
 */
export const REFERENCE_TOKEN_MAX_WIDTH = '16rem';

/**
 * Minimum gap between two attention notices raised for the same session.
 * Unit: milliseconds. A session that raises several kinds of attention at once
 * (an approval and a question arriving together) should announce itself once;
 * below roughly a second the notices stack on top of each other, and much above
 * it a genuinely new request goes unannounced.
 */
export const ATTENTION_NOTICE_THROTTLE_MS = 2_000;

/**
 * Workspaces listed in the sidebar before the "show all" control appears.
 * Unit: workspaces. When the active workspace is outside this window it takes
 * the last visible slot, so one fewer of the ordered workspaces is shown.
 */
export const VISIBLE_WORKSPACE_LIMIT = 7;

/**
 * Page sizes offered by every paginated data grid. Unit: rows per page.
 * Shared so the pagination control reads the same on every table.
 */
export const DATA_GRID_PAGE_SIZES: number[] = [10, 25, 50, 100];

/**
 * Rendered height of one compact queued-message row. Unit: pixels.
 * A 28 px (`h-7`) row plus the 1 px gap the list puts between rows. Kept
 * beside the viewport bound below so the two can only move together.
 */
export const COMPOSER_QUEUE_ROW_HEIGHT_PX = 29;

/**
 * Height of the queued-message viewport before it scrolls. Unit: pixels.
 * Four rows plus the list's own 4 px vertical padding.
 *
 * The queue needs its own bound rather than inheriting one: its scroll chain
 * is capped only by the composer stack's `max-h-full`, so on a roomy viewport
 * a long queue simply grows and pushes the conversation up instead of
 * scrolling. Four rows is the point where the queue still reads as a stack
 * above the composer rather than a panel of its own.
 */
export const COMPOSER_QUEUE_VIEWPORT_MAX_HEIGHT_PX = 4 * COMPOSER_QUEUE_ROW_HEIGHT_PX + 4;
