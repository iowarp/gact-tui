import { z } from 'zod';
import { PromptRepository } from './prompt-repository.js';

/**
 * Memory-search hits requested when a caller does not name a budget.
 * Unit: hits. Sized for a full results panel; compact surfaces such as the
 * command menu pass a smaller value of their own.
 */
const MEMORY_SEARCH_LIMIT = 50;

export interface MessageSearchHit {
  message_id: string;
  part_id?: string;
  snippet: string;
  score?: number;
}

export interface MemorySearchHit {
  session_id: string;
  session_title: string;
  workspace_id: string;
  message_id: string;
  part_id?: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  created_at: string;
  updated_at?: string;
  text: string;
  score: number;
  match_terms: string[];
  metadata: Record<string, unknown>;
}

export interface MemorySearchResult {
  query: string;
  include_cross_session: boolean;
  searched_sessions: string[];
  hits: MemorySearchHit[];
  metadata: Record<string, unknown>;
}

export interface ContextSearchResult {
  session_id: string;
  query: string;
  semantic: boolean;
  hits: Array<{ scope: string; score: number }>;
}

const memorySearchSchema = z.object({
  query: z.string(),
  include_cross_session: z.boolean().default(false),
  searched_sessions: z.array(z.string()).default([]),
  hits: z.array(
    z.object({
      session_id: z.string(),
      session_title: z.string().default(''),
      workspace_id: z.string().default(''),
      message_id: z.string(),
      part_id: z.string().optional(),
      role: z.enum(['user', 'assistant', 'system', 'tool']),
      created_at: z.string(),
      updated_at: z.string().optional(),
      text: z.string(),
      score: z.number().default(0),
      match_terms: z.array(z.string()).default([]),
      metadata: z.record(z.unknown()).default({}),
    }),
  ),
  metadata: z.record(z.unknown()).default({}),
});

/** Authoritative message, memory, and context discovery routes. */
export class SearchRepository extends PromptRepository {
  public searchMemory(
    query: string,
    options: {
      sessionId?: string;
      workspaceId?: string;
      includeCrossSession?: boolean;
      limit?: number;
    } = {},
    signal?: AbortSignal,
  ): Promise<MemorySearchResult> {
    const params = new URLSearchParams({ query });
    if (options.sessionId) params.set('session_id', options.sessionId);
    if (options.workspaceId) params.set('workspace_id', options.workspaceId);
    if (options.includeCrossSession) params.set('include_cross_session', 'true');
    params.set('limit', String(options.limit ?? MEMORY_SEARCH_LIMIT));
    return this.transport.request({
      method: 'GET',
      path: `/v1/session-recall/search?${params.toString()}`,
      decode: (value) => memorySearchSchema.parse(value),
      signal,
    });
  }
}
