import { z } from 'zod';
import type {
  ClosedViewRecord,
  McpAppCall,
  McpAppDescriptor,
  McpAppDisplayMode,
  McpAppIdentity,
  McpAppMessageAcknowledgement,
  McpAppToolsAcknowledgement,
  McpAppViewTool,
  McpAppPlacementState,
  McpAppSavedDownload,
  McpAppSnapshot,
  McpAppOpenFromCallResult,
  FileViewFile,
} from './mcp-app-domain.js';
import { InteractionRepository } from './interaction-repository.js';
import { readBytesPath } from './artifact-custody.js';
import { decodeMcpAppReopen, type McpAppReopenResult } from './mcp-app-reopen.js';
import { requestViewCall } from './view-call-pending.js';

const descriptorSchema = z.object({
  protocol_version: z.string(),
  resource: z.object({
    uri: z.string(),
    mime_type: z.string(),
    html: z.string(),
    csp: z.record(z.string(), z.unknown()).default({}),
    permissions: z.record(z.string(), z.unknown()).default({}),
  }),
  tool_input: z.record(z.string(), z.unknown()).default({}),
  tool_result: z.record(z.string(), z.unknown()).default({}),
  sandbox_url: z.string().url(),
  display_mode: z.enum(['inline', 'fullscreen']).default('inline'),
  pinned: z.boolean().default(false),
  service_url: z.string().url().nullable().optional(),
  service_refusal: z.object({ reason: z.string(), message: z.string() }).nullable().optional(),
  csp_refused: z
    .array(z.object({ directive: z.string(), source: z.string(), reason: z.string() }))
    .optional(),
  served: z
    .array(z.object({ server: z.string(), operation: z.string(), site: z.string().optional() }))
    .optional()
    .catch(undefined),
});

const placementSchema = z.object({
  display_mode: z.enum(['inline', 'fullscreen']),
  pinned: z.boolean(),
});

const downloadSchema = z.object({
  files: z.array(
    z.object({
      name: z.string(),
      path: z.string(),
      artifact_id: z.string(),
      artifact_skipped: z.string().optional(),
    }),
  ),
});

const acknowledgementSchema = z.object({
  message_id: z.string(),
  delivery: z.string(),
  state: z.string(),
});

const appToolsAcknowledgementSchema = z.object({
  offered: z.array(z.string()).default([]),
  reason: z.string().optional(),
  message: z.string().optional(),
});
const serverToolsSchema = z.array(z.string()).default([]);

const closedViewReasonSchema = z
  .enum(['run_ended', 'server_stopped', 'replaced', 'expired', 'closed'])
  .catch('closed');

export const closedViewFrameSchema = z.object({
  frame_id: z.string(),
  index: z.number().int().nonnegative().default(0),
  captured_at: z.string().default(''),
  mime_type: z.string().default('image/png'),
  width: z.number().int().positive().nullable().optional(),
  height: z.number().int().positive().nullable().optional(),
  bytes: z.number().int().nonnegative().nullable().optional(),
  source: z.string().optional(),
  url: z.string(),
});

const closedViewSupportingFileSchema = z.object({
  path: z.string(),
  label: z
    .string()
    .nullish()
    .transform((value) => value ?? ''),
});

export const closedViewRecordSchema = z.object({
  app_instance_id: z.string().default(''),
  service_name: z.string().default(''),
  tool_name: z.string().default(''),
  label: z.string().default(''),
  site: z
    .string()
    .nullish()
    .transform((value) => value ?? ''),
  data_paths: z.array(z.string()).default([]),
  supporting_files: z.array(closedViewSupportingFileSchema).default([]),
  view_details: z.record(z.string(), z.string()).default({}),
  run_id: z
    .string()
    .nullish()
    .transform((value) => value ?? ''),
  reason: closedViewReasonSchema,
  reason_code: z.string().default('mcp_app_closed'),
  message: z.string().default(''),
  can_reopen: z.boolean().optional(),
  closed_at: z.string().default(''),
  frames: z.array(closedViewFrameSchema).default([]),
  last_frame: closedViewFrameSchema.nullable().default(null),
  frames_cap: z.number().int().nonnegative().optional(),
  frames_dropped: z.number().int().nonnegative().optional(),
});

const closedViewEnvelopeSchema = z.object({
  closed_view: closedViewRecordSchema,
});

/**
 * Extract a typed `ClosedViewRecord` from an error's `details` payload
 * (`{ closed_view: ... }`), an SSE event payload, or a raw record object.
 */
