/**
 * Memory kept for parsed 3D meshes (`clio.mesh-viewport.v1`) that no viewport
 * is showing right now. Unit: bytes of typed arrays (positions, indices,
 * field values). A mesh shown on screen is always held; this budget bounds
 * only the ones kept for quick reopening, least recently used first out. A
 * mesh larger than the whole budget is shown but never kept.
 */
export const MESH_CACHE_MAX_BYTES = 256_000_000;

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
 * Maximum length of a label drawn inside a generated diagram node.
 * Unit: characters. Bounded by what the node box can show, not by readability.
 */
export const DIAGRAM_LABEL_TRUNCATE_CHARS = 160;

/**
 * Query options for content addressed by an immutable identity — registered
 * artifact bytes, text, and table previews. That content cannot change under a
 * given key, so refetching it only costs bandwidth.
 */
export const IMMUTABLE_QUERY = { staleTime: Number.POSITIVE_INFINITY } as const;

/**
 * Idle time after the last keystroke before a search query is sent.
 * Unit: milliseconds. Below roughly 150 ms a fast typist issues a request per
 * character; above roughly 250 ms the results feel detached from the typing.
 */
export const SEARCH_DEBOUNCE_MS = 180;

/**
 * Page sizes offered by every paginated data grid. Unit: rows per page.
 * Shared so the pagination control reads the same on every table.
 */
export const DATA_GRID_PAGE_SIZES: number[] = [10, 25, 50, 100];
