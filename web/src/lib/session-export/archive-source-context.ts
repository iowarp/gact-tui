import { createContext } from 'react';
import type { ClioTransport } from '@clio/core/v3';

/** The archive's own reads, for what a saved page asks beyond its plugin's data and files. */
export const ArchiveSource = createContext<ClioTransport | undefined>(undefined);