export function extractClosedViewRecord(value: unknown): ClosedViewRecord | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const candidate =
    'closed_view' in value ? (value as { closed_view?: unknown }).closed_view : value;
  if (!candidate || typeof candidate !== 'object') return undefined;
  // Require at least one defining closed-view field so unrelated error details don't match.
  const rec = candidate as Record<string, unknown>;
  if (
    typeof rec.reason !== 'string' &&
    typeof rec.reason_code !== 'string' &&
    typeof rec.service_name !== 'string' &&
    typeof rec.app_instance_id !== 'string'
  ) {
    return undefined;
  }
  const parsed = closedViewRecordSchema.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

function appPath(identity: McpAppIdentity, suffix = ''): string {
  const session = encodeURIComponent(identity.sessionId);
  const app = encodeURIComponent(identity.appInstanceId);
  const dataRef = encodeURIComponent(identity.dataRef);
  return `/v1/sessions/${session}/mcp-apps/${app}${suffix}?data_ref=${dataRef}`;
}

function fileViewPath(sessionId: string, viewId: string, suffix = ''): string {
  return `/v1/sessions/${encodeURIComponent(sessionId)}/file-views/${encodeURIComponent(viewId)}${suffix}`;
}

/** Typed access to one server-owned MCP App capability. */
export class McpAppRepository extends InteractionRepository {
  public mcpAppDescriptor(
    identity: McpAppIdentity,
    signal?: AbortSignal,
  ): Promise<McpAppDescriptor> {
    return requestViewCall(this.transport, {
      method: 'GET',
      path: appPath(identity),
      decode: (value) => descriptorSchema.parse(value),
      signal,
    });
  }

  /** Read the typed closed-view record (and kept frames) for an ended MCP App view. */
  public closedMcpApp(
    identity: McpAppIdentity,
    signal?: AbortSignal,
  ): Promise<ClosedViewRecord> {
    return this.transport.request({
      method: 'GET',
      path: appPath(identity, '/closed'),
      decode: (value) => closedViewEnvelopeSchema.parse(value).closed_view,
      signal,
    });
  }

  /** Fetch one kept frame's bytes through the authenticated session transport. */
  public closedMcpAppFrameBytes(url: string, signal?: AbortSignal): Promise<Uint8Array> {
    return readBytesPath(this.transport, url, signal);
  }

  public callMcpAppTool(
    identity: McpAppIdentity,
    request: { name: string; arguments?: Record<string, unknown> },
    signal?: AbortSignal,
  ): Promise<unknown> {
    return requestViewCall(this.transport, {
      method: 'POST',
      path: appPath(identity, '/tools/call'),
      body: request,
      decode: (value) => value,
      signal,
    });
  }

  public readMcpAppResource(
    identity: McpAppIdentity,
    uri: string,
    signal?: AbortSignal,
  ): Promise<unknown> {
    return requestViewCall(this.transport, {
      method: 'POST',
      path: appPath(identity, '/resources/read'),
      body: { uri },
      decode: (value) => value,
      signal,
    });
  }

