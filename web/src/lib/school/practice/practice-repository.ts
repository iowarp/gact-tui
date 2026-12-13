import { ClioRepository, type ClioTransport } from '@clio/core/v3';

/** Unresolvable practice endpoint; cannot touch any real local or remote agent. */
export const PRACTICE_ENDPOINT = 'https://practice.clio.invalid';

export function createPracticeRepository(transport: ClioTransport): ClioRepository {
  return new ClioRepository(transport);
}
