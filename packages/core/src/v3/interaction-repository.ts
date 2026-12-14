import type { PendingInteraction, PendingInteractionResponse } from './interaction-domain.js';
import { pendingInteractionListSchema } from './repository-decoders.js';
import { ComposerRepository } from './composer-repository.js';
import { conditionalRequest, type ConditionalReadResult } from './transport.js';

export interface PendingInteractionProjection {
  interactions: PendingInteraction[];
  degradations: { reason: string; detail: string }[];
  cursor?: string;
  unchanged?: boolean;
}

/** Normalized human-interaction projection and response routing. */
export class InteractionRepository extends ComposerRepository {
  /** Lists interactions attended by a root session and, optionally, its descendants. */
  public async pendingInteractions(
    rootSessionId: string,
    includeChildren = true,
    signal?: AbortSignal,
  ): Promise<PendingInteraction[]> {
    const result = await this.pendingInteractionProjection(rootSessionId, includeChildren, signal);
    return result.interactions;
  }

  /** Lists available responses together with typed reasons that the list is partial. */
  public async pendingInteractionProjection(
    rootSessionId: string,
    includeChildren = true,
    signal?: AbortSignal,
  ): Promise<PendingInteractionProjection> {
    const result = await this.transport.request({
      method: 'GET',
      path: `/v1/sessions/${encodeURIComponent(rootSessionId)}/interactions?include_children=${includeChildren}&include_recent_resolved=true&resolved_limit=20`,
      decode: (value) => pendingInteractionListSchema.parse(value),
      signal,
    });
    return result;
  }

  /** Conditional read supporting `cursor` digest and `If-None-Match` / HTTP 304. */
  public async pendingInteractionProjectionConditional(
    rootSessionId: string,
    options: { includeChildren?: boolean; cursor?: string; ifNoneMatch?: string } = {},
    signal?: AbortSignal,
  ): Promise<ConditionalReadResult<PendingInteractionProjection>> {
    const includeChildren = options.includeChildren ?? true;
    const cursorSuffix = options.cursor ? `&cursor=${encodeURIComponent(options.cursor)}` : '';
    return await conditionalRequest(
      this.transport,
      {
        method: 'GET',
        path: `/v1/sessions/${encodeURIComponent(rootSessionId)}/interactions?include_children=${includeChildren}&include_recent_resolved=true&resolved_limit=20${cursorSuffix}`,
        decode: (value) => pendingInteractionListSchema.parse(value),
        signal,
      },
      options.ifNoneMatch,
    );
  }

  /** Routes a response to the authoritative interaction owner through its attended root. */
  public respondInteraction(
    rootSessionId: string,
    interactionId: string,
    response: PendingInteractionResponse,
    signal?: AbortSignal,
  ): Promise<unknown> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/sessions/${encodeURIComponent(rootSessionId)}/interactions/${encodeURIComponent(interactionId)}/respond`,
      body: response,
      decode: (value) => value,
      signal,
    });
  }
}
