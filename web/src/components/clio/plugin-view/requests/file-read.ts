import type { ClioRepository, ViewAddress } from '@clio/core/v3';
import type { PageRequests } from '../view-bridge';
import { asViewFailure } from './failure';

/** `clio/file/read`: one range of the open file, a companion or an artifact, as raw bytes. */
export function fileRead(
  repository: ClioRepository,
  view: ViewAddress,
): PageRequests['clio/file/read'] {
  return (asked, { signal }) =>
    repository.readViewFile(view, asked, signal).catch((error: unknown) => {
      throw asViewFailure(error);
    });
}
