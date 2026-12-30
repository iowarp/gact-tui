import { dispatchPluginUpdateFrame } from '@/lib/plugin-updates';
import type { TransportFrame } from '@clio/core/v3';
import { dispatchA2uiVisualRequestFrame } from '@/components/clio/a2ui-viewer-reporter';
import { dispatchFileViewLookFrame } from '@/components/clio/file-view-look';
import { dispatchMcpAppServiceClosedFrame } from '@/components/clio/mcp-app-link';
import {
  dispatchMcpAppClosedFrame,
  dispatchMcpAppShownFrame,
} from '@/components/clio/mcp-app-live-set';
import { dispatchMcpAppLookFrame } from '@/components/clio/mcp-app-look';
import { dispatchMcpAppToolCallFrame } from '@/components/clio/mcp-app-view-tools';
import { dispatchPluginTabFrame } from '@/lib/a2ui/plugin-tab-store';
import { dispatchServerSurfaceRefusalFrame } from '@/lib/a2ui/server-surface-refusals';
import { dispatchMemoryChangeFrame } from '@/lib/streaming/memory-events';
import { dispatchWorkbenchRevealFrame } from '@/lib/streaming/workbench-reveal';

/** Route one session SSE frame to the live UI surface/view dispatchers. */
export function dispatchSessionUiFrames(
  frame: TransportFrame,
  sessionId: string,
  options: { live?: boolean; connectedAt?: number; scope?: string } = {},
): void {
  dispatchMcpAppToolCallFrame(frame);
  dispatchMcpAppLookFrame(frame);
  dispatchFileViewLookFrame(frame);
  dispatchA2uiVisualRequestFrame(frame);
  dispatchMcpAppClosedFrame(frame);
  dispatchMcpAppServiceClosedFrame(frame);
  dispatchMcpAppShownFrame(frame);
  dispatchPluginTabFrame(frame, sessionId);
  dispatchPluginUpdateFrame(frame, sessionId, options);
  dispatchWorkbenchRevealFrame(frame, sessionId);
  dispatchServerSurfaceRefusalFrame(frame, sessionId);
  dispatchMemoryChangeFrame(frame, options);
}
