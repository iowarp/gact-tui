import type { McpAppReopenResult } from './mcp-app-reopen.js';

/** Where an App's one frame is: the card (`inline`) or a workbench tab (`fullscreen`). */
export type McpAppDisplayMode = 'inline' | 'fullscreen';

/** Public descriptor used to host one server-owned MCP App instance. */
export interface McpAppDescriptor {
  protocol_version: string;
  resource: {
    uri: string;
    mime_type: string;
    html: string;
    csp: Record<string, unknown>;
    permissions: Record<string, unknown>;
  };
  tool_input: Record<string, unknown>;
  tool_result: Record<string, unknown>;
  sandbox_url: string;
  /** The record's current mode (MA4); a reloaded UI restores the tab from it. */
  display_mode: McpAppDisplayMode;
  /** Pinned by a tab or an A2UI surface: neither expired nor counted (MA6). */
  pinned: boolean;
  /** The app's live service through CLIO's route (MA23), on the sandbox origin. */
  service_url?: string | null;
  /** Why CLIO does not carry a service the app's server declared. */
  service_refusal?: { reason: string; message: string } | null;
  /** Loopback CSP sources the view declared and CLIO refused. */
  csp_refused?: { directive: string; source: string; reason: string }[];
  /** The relay operations serving the view, whose `relay://jobs/{operation}` link it follows (D5). */
  served?: McpAppServedOperation[];
}

/** One relay operation whose forward carries a view's service. */
export interface McpAppServedOperation {
  server: string;
  operation: string;
  site?: string;
}

/** The session event telling the UI a view's service ended its live connection (D5). */
export interface McpAppServiceClosedEvent {
  session_id: string;
  app_instance_id: string;
  code: number | null;
  reason: string;
}

/** The record's mode and pin after `PUT …/display-mode` or `PUT …/pin`. */
export interface McpAppPlacementState {
  display_mode: McpAppDisplayMode;
  pinned: boolean;
}

/** One file a view's `ui/download-file` saved into the session's workspace (MA16). */
export interface McpAppSavedDownload {
  name: string;
  /** Workspace-relative path. */
  path: string;
  /** Empty when the file was saved but could not be registered as an artifact. */
  artifact_id: string;
  artifact_skipped?: string;
}

export interface McpAppIdentity {
  sessionId: string;
  appInstanceId: string;
  dataRef: string;
}

export interface McpAppMessageAcknowledgement {
  message_id: string;
  delivery: string;
  state: string;
}

/** One tool a view lists over `tools/list` (draft "App-Provided Tools"). */
export interface McpAppViewTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
}

export interface McpAppToolsAcknowledgement {
  offered: string[];
  reason?: string;
  message?: string;
}

/** The session event asking the surface holding an app to run one of its view's tools. */
export interface McpAppToolCallEvent {
  session_id: string;
  app_instance_id: string;
  call_id: string;
  name: string;
  arguments: Record<string, unknown>;
}

/** The session event asking the surface holding a view for a snapshot of it (CM1). */
export interface McpAppLookEvent {
  session_id: string;
  app_instance_id: string;
  call_id: string;
  /** The longest side of the image, in pixels. */
  max_side: number;
}

/**
 * What the browser draws, for `PUT /v1/sessions/{sid}/file-views/{view_id}` (FV-D3): a file (a
 * 3D model the file viewer draws), or a plugin's tab, which has `view` in place of a path.
 */
export interface FileViewFile {
  workspace_id: string;
  path: string;
  name: string;
  /** The kind of view, in words the agent reads ("3D model"). */
  kind: string;
  /** `<plugin>/<view>` of a tab. */
  view?: string;
}

/** The agent looks at a file view: the `file_view_look` session event (FV-D3). */
export interface FileViewLookEvent {
  session_id: string;
  view_id: string;
  call_id: string;
  max_side: number;
}

/** One gap in a view snapshot: what was not painted, and the typed reason. */
export interface McpAppSnapshotSkip {
  what: string;
  reason: string;
  count?: number;
}

/** A snapshot of a view, taken by CLIO's sandbox document, or why none was taken. */
export type McpAppSnapshot =
  | {
      /** A PNG data URL. */
      image: string;
      /** The view's size on screen, in CSS pixels, and the image's scale to it. */
      width: number;
      height: number;
      scale: number;
      painted: Record<string, number>;
      skipped: McpAppSnapshotSkip[];
    }
  | { error: { reason: string; message: string } };

/** A call that opens an MCP App: a server, one of its tools and the arguments. */
export interface McpAppCall {
  server: string;
  tool: string;
  arguments: Record<string, unknown>;
}

/** A view opened from a call (the reopen answer), with the server tools the view may call. */
export type McpAppOpenFromCallResult = McpAppReopenResult & { serverTools: string[] };

/** Typed reason a live view or service-backed asset disconnected. */
export type ClosedViewReason = 'run_ended' | 'server_stopped' | 'replaced' | 'expired' | 'closed';

/** One image frame captured by CLIO while a view or service was live. */
export interface ClosedViewFrame {
  frame_id: string;
  index: number;
  captured_at: string;
  mime_type: string;
  width?: number | null;
  height?: number | null;
  bytes?: number | null;
  source?: string;
  url: string;
}

export interface ClosedViewSupportingFile {
  path: string;
  label?: string;
}

/**
 * Typed record of a closed MCP App view or disconnected service-backed file,
 * carrying its identity, site, data paths, closed reason, and any kept frames.
 */
export interface ClosedViewRecord {
  app_instance_id: string;
  service_name: string;
  tool_name: string;
  label: string;
  site: string;
  data_paths: string[];
  supporting_files?: ClosedViewSupportingFile[];
  view_details?: Record<string, string>;
  run_id: string;
  reason: ClosedViewReason;
  reason_code: string;
  message: string;
  can_reopen?: boolean;
  closed_at: string;
  frames: ClosedViewFrame[];
  last_frame: ClosedViewFrame | null;
  frames_cap?: number;
  frames_dropped?: number;
}
