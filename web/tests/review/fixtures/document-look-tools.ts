import type { Artifact, ToolInvocation } from '@clio/core/v3';
import recorded from './document-look-tools.json';

// How the agent looks at what it made: renders of a long HTML page, a paper, a build that fails, a
// sheet and a range, looks taken in CLIO's own browser, and files the browser does not open. The
// results are real runs on synthetic files, and the presentations are the agent's own presenters'.

export const documentLookTools = recorded.tools as unknown as ToolInvocation[];

const pictures = import.meta.glob<string>('./document-look/*.png', {
  query: '?url',
  import: 'default',
  eager: true,
});

/** The address of a picture one of these results has in the workspace. */
export function documentLookPicture(path: string): string | undefined {
  const name = (recorded.files as Record<string, string>)[path];
  return name ? pictures[`./document-look/${name}`] : undefined;
}

const looks = { art_look_whole: 'look-whole', art_look_without_text: 'look-without-text' };

/** The pictures the looks kept. */
export const documentLookArtifacts: Record<string, Artifact> = Object.fromEntries(
  Object.entries(looks).map(([id, name]) => [
    id,
    {
      id,
      session_id: 'parent',
      workspace_id: 'ws_review',
      name: `${name}.png`,
      media_type: 'image/png',
      uri: `artifact://${id}`,
    },
  ]),
);

export const documentLookArtifactUrls: Record<string, string> = Object.fromEntries(
  Object.entries(looks).map(([id, name]) => [id, pictures[`./document-look/${name}.png`]!]),
);
