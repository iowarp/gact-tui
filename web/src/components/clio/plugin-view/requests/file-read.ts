import type { ClioRepository, ViewAddress, ViewFileTarget } from '@clio/core/v3';
import type { PageRequests } from '../view-bridge';
import { asViewFailure } from './failure';

/**
 * `clio/file/read`: one range of the open file, a companion or an artifact, as raw bytes. `wasRead`
 * hears which version the page has now.
 */
export function fileRead(
  repository: ClioRepository,
  view: ViewAddress,
  wasRead: (target: ViewFileTarget, version: string) => void,
): PageRequests['clio/file/read'] {
  return async (asked, { signal }) => {
    try {
      const read = await repository.readViewFile(view, asked, signal);
      wasRead(asked.target, read.version);
      return read;
    } catch (error) {
      throw asViewFailure(error);
    }
  };
}
