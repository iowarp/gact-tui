import type { MeshReaders } from '@clio/view-kit/mesh/formats';

/** The app's own decoders: Draco from `web/public/draco/`, and STEP, which loads when one opens. */
export const MESH_READERS: MeshReaders = {
  dracoPath: '/draco/',
  readStep: async (bytes) => (await import('./cad-step')).readStepModel(bytes),
};
