import { createContext } from 'react';

/** The canvas around a view: whether it covers the conversation, and covering it or not. */
export interface Enlarge {
  enlarged: boolean;
  set: (enlarged: boolean) => void;
}

/** Absent for a page in the left bar, which has the whole width already. */
export const WorkbenchEnlarge = createContext<Enlarge | undefined>(undefined);
