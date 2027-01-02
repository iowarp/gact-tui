import { createContext } from 'react';
import type { Artifact } from '@clio/core/v3';

/** Where a document that is read lies, for the pictures it names beside it. */
export interface DocumentPlace {
  workspaceId: string;
  /** Its path in the workspace. */
  path: string;
}

export const DocumentPlaceContext = createContext<DocumentPlace | undefined>(undefined);

/** The workspace file a picture's address in a document means; a `/` starts at the workspace. */
export function besideDocument(document: string, address: string): string | undefined {
  // The address a printed document has too, so both read the same file.
  const folder = document.split(/[\\/]/u).map(encodeURIComponent).join('/');
  try {
    const url = new URL(address, `https://document.invalid/${folder}`);
    if (url.host !== 'document.invalid') return undefined;
    return decodeURIComponent(url.pathname).replace(/^\/+/u, '') || undefined;
  } catch {
    return undefined;
  }
}

/** The workspace file an artifact is, when its bytes are read from there and not from a copy. */
export function artifactPlace(artifact: Artifact): DocumentPlace | undefined {
  const [, workspace, query] =
    /^\/v1\/workspaces\/([^/?#]+)\/files\/read\?(.*)$/u.exec(artifact.fetch_path ?? '') ?? [];
  const path = new URLSearchParams(query).get('path');
  return workspace && path ? { workspaceId: decodeURIComponent(workspace), path } : undefined;
}
