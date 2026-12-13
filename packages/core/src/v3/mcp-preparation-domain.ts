/**
 * One MCP server's preparation for a conversation, as the server listing reports it
 * beside the server's ``status`` (``preparing`` / ``failed``) and its typed ``reason``.
 */
export interface McpServerPreparation {
  state: 'preparing' | 'ready' | 'failed' | 'unknown';
  phase: 'provision' | 'launch' | 'connect' | 'unknown';
  /** Typed reason of a failure (or of a retry still in progress). */
  reason?: string;
  /** The failure's technical detail, such as the install command's output. */
  detail?: string;
  /** How the server's environment was prepared, as a typed outcome. */
  provision?: string;
  attempt?: number;
  tool_count?: number;
  elapsed_s?: number;
}

/**
 * The redacted standard-error log of a local (stdio) MCP server's current run, as
 * the agent keeps it. ``path`` is the whole log. ``tail`` is its recent output; when
 * ``truncated``, it is the log's head, a line naming the omitted bytes, then its tail.
 */
export interface McpServerStderrLog {
  path: string;
  tail: string;
  bytes: number;
  truncated: boolean;
  /** The run this log belongs to; an agent that predates kept runs omits it. */
  run_id?: string;
  /** The server's kept runs, newest first (at most ten). */
  runs?: McpServerLogRun[];
}

/** One kept run of a stdio server's log. */
export interface McpServerLogRun {
  run_id: string;
  bytes: number;
  /** ISO-8601; empty when the agent couldn't read it from the run's name. */
  started_at: string;
  modified_at: string;
  /** Written by the agent process that is running now. */
  current: boolean;
}

/** A server's kept log runs (`GET /v1/mcp/servers/{name}/logs`). */
export interface McpServerLogRuns {
  server: string;
  current_run_id: string;
  runs: McpServerLogRun[];
}

/** Which listing a server's log belongs to, as for `GET /v1/mcp/servers`. */
export interface McpServerLogScope {
  workspaceId?: string;
  sessionId?: string;
}
