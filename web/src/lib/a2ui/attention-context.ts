import type { ContentSelection } from '@clio/core/v3';
import { createContext } from 'react';
import type { SurfaceAttention as KitAttention } from '@clio/view-kit/a2ui/host';

type Region = Extract<ContentSelection['selection'], { kind?: 'image_region' }>;

export interface SurfaceAttention extends KitAttention {
  image: (componentId: string | undefined, source: string, region: Region) => Promise<void>;
}

/** Adding to the attention set from a surface; `SurfaceAttentionProvider` gives it. */
export const SurfaceAttentionContext = createContext<SurfaceAttention | undefined>(undefined);