  public updateMcpAppModelContext(
    identity: McpAppIdentity,
    context: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown> {
    return this.transport.request({
      method: 'PUT',
      path: appPath(identity, '/model-context'),
      body: context,
      decode: (value) => value,
      signal,
    });
  }

  public postMcpAppMessage(
    identity: McpAppIdentity,
    message: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<McpAppMessageAcknowledgement> {
    return this.transport.request({
      method: 'POST',
      path: appPath(identity, '/messages'),
      body: message,
      decode: (value) => acknowledgementSchema.parse(value),
      signal,
    });
  }

  /** Whether CLIO still holds the view; a closed view is `false`, not an error. */
  public mcpAppLive(identity: McpAppIdentity, signal?: AbortSignal): Promise<boolean> {
    return this.transport.request({
      method: 'GET',
      path: appPath(identity, '/live'),
      decode: (value) => z.object({ live: z.boolean() }).parse(value).live,
      signal,
    });
  }

  /** Record where the App's one frame is (MA4); `fullscreen` pins the record (MA6). */
  public setMcpAppDisplayMode(
    identity: McpAppIdentity,
    mode: McpAppDisplayMode,
    signal?: AbortSignal,
  ): Promise<McpAppPlacementState> {
    return this.transport.request({
      method: 'PUT',
      path: appPath(identity, '/display-mode'),
      body: { mode },
      decode: (value) => placementSchema.parse(value),
      signal,
    });
  }

  /** Replay a view's saved opening call; a failed replay is a result, not a throw. */
  public reopenMcpApp(
    sessionId: string,
    appInstanceId: string,
    signal?: AbortSignal,
  ): Promise<McpAppReopenResult> {
    return requestViewCall(this.transport, {
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/mcp-apps/reopen`,
      body: { app_instance_id: appInstanceId },
      decode: decodeMcpAppReopen,
      signal,
    });
  }

  /**
   * Make a call that opens a view, for an A2UI surface (MA20), through the reopen
   * route's call form. The surface holds the call, so it is not saved on the session.
   * The answer is the reopen answer plus the server's tools the view may call.
   */
  public openMcpAppFromCall(
    sessionId: string,
    call: McpAppCall,
    signal?: AbortSignal,
  ): Promise<McpAppOpenFromCallResult> {
    return requestViewCall(this.transport, {
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/mcp-apps/reopen`,
      body: { call, save: false },
      decode: (value) => ({
        ...decodeMcpAppReopen(value),
        serverTools: serverToolsSchema.parse(
          (value as { server_tools?: unknown } | null)?.server_tools,
        ),
      }),
      signal,
    });
  }

  /** Pin or unpin an App mounted in an A2UI surface (MA5/MA6). */
  public pinMcpApp(
    identity: McpAppIdentity,
    pinned: boolean,
    signal?: AbortSignal,
  ): Promise<McpAppPlacementState> {
    return this.transport.request({
      method: 'PUT',
      path: appPath(identity, '/pin'),
      body: { pinned },
      decode: (value) => placementSchema.parse(value),
      signal,
    });
  }

  /** Save a view's `ui/download-file` contents into the session's workspace (MA16). */
  public saveMcpAppDownload(
    identity: McpAppIdentity,
    params: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<{ files: McpAppSavedDownload[] }> {
    return this.transport.request({
      method: 'POST',
      path: appPath(identity, '/downloads'),
      body: params,
      decode: (value) => downloadSchema.parse(value),
      signal,
    });
  }

  /** What the view offers now (MA11); an empty list withdraws its tools. */
  public updateMcpAppTools(
    identity: McpAppIdentity,
    tools: McpAppViewTool[],
    holder?: string,
    signal?: AbortSignal,
  ): Promise<McpAppToolsAcknowledgement> {
    return this.transport.request({
      method: 'PUT',
      path: appPath(identity, '/app-tools'),
      body: holder ? { tools, holder } : { tools },
      decode: (value) => appToolsAcknowledgementSchema.parse(value),
      signal,
    });
  }

  /** The view's answer to one agent call of its tool (MA13). */
  public postMcpAppToolResult(
    identity: McpAppIdentity,
    callId: string,
    answer: { result: Record<string, unknown> } | { error: { message: string } },
    signal?: AbortSignal,
  ): Promise<unknown> {
    return this.transport.request({
      method: 'POST',
      path: appPath(identity, `/app-tool-results/${encodeURIComponent(callId)}`),
      body: answer,
      decode: (value) => value,
      signal,
    });
  }

  /** This surface holds the view (or let it go), so the agent can look at it (CM1). */
  public setMcpAppShown(
    identity: McpAppIdentity,
    holder: string,
    shown: boolean,
    signal?: AbortSignal,
  ): Promise<unknown> {
    return this.transport.request({
      method: 'PUT',
      path: appPath(identity, '/shown'),
      body: { holder, shown },
      decode: (value) => value,
      signal,
    });
  }

  /** The snapshot for one agent look at the view (CM1). */
  public postMcpAppLook(
    identity: McpAppIdentity,
    callId: string,
    snapshot: McpAppSnapshot,
    signal?: AbortSignal,
  ): Promise<unknown> {
    return this.transport.request({
      method: 'POST',
      path: appPath(identity, `/looks/${encodeURIComponent(callId)}`),
      body: snapshot,
      decode: (value) => value,
      signal,
    });
  }

  /** A mount of a client-rendered file view loaded (or let it go), with its view state
   * as readable lines; the agent can look at it while a mount holds it (FV-D3). */
  public setFileViewShown(
    sessionId: string,
    viewId: string,
    body: { holder: string; shown: boolean; file?: FileViewFile; state?: string[] },
    signal?: AbortSignal,
  ): Promise<unknown> {
    return this.transport.request({
      method: 'PUT',
      path: fileViewPath(sessionId, viewId),
      body,
      decode: (value) => value,
      signal,
    });
  }

  /** The snapshot, and the view state then, for one agent look at a file view (FV-D3). */
  public postFileViewLook(
    sessionId: string,
    viewId: string,
    callId: string,
    answer: McpAppSnapshot & { state?: string[] },
    signal?: AbortSignal,
  ): Promise<unknown> {
    return this.transport.request({
      method: 'POST',
      path: fileViewPath(sessionId, viewId, `/looks/${encodeURIComponent(callId)}`),
      body: answer,
      decode: (value) => value,
      signal,
    });
  }

  public closeMcpApp(identity: McpAppIdentity, signal?: AbortSignal): Promise<unknown> {
    return this.transport.request({
      method: 'DELETE',
      path: appPath(identity),
      decode: (value) => value,
      signal,
    });
  }
}
