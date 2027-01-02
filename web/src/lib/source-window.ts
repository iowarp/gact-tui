import { createContext } from 'react';

/** A windowed file's next-window request, consumed by the source list as it nears its end. */
export const SourceWindowContext = createContext<{ onEndReached?: () => void } | undefined>(
  undefined,
);
