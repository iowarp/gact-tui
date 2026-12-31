import { createContext } from 'react';
import type { JsonValue } from '@clio/core/v3';
import type { SavedPageStart } from '@/lib/session-export/saved-page';

/** What a page in an exported conversation runs from, in the place of its address on a service. */
export interface SavedPageFrame {
  /** The frame's document. It asks for the rest with one message. */
  document: string;
  start: () => Promise<SavedPageStart>;
  settings: { settings?: JsonValue };
}

export const SavedPage = createContext<SavedPageFrame | undefined>(undefined);
