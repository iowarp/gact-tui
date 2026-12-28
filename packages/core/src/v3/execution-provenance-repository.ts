import type {
  ExecutionProvenanceOptions,
  ExecutionProvenanceResult,
  ProvenanceProvidersResult,
} from './execution-provenance-domain.js';
import {
  executionProvenanceSchema,
  provenanceProvidersSchema,
} from './execution-provenance-schemas.js';
import { AdministrationRepository } from './administration-repository.js';
import { conditionalRequest, type ConditionalReadResult } from './transport.js';

function executionProvenancePath(sessionId: string, options: ExecutionProvenanceOptions): string {
  const query = new URLSearchParams();
  if (options.provider) query.set('provider', options.provider);
  if (options.scope) query.set('scope', options.scope);
  if (options.includeChildren !== undefined) {
    query.set('include_children', String(options.includeChildren));
  }
  if (options.limit !== undefined) query.set('limit', String(options.limit));
  if (options.cursor) query.set('cursor', options.cursor);
  const suffix = query.size ? `?${query.toString()}` : '';
  return `/v1/sessions/${encodeURIComponent(sessionId)}/provenance/execution${suffix}`;
}

/** Provider-neutral execution provenance reads served by CLIO. */
export class ExecutionProvenanceRepository extends AdministrationRepository {
  public async provenanceProviders(signal?: AbortSignal): Promise<ProvenanceProvidersResult> {
    return await this.transport.request({
      method: 'GET',
      path: '/v1/provenance/providers',
      decode: (value) => provenanceProvidersSchema.parse(value),
      signal,
    });
  }

  public async executionProvenance(
    sessionId: string,
    options: ExecutionProvenanceOptions = {},
    signal?: AbortSignal,
  ): Promise<ExecutionProvenanceResult> {
    return await this.transport.request({
      method: 'GET',
      path: executionProvenancePath(sessionId, options),
      decode: (value) => executionProvenanceSchema.parse(value),
      signal,
    });
  }

  public async executionProvenanceConditional(
    sessionId: string,
    options: ExecutionProvenanceOptions & { ifNoneMatch?: string } = {},
    signal?: AbortSignal,
  ): Promise<ConditionalReadResult<ExecutionProvenanceResult>> {
    return await conditionalRequest(
      this.transport,
      {
        method: 'GET',
        path: executionProvenancePath(sessionId, options),
        decode: (value) => executionProvenanceSchema.parse(value),
        signal,
      },
      options.ifNoneMatch,
    );
  }
}
