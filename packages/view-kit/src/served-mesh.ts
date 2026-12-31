/**
 * What a page gets at `@clio/view-kit-mesh.js`: the 3D viewport CLIO draws meshes with, the
 * readers of its formats, and all of three.js under its own names. A page has one three.js, so
 * one built with its own scene code points `three` at this file.
 *
 * Its panel and legend are React parts: the page links `view-kit-react.css`.
 */
import { parseMeshArtifact as parse, type MeshFormat, type MeshReaders } from './mesh/formats.js';

export * from 'three';
export * from './mesh/cache.js';
export * from './mesh/colormap.js';
export { MeshFormatError } from './mesh/formats.js';
export * from './mesh/framing.js';
export * from './mesh/legend.js';
export * from './mesh/mesh.js';
export * from './mesh/orbit-camera-controls.js';
export * from './mesh/scene.js';
export * from './mesh/snapshot.js';
export * from './mesh/sync.js';
export * from './mesh/view-state.js';

/** Draco's decoder, beside this file. */
const dracoPath = new URL(/* @vite-ignore */ './draco/', import.meta.url).href;

/**
 * Read a mesh file (GLB, glTF, OBJ, STL, PLY, FBX, 3MF, VTK, VTP or DRC; by its content when
 * `format` is left out) into what the viewport draws. STEP needs a reader of the page's own.
 */
export function parseMeshArtifact(
  bytes: Uint8Array,
  format?: MeshFormat,
  { readStep, materials }: Pick<MeshReaders, 'readStep'> & { materials?: Uint8Array } = {},
) {
  return parse(bytes, { dracoPath, readStep }, format, materials);
}
