import { createContext, useContext } from 'react';

/** True when rendered inside a CLIO School PracticeLayer sandbox. */
export const PracticeLayerContext = createContext(false);

export function usePracticeLayer(): boolean {
  return useContext(PracticeLayerContext);
}
