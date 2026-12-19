import { z } from 'zod';
import { McpAppRepository } from './mcp-app-repository.js';
import type { ToolInvocation } from './domain.js';
import { toolInvocationSchema } from './schemas.js';
import { sessionWorkSchema, type SessionWork } from './work-state.js';

const pageSchema = z.object({
  text: z.string(),
  cursor: z.number().int().nonnegative(),
  next_cursor: z.number().int().nonnegative().nullable(),
  total_chars: z.number().int().nonnegative(),
});

const sessionToolsSchema = z.object({
  tools: z.array(toolInvocationSchema).default([]),
  missing: z.array(z.string()).default([]),
});

export interface HostThemeVariant {
  tokens: Record<string, string>;
  fonts: Record<string, string>;
  length: Record<string, string>;
}

export interface HostThemeSnapshot extends HostThemeVariant {
  theme_id: string;
  color_scheme: 'light' | 'dark';
  variants: {
    light: HostThemeVariant;
    dark: HostThemeVariant;
  };
}

/** On-demand semantic content transport; independent of model observations. */
export class PresentationRepository extends McpAppRepository {
  /** Publish resolved appearance tokens so pages served by plugins match CLIO's theme. */
  public publishHostTheme(snapshot: HostThemeSnapshot, signal?: AbortSignal): Promise<void> {
    return this.transport.request({
      method: 'PUT',
      path: '/v1/host/theme',
      body: snapshot,
      decode: () => undefined,
      signal,
    });
  }
  /** Read retained work state without changing the agent's execution. */
  public sessionWork(sessionId: string, cursor = 0, signal?: AbortSignal): Promise<SessionWork> {
    return this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/work?cursor=${cursor}`,
      decode: (value) => sessionWorkSchema.parse(value),
      signal,
    });
  }

  /** Save the person's edit of the session plan; the agent sees it at its next step. */
  public saveSessionPlan(sessionId: string, content: string, signal?: AbortSignal): Promise<void> {
    return this.transport.request({
      method: 'PUT',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/plan`,
      body: { content },
      decode: () => undefined,
      signal,
    });
  }

  public toolPresentationContent(
    sessionId: string,
    callId: string,
    blockId: string,
    cursor: number,
    signal?: AbortSignal,
    resultSha256?: string,
  ) {
    return this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/tools/${encodeURIComponent(callId)}/presentation/${encodeURIComponent(blockId)}?cursor=${cursor}${resultSha256 ? `&result_sha256=${encodeURIComponent(resultSha256)}` : ''}`,
      decode: (value) => pageSchema.parse(value),
      signal,
    });
  }

  /** Hydrate full tool invocations whose bodies were omitted from a paged `/messages` response. */
  public sessionTools(
    sessionId: string,
    ids: readonly string[],
    signal?: AbortSignal,
  ): Promise<{ tools: ToolInvocation[]; missing: string[] }> {
    const query = ids.map(encodeURIComponent).join(',');
    return this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(sessionId)}/tools?ids=${query}`,
      decode: (value) => sessionToolsSchema.parse(value),
      signal,
    });
  }
}
