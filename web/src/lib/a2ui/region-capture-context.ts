import { createContext } from 'react';
import type { RegionCapture } from '@clio/view-kit/a2ui/host';

/** Marking regions of a surface; `A2uiRegionCaptureProvider` gives it. */
export const A2uiRegionCaptureContext = createContext<RegionCapture | undefined>(undefined);
