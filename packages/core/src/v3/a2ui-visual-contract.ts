import { z } from 'zod';

/**
 * Whether a viewer can be captured, reported as `state.readiness`. `loading` may still
 * become `ready`; `failed` is terminal for the view as reported, and `detail` carries
 * the renderer's own failure text (a chart's error, a map's tile failure).
 */
export type A2uiViewerReadinessState = 'ready' | 'loading' | 'failed';
export interface A2uiViewerReadiness {
  ready: boolean;
  state: A2uiViewerReadinessState;
  detail: string;
}

/** Renderer-local state is separate from the persistent definition revision. */
export interface A2uiViewerReport {
  viewer_id: string;
  surface_id: string;
  revision: number;
  view_revision: number;
  visible: boolean;
  ready: boolean;
  artifact_id: string;
  state: Record<string, unknown>;
  /**
   * The viewer claims on the session's push event. Sent only to a server whose reply
   * advertised push: an older server refuses any field it does not know.
   */
  push?: true;
  /** The viewer is unmounting, so its lease ends now. Sent only with `push`. */
  closed?: true;
}

/**
 * A server's push delivery (`a2ui_visual_request` events): a push viewer reports on
 * every change and every `keepalive_s`, and holds its lease for `lease_s`. Absent from
 * an older server's reply, whose viewers keep polling.
 */
export const a2uiViewerPushSchema = z.object({
  event: z.string(),
  lease_s: z.number().positive(),
  keepalive_s: z.number().positive(),
});
export type A2uiViewerPush = z.infer<typeof a2uiViewerPushSchema>;

export const a2uiCaptureRequestSchema = z.object({
  request_id: z.string(),
  surface_id: z.string(),
  revision: z.number().int(),
  view_revision: z.number().int(),
  component_id: z.string(),
  artifact_id: z.string(),
  data_model_update: z.object({ path: z.string(), value: z.unknown() }).optional(),
});
export type A2uiCaptureRequest = z.infer<typeof a2uiCaptureRequestSchema>;

/** A report's reply: the requests it claimed and, from a newer server, push delivery. */
export const a2uiViewerReplySchema = z.object({
  requests: z.array(a2uiCaptureRequestSchema),
  push: a2uiViewerPushSchema.optional(),
});
export type A2uiViewerReply = z.infer<typeof a2uiViewerReplySchema>;

/** The session event naming a viewer with a request to claim. */
export const A2UI_VISUAL_REQUEST_EVENT = 'a2ui_visual_request';
export interface A2uiCaptureReply {
  request_id: string;
  viewer_id: string;
  revision: number;
  view_revision: number;
  png_base64?: string;
  error?: string;
  previous_view_revision?: number;
}
