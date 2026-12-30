import { ViewProtocolError } from '@clio/core/v3';

/**
 * What this version of the app has no answer for: saving a proposal, a plugin's own tools, and
 * A2UI actions of a page. Refused with a reason a page can show, never left waiting.
 */
export function unanswered(what: string): () => never {
  return () => {
    throw new ViewProtocolError('unavailable', `${what} from a page is not available here.`);
  };
}
