import type { ViewFileSource, ViewOpening } from '@clio/core/v3';

/** A file a plugin's viewer showed in a conversation. */
export interface ShownFile {
  /** `<plugin>/<view>`: the person may have picked another than what opens such files. */
  view: string;
  source: ViewFileSource;
  name: string;
}

/** Since the app started, by conversation: an export of it has them too. */
const shown = new Map<string, Map<string, ShownFile>>();

export function fileWasShown(opening: ViewOpening, source: ViewFileSource | null): void {
  const { file, session_id: sessionId, view } = opening;
  if (!file || !source || !sessionId) return;
  const files = shown.get(sessionId) ?? new Map<string, ShownFile>();
  shown.set(sessionId, files);
  files.set(JSON.stringify(source), { view, source, name: file.name });
}

export function filesShownIn(sessionId: string): ShownFile[] {
  return [...(shown.get(sessionId)?.values() ?? [])];
}
