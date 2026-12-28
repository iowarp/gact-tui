import type {
  ExecutionProvenanceOptions,
  ExecutionProvenanceResult,
  ExecutionProvenanceScope,
  ProvenanceProvidersResult,
} from './execution-provenance-domain.js';
import {
  executionProvenanceSchema,
  provenanceProvidersSchema,
} from './execution-provenance-schemas.js';
import { AdministrationRepository } from './administration-repository.js';
import { conditionalRequest, type ConditionalReadResult } from './transport.js';

/**
 * Thrown when an execution-provenance response fails to confirm the requested
 * scope (for example an older server ignoring `scope=active` and returning
 * unscoped audit records).
 */
export class ExecutionProvenanceScopeError extends Error {
  public readonly code = 'execution_provenance_scope_mismatch' as const;
  public readonly requestedScope: ExecutionProvenanceScope;
  public readonly receivedScope?: ExecutionProvenanceScope;

  public constructor(
    requestedScope: ExecutionProvenanceScope,
    receivedScope: ExecutionProvenanceScope | undefined,
  ) {
    super(
      receivedScope
        ? `Execution provenance returned scope "${receivedScope}" for requested scope "${requestedScope}".`
        : `Execution provenance did not confirm requested scope "${requestedScope}".`,
    );
    this.name = 'ExecutionProvenanceScopeError';
    this.requestedScope = requestedScope;
    this.receivedScope = receivedScope;
  }
}

/** Verify a decoded provenance payload matches the requested scope contract. */
export function assertProvenanceScope(
  result: ExecutionProvenanceResult,
  requestedScope?: ExecutionProvenanceScope,
): ExecutionProvenanceResult {
  if (requestedScope === 'active') {
    if (result.scope !== 'active') {
      throw new ExecutionProvenanceScopeError('active', result.scope);
    }
    return result;
  }
  if (requestedScope === 'audit' && result.scope !== undefined && result.scope !== 'audit') {
    throw new ExecutionProvenanceScopeError('audit', result.scope);
  }
  return result;
}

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
      decode: (value) => assertProvenanceScope(executionProvenanceSchema.parse(value), options.scope),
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
        decode: (value) =>
          assertProvenanceScope(executionProvenanceSchema.parse(value), options.scope),
        signal,
      },
      options.ifNoneMatch,
    );
  }
}
