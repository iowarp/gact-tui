import * as THREE from 'three';
import { turbo } from './mesh-viewport-colormap';
import { fitBoxDistance } from './mesh-viewport-framing';
import {
  selectTriangles,
  vertexValue,
  partOpacityGroups,
  type MeshPart,
  type MeshSelection,
  type MeshViewState,
  type ParsedFeaMesh,
} from './mesh-viewport-mesh';
import type { MeshBounds, MeshCameraState } from './mesh-viewport-sync';
import { OrbitCameraControls, safeOrbitDirection } from './orbit-camera-controls';

export type MeshUpAxis = 'x' | 'y' | 'z';

const NEUTRAL = new THREE.Color(0.72, 0.75, 0.79);
const HIGHLIGHT_ACCENT = new THREE.Color(0.22, 0.78, 1.0);
const DIMMED_NEUTRAL = new THREE.Color(0.3, 0.33, 0.38);
const DIMMED_PART_OPACITY = 0.16;
const ASSEMBLE_DURATION_MS = 750;
const UP: Record<MeshUpAxis, THREE.Vector3> = {
  x: new THREE.Vector3(1, 0, 0),
  y: new THREE.Vector3(0, 1, 0),
  z: new THREE.Vector3(0, 0, 1),
};

export interface MeshProbe {
  value?: number;
  x: number;
  y: number;
}

export interface MeshScreenBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface NormalizedMeshScreenBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The vertices of visible triangles that project inside a rectangle of the viewport. */
function projectedVertices(
  positions: ArrayLike<number>,
  visibleTriangleIndex: Uint32Array,
  camera: THREE.Camera,
  size: { width: number; height: number },
  box: MeshScreenBox,
): number[] {
  if (size.width <= 0 || size.height <= 0) return [];
  camera.updateMatrixWorld();
  const point = new THREE.Vector3();
  const inside: number[] = [];
  for (const vertex of visibleTriangleIndex) {
    const offset = vertex * 3;
    point.set(positions[offset]!, positions[offset + 1]!, positions[offset + 2]!).project(camera);
    if (point.z < -1 || point.z > 1) continue;
    const x = ((point.x + 1) * size.width) / 2;
    const y = ((1 - point.y) * size.height) / 2;
    if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) inside.push(vertex);
  }
  return inside;
}

/** Return stable node ids enclosed by a rectangle in the current camera projection. */
export function projectedMeshNodeIds(
  data: Pick<ParsedFeaMesh, 'positions' | 'nodeIndex'>,
  visibleTriangleIndex: Uint32Array,
  camera: THREE.Camera,
  size: { width: number; height: number },
  box: MeshScreenBox,
): number[] {
  const nodes = new Set<number>();
  for (const vertex of projectedVertices(data.positions, visibleTriangleIndex, camera, size, box)) {
    nodes.add(Math.round(data.nodeIndex[vertex] ?? vertex));
  }
  return [...nodes].sort((a, b) => a - b);
}

/**
 * A named part's label: its own name, then the nodes that hold it ("J1 in board"). A mesh a
 * CAD exporter named after its node with a running number (``lid_65`` under ``lid``) is that
 * node, so its sub-meshes read as the one part a person sees.
 */
export function meshPartLabel(part: Pick<MeshPart, 'name' | 'ancestors'>): string {
  const ancestors = part.ancestors ?? [];
  const numbered = ancestors[0] !== undefined && part.name.startsWith(`${ancestors[0]}_`)
    && /^\d+$/.test(part.name.slice(ancestors[0].length + 1));
  return [numbered ? '' : part.name, ...ancestors].filter(Boolean).join(' in ');
}

/**
 * Where each named part is, in the view's own frame (Y up, the model's units): the centre of
 * its bounding box, at most ``limit`` parts. A camera aimed by a producer is in this frame,
 * which is not always the file's (a CAD scene exported Z-up is turned to glTF's Y-up), so an
 * agent aims at a part from these rather than from the file's coordinates.
 */
export function meshPartCenters(
  data: Pick<ParsedFeaMesh, 'positions' | 'parts'>,
  limit = 64,
): Record<string, [number, number, number]> {
  const boxes = new Map<string, { min: number[]; max: number[] }>();
  for (const part of data.parts ?? []) {
    const label = meshPartLabel(part);
    if (!label) continue;
    const box = boxes.get(label) ?? { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
    for (let v = part.vertexStart; v < part.vertexStart + part.vertexCount; v += 1) {
      for (let k = 0; k < 3; k += 1) {
        const value = data.positions[v * 3 + k]!;
        if (value < box.min[k]!) box.min[k] = value;
        if (value > box.max[k]!) box.max[k] = value;
      }
    }
    boxes.set(label, box);
  }
  const centers: Record<string, [number, number, number]> = {};
  for (const [label, box] of [...boxes.entries()].slice(0, limit)) {
    if (!Number.isFinite(box.min[0]!)) continue;
    const round = (k: number) => Math.round(((box.min[k]! + box.max[k]!) / 2) * 1000) / 1000;
    centers[label] = [round(0), round(1), round(2)];
  }
  return centers;
}

/**
 * The model's named parts with geometry inside a rectangle, most of it first, so a mark
 * over a CAD scene names what it covers (``cutout_J1``, ``lid``) and not only vertex ids.
 */
export function projectedMeshParts(
  data: Pick<ParsedFeaMesh, 'positions' | 'parts'>,
  visibleTriangleIndex: Uint32Array,
  camera: THREE.Camera,
  size: { width: number; height: number },
  box: MeshScreenBox,
): string[] {
  const parts = (data.parts ?? []).filter((part) => meshPartLabel(part));
  if (!parts.length) return [];
  const starts = parts.map((part) => part.vertexStart);
  const covered = new Map<string, Set<number>>();
  for (const vertex of projectedVertices(data.positions, visibleTriangleIndex, camera, size, box)) {
    let low = 0;
    let high = parts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid]! <= vertex) low = mid;
      else high = mid - 1;
    }
    const part = parts[low]!;
    if (vertex < part.vertexStart || vertex >= part.vertexStart + part.vertexCount) continue;
    const label = meshPartLabel(part);
    const seen = covered.get(label) ?? new Set<number>();
    seen.add(vertex);
    covered.set(label, seen);
  }
  return [...covered.entries()]
    .sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0]))
    .map(([label]) => label);
}

/** The WebGL half of the viewport: renders on demand, never on a loop. */
export class MeshViewportScene {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(35, 1, 0.01, 1e6);
  private readonly controls: OrbitCameraControls;
  private readonly material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.62,
    metalness: 0.05,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  private readonly highlightMaterial = new THREE.MeshStandardMaterial({
    vertexColors: true,
    emissive: new THREE.Color(0x0ea5e9),
    emissiveIntensity: 0.52,
    roughness: 0.28,
    metalness: 0.08,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  private readonly edgeMaterial = new THREE.LineBasicMaterial({ transparent: true, opacity: 0.18 });
  private readonly highlightEdgeMaterial = new THREE.LineBasicMaterial({
    color: 0x7dd3fc,
    transparent: true,
    opacity: 0.92,
  });
  private readonly dimmedEdgeMaterial = new THREE.LineBasicMaterial({
    transparent: true,
    opacity: 0.08,
  });
  /** See-through copies of `material`, one per opacity a producer asked for. */
  private readonly fadedMaterials = new Map<number, THREE.MeshStandardMaterial>();
  private readonly raycaster = new THREE.Raycaster();
  private readonly resize: ResizeObserver;
  private data?: ParsedFeaMesh;
  private geometry?: THREE.BufferGeometry;
  private mesh?: THREE.Mesh;
  /** Feature edges, one set per part when the model names parts, so hiding a part hides its edges. */
  private edges: THREE.LineSegments[] = [];
  private edgesShown = true;
  private selectedPoints?: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private selection?: MeshSelection;
  private view: MeshViewState = { frame: 0 };
  private frame = 0;
  private applyingRemote = false;
  public onCameraChange?: (state: MeshCameraState) => void;

  public constructor(private readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.touchAction = 'none';
    container.appendChild(this.renderer.domElement);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.1));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, 1.4, 2);
    this.camera.add(key);
    this.scene.add(this.camera);
    this.controls = new OrbitCameraControls(this.camera, this.renderer.domElement, () => {
      this.requestRender();
      if (!this.applyingRemote) this.onCameraChange?.(this.cameraState());
    });
    this.resize = new ResizeObserver(() => this.fitCanvas());
    this.resize.observe(container);
    this.fitCanvas();
  }

  public setMesh(data: ParsedFeaMesh, edgeColor: string): void {
    this.clearMesh();
    this.data = data;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(data.positions), 3));
    geometry.setAttribute(
      'color',
      new THREE.BufferAttribute(new Float32Array(data.positions.length), 3),
    );
    geometry.setIndex(new THREE.BufferAttribute(data.triangles, 1));
    geometry.computeVertexNormals();
    this.geometry = geometry;
    this.mesh = new THREE.Mesh(geometry, this.material);
    this.scene.add(this.mesh);
    // Feature edges help read a smooth surface; a cell mesh already shades each face flat.
    if (data.topology === 'surface') {
      this.edgeMaterial.color.set(edgeColor);
      const parts = data.parts?.length
        ? data.parts
        : [{ triangleStart: 0, triangleCount: data.triangles.length / 3 }];
      for (const part of parts) {
        const outline = new THREE.BufferGeometry();
        outline.setAttribute('position', geometry.getAttribute('position'));
        outline.setIndex(
          new THREE.BufferAttribute(
            data.triangles.slice(
              part.triangleStart * 3,
              (part.triangleStart + part.triangleCount) * 3,
            ),
            1,
          ),
        );
        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(outline, 35),
          this.edgeMaterial,
        );
        outline.dispose();
        this.edges.push(edges);
        this.scene.add(edges);
      }
    }
    this.setView(this.view);
  }

  /** Recolor the feature edges, e.g. after a theme change. */
  public setEdgeColor(edgeColor: string): void {
    this.edgeMaterial.color.set(edgeColor);
    this.dimmedEdgeMaterial.color.set(edgeColor);
    this.requestRender();
  }

  /** Apply coloring, threshold, and frame; rebuilds the visible triangles and colors. */
  public setView(view: MeshViewState): MeshSelection | undefined {
    this.view = view;
    const data = this.data;
    const geometry = this.geometry;
    if (!data || !geometry) return undefined;
    const selection = selectTriangles(data, view);
    this.selection = selection;
    geometry.setIndex(new THREE.BufferAttribute(selection.index, 1));
    const colors = geometry.getAttribute('color') as THREE.BufferAttribute;
    const color = view.color;
    if (!color) {
      const highlighted = view.highlightParts;
      if (highlighted?.size && data.parts?.length) {
        for (let v = 0; v < colors.count; v += 1) {
          colors.setXYZ(v, DIMMED_NEUTRAL.r, DIMMED_NEUTRAL.g, DIMMED_NEUTRAL.b);
        }
        data.parts.forEach((part, partIndex) => {
          if (!highlighted.has(partIndex)) return;
          for (let v = part.vertexStart; v < part.vertexStart + part.vertexCount; v += 1) {
            colors.setXYZ(v, HIGHLIGHT_ACCENT.r, HIGHLIGHT_ACCENT.g, HIGHLIGHT_ACCENT.b);
          }
        });
      } else {
        for (let v = 0; v < colors.count; v += 1) {
          const base = data.baseColors;
          colors.setXYZ(
            v,
            base?.[v * 3] ?? NEUTRAL.r,
            base?.[v * 3 + 1] ?? NEUTRAL.g,
            base?.[v * 3 + 2] ?? NEUTRAL.b,
          );
        }
      }
    } else {
      const span = color.max > color.min ? color.max - color.min : 1;
      const paint = (vertex: number, cell: number) => {
        const [r, g, b] = turbo(
          (vertexValue(data, color.field, view.frame, vertex, cell) - color.min) / span,
        );
        colors.setXYZ(vertex, r, g, b);
      };
      if (color.field.location === 'cell') {
        // Cell faces own their corners, so each visible triangle paints its own vertices.
        for (let t = 0; t < selection.triangleCell.length; t += 1) {
          const cell = selection.triangleCell[t]!;
          for (let k = 0; k < 3; k += 1) paint(selection.index[t * 3 + k]!, cell);
        }
      } else {
        for (let v = 0; v < colors.count; v += 1) paint(v, -1);
      }
    }
    colors.needsUpdate = true;
    const hasHighlight = Boolean(view.highlightParts?.size && data.parts?.length);
    let effectiveOpacity = view.partOpacity;
    if (hasHighlight && data.parts?.length) {
      const merged = new Map<number, number>(view.partOpacity);
      data.parts.forEach((_part, index) => {
        if (!view.highlightParts!.has(index) && !merged.has(index)) {
          merged.set(index, DIMMED_PART_OPACITY);
        }
      });
      effectiveOpacity = merged;
    }
    this.applyPartOpacity(data, selection, effectiveOpacity, hasHighlight);
    // Feature edges belong to the whole surface; hide them while a threshold cuts it.
    this.edges.forEach((edges, part) => {
      edges.visible = this.edgesShown && !view.threshold && !view.hiddenParts?.has(part);
      edges.material = hasHighlight
        ? view.highlightParts!.has(part)
          ? this.highlightEdgeMaterial
          : this.dimmedEdgeMaterial
        : this.edgeMaterial;
    });
    this.requestRender();
    return selection;
  }

  /**
   * Draw the named parts see-through: one draw group per run of visible triangles, opaque
   * groups first so a faded shell blends over what it encloses.
   */
  private applyPartOpacity(
    data: ParsedFeaMesh,
    selection: MeshSelection,
    partOpacity: ReadonlyMap<number, number> | undefined,
    emphasizeOpaque = false,
  ): void {
    const geometry = this.geometry;
    const mesh = this.mesh;
    if (!geometry || !mesh) return;
    geometry.clearGroups();
    const opaqueMaterial = emphasizeOpaque ? this.highlightMaterial : this.material;
    if (!partOpacity?.size || !data.parts?.length) {
      mesh.material = opaqueMaterial;
      return;
    }
    const { levels, runs } = partOpacityGroups(data, selection, partOpacity);
    const materials: THREE.Material[] = [opaqueMaterial];
    for (const level of levels) {
      let faded = this.fadedMaterials.get(level);
      if (!faded) {
        faded = this.material.clone();
        faded.transparent = true;
        faded.opacity = level;
        faded.depthWrite = false;
        this.fadedMaterials.set(level, faded);
      }
      materials.push(faded);
    }
    for (const run of runs) geometry.addGroup(run.start * 3, run.count * 3, run.material);
    mesh.material = materials;
  }

  /** How strongly the feature edges show (0 to 1); a CAD part reads its edges at about half. */
  public setEdgeOpacity(opacity: number): void {
    this.edgeMaterial.opacity = opacity;
    this.requestRender();
  }

  /** Show or hide the feature edges drawn over the faces. */
  public setEdgesShown(shown: boolean): void {
    this.edgesShown = shown;
    this.setView(this.view);
  }

  /** Frame `bounds` from an isometric direction relative to `up`. */
  public frameBounds(bounds: MeshBounds, up: MeshUpAxis): void {
    const upVector = UP[up];
    const side = up === 'z' ? new THREE.Vector3(1, -1, 0) : new THREE.Vector3(1, 0, 1);
    const direction = side
      .normalize()
      .multiplyScalar(0.9)
      .add(upVector.clone().multiplyScalar(0.45))
      .normalize();
    this.frameFrom(bounds, direction, upVector);
  }

  /**
   * Frame `bounds` looking along `-direction` (unit, from the centre towards the camera)
   * with `up` as the screen's up. The camera moves at once: there is no animation.
   */
  public frameFrom(
    bounds: MeshBounds,
    direction: THREE.Vector3,
    upVector: THREE.Vector3,
    screenUpHint?: THREE.Vector3,
  ): void {
    const viewDirection = safeOrbitDirection(direction, upVector, screenUpHint);
    const { center, distance, radius } = fitBoxDistance(
      bounds,
      viewDirection,
      upVector,
      this.camera.fov,
      this.camera.aspect,
    );
    this.controls.setUp(upVector);
    // Generous planes: orbit zoom moves the camera well inside and beyond the fit.
    this.camera.near = Math.min(distance / 100, radius / 100);
    this.camera.far = (distance + radius) * 100;
    this.camera.position.copy(center).addScaledVector(viewDirection, distance);
    this.camera.updateProjectionMatrix();
    this.controls.target.copy(center);
    // Programmatic framing is not a user move, so it is not reported as one.
    this.applyingRemote = true;
    try {
      this.controls.update();
    } finally {
      this.applyingRemote = false;
    }
    this.requestRender();
  }

  /** Frame `bounds` again from where the camera looks now. */
  public fit(bounds: MeshBounds): void {
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    this.frameFrom(bounds, direction, this.camera.up.clone());
  }

  /** Keep the current orbit direction while moving into a dragged screen region. */
  public zoomToScreenBox(box: NormalizedMeshScreenBox): boolean {
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width <= 0 || height <= 0) return false;
    const boxWidth = Math.abs(box.right - box.left);
    const boxHeight = Math.abs(box.bottom - box.top);
    if (boxWidth <= 0 || boxHeight <= 0) return false;
    const currentTarget = this.controls.target.clone();
    const distance = this.camera.position.distanceTo(currentTarget);
    const visibleHeight = 2 * distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
    const visibleWidth = visibleHeight * this.camera.aspect;
    const centerX = (box.left + box.right) / 2 - 0.5;
    const centerY = 0.5 - (box.top + box.bottom) / 2;
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(this.camera.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.camera.quaternion);
    const offset = right
      .multiplyScalar(centerX * visibleWidth)
      .add(up.multiplyScalar(centerY * visibleHeight));
    const nextTarget = currentTarget.add(offset);
    const scale = Math.min(1, Math.max(boxWidth, boxHeight) * 1.5);
    const nextDistance = Math.max(distance * scale, 1e-3);
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(nextTarget);
    this.camera.position.copy(nextTarget).addScaledVector(direction, nextDistance);
    this.camera.near = Math.max(nextDistance / 1000, 1e-4);
    const meshRadius = this.data
      ? new THREE.Vector3(...this.data.bounds.min).distanceTo(
          new THREE.Vector3(...this.data.bounds.max),
        ) / 2
      : distance;
    this.camera.far = Math.max((nextDistance + meshRadius) * 100, 1);
    this.camera.updateProjectionMatrix();
    this.applyingRemote = true;
    try {
      this.controls.update();
    } finally {
      this.applyingRemote = false;
    }
    this.requestRender();
    return true;
  }

  public cameraState(): MeshCameraState {
    return {
      position: this.camera.position.toArray(),
      target: this.controls.target.toArray(),
      up: this.camera.up.toArray(),
      fov: this.camera.fov,
      zoom: this.camera.zoom,
    };
  }

  public applyCamera(state: MeshCameraState): void {
    this.applyingRemote = true;
    try {
      this.camera.position.fromArray(state.position);
      this.controls.target.fromArray(state.target);
      if (state.up) this.controls.setUp(new THREE.Vector3(...state.up));
      if (state.fov) this.camera.fov = state.fov;
      this.camera.zoom = state.zoom ?? 1;
      this.camera.updateProjectionMatrix();
      this.controls.update();
    } finally {
      this.applyingRemote = false;
    }
  }

  /** Field value under a canvas-relative point, interpolated inside the hit triangle. */
  public probe(x: number, y: number, field = this.view.color?.field): MeshProbe | undefined {
    const data = this.data;
    const selection = this.selection;
    if (!this.mesh || !data || !selection) return undefined;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return undefined;
    const pointer = new THREE.Vector2((x / rect.width) * 2 - 1, -(y / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(pointer, this.camera);
    const hit = this.raycaster.intersectObject(this.mesh, false)[0];
    if (!hit?.face || hit.faceIndex === undefined || hit.faceIndex === null) return undefined;
    if (!field) return { x, y };
    const cell = selection.triangleCell[hit.faceIndex] ?? -1;
    const frame = this.view.frame;
    const at = (v: number) => vertexValue(data, field, frame, v, cell);
    if (field.location === 'cell') return { value: at(hit.face.a), x, y };
    const { a, b, c } = hit.face;
    const bary = hit.barycoord;
    const value = bary ? at(a) * bary.x + at(b) * bary.y + at(c) * bary.z : at(a);
    return { value, x, y };
  }

  /** Select visible mesh vertices whose current screen positions lie in a dragged rectangle. */
  public nodesInScreenBox(box: MeshScreenBox): number[] {
    const data = this.data;
    const selection = this.selection;
    if (!data || !selection) return [];
    return projectedMeshNodeIds(
      data,
      selection.index,
      this.camera,
      {
        width: this.container.clientWidth,
        height: this.container.clientHeight,
      },
      box,
    );
  }

  /** The named parts with geometry inside a rectangle of the viewport, most of it first. */
  public partsInScreenBox(box: MeshScreenBox): string[] {
    const data = this.data;
    const selection = this.selection;
    if (!data || !selection) return [];
    return projectedMeshParts(
      data,
      selection.index,
      this.camera,
      { width: this.container.clientWidth, height: this.container.clientHeight },
      box,
    );
  }

  /** Keep selected vertices visibly attached to the geometry while the camera moves. */
  public highlightNodes(nodeIds: readonly number[]): void {
    if (this.selectedPoints) {
      this.scene.remove(this.selectedPoints);
      this.selectedPoints.geometry.dispose();
      this.selectedPoints.material.dispose();
      this.selectedPoints = undefined;
    }
    const data = this.data;
    const selection = this.selection;
    if (!data || !selection || nodeIds.length === 0) {
      this.requestRender();
      return;
    }
    const selected = new Set(nodeIds);
    const seen = new Set<number>();
    const positions: number[] = [];
    for (const vertex of selection.index) {
      const node = Math.round(data.nodeIndex[vertex] ?? vertex);
      if (!selected.has(node) || seen.has(node)) continue;
      seen.add(node);
      const offset = vertex * 3;
      positions.push(
        data.positions[offset]!,
        data.positions[offset + 1]!,
        data.positions[offset + 2]!,
      );
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    const size = positions.length > 300 ? 3 : positions.length > 30 ? 5 : 8;
    this.selectedPoints = new THREE.Points(
      geometry,
      new THREE.PointsMaterial({
        color: 0x22d3ee,
        size,
        sizeAttenuation: false,
        depthTest: true,
        depthWrite: false,
        transparent: true,
        opacity: 0.85,
      }),
    );
    this.scene.add(this.selectedPoints);
    this.requestRender();
  }

  /** Draw now and return the canvas, so a snapshot needs no preserved drawing buffer. */
  public capture(): HTMLCanvasElement {
    this.renderer.render(this.scene, this.camera);
    return this.renderer.domElement;
  }

  public requestRender(): void {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.renderer.render(this.scene, this.camera);
    });
  }

  /** Re-measure the container and repaint, e.g. after a stream reconnect or visibility restore. */
  public redraw(): void {
    this.fitCanvas();
    this.requestRender();
  }

  private assembleFrame = 0;

  /** Slide highlighted parts into place from an exploded offset (honors reduced motion). */
  public playAssemble(partIndices: ReadonlySet<number> | undefined, enabled: boolean): void {
    if (this.assembleFrame) {
      cancelAnimationFrame(this.assembleFrame);
      this.assembleFrame = 0;
    }
    const data = this.data;
    const geometry = this.geometry;
    if (!data || !geometry) return;
    const posAttr = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!posAttr) return;
    const array = posAttr.array as Float32Array;
    array.set(data.positions);
    for (const edges of this.edges) edges.position.set(0, 0, 0);

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!enabled || reducedMotion || !partIndices?.size || !data.parts?.length) {
      posAttr.needsUpdate = true;
      this.requestRender();
      return;
    }

    const min = data.bounds.min;
    const max = data.bounds.max;
    const modelCenter = new THREE.Vector3(
      (min[0] + max[0]) / 2,
      (min[1] + max[1]) / 2,
      (min[2] + max[2]) / 2,
    );
    const radius = Math.max(
      new THREE.Vector3(...min).distanceTo(new THREE.Vector3(...max)) / 2,
      1e-3,
    );
    const offsets: Array<{
      partIndex: number;
      vertexStart: number;
      vertexCount: number;
      dx: number;
      dy: number;
      dz: number;
    }> = [];
    data.parts.forEach((part, partIndex) => {
      if (!partIndices.has(partIndex) || part.vertexCount <= 0) return;
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (let v = part.vertexStart; v < part.vertexStart + part.vertexCount; v += 1) {
        cx += data.positions[v * 3]!;
        cy += data.positions[v * 3 + 1]!;
        cz += data.positions[v * 3 + 2]!;
      }
      cx /= part.vertexCount;
      cy /= part.vertexCount;
      cz /= part.vertexCount;
      const dir = new THREE.Vector3(
        cx - modelCenter.x,
        cy - modelCenter.y,
        cz - modelCenter.z,
      );
      if (dir.lengthSq() < 1e-6) {
        dir.set(0, 1, 0);
      } else {
        dir.normalize();
      }
      const dist = radius * 0.45;
      offsets.push({
        partIndex,
        vertexStart: part.vertexStart,
        vertexCount: part.vertexCount,
        dx: dir.x * dist,
        dy: dir.y * dist,
        dz: dir.z * dist,
      });
    });
    if (!offsets.length) {
      posAttr.needsUpdate = true;
      this.requestRender();
      return;
    }

    const start = performance.now();
    const tick = (now: number) => {
      const raw = Math.min(1, Math.max(0, (now - start) / ASSEMBLE_DURATION_MS));
      const eased = 1 - (1 - raw) ** 3;
      const factor = 1 - eased;
      for (const item of offsets) {
        const ox = item.dx * factor;
        const oy = item.dy * factor;
        const oz = item.dz * factor;
        for (let v = item.vertexStart; v < item.vertexStart + item.vertexCount; v += 1) {
          const i = v * 3;
          array[i] = data.positions[i]! + ox;
          array[i + 1] = data.positions[i + 1]! + oy;
          array[i + 2] = data.positions[i + 2]! + oz;
        }
        const edge = this.edges[item.partIndex];
        if (edge) edge.position.set(ox, oy, oz);
      }
      posAttr.needsUpdate = true;
      this.renderer.render(this.scene, this.camera);
      if (raw < 1) {
        this.assembleFrame = requestAnimationFrame(tick);
      } else {
        this.assembleFrame = 0;
      }
    };
    this.assembleFrame = requestAnimationFrame(tick);
  }

  public dispose(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    if (this.assembleFrame) cancelAnimationFrame(this.assembleFrame);
    this.resize.disconnect();
    this.controls.dispose();
    this.clearMesh();
    this.material.dispose();
    this.highlightMaterial.dispose();
    for (const faded of this.fadedMaterials.values()) faded.dispose();
    this.fadedMaterials.clear();
    this.edgeMaterial.dispose();
    this.highlightEdgeMaterial.dispose();
    this.dimmedEdgeMaterial.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }

  private clearMesh(): void {
    if (this.selectedPoints) {
      this.scene.remove(this.selectedPoints);
      this.selectedPoints.geometry.dispose();
      this.selectedPoints.material.dispose();
      this.selectedPoints = undefined;
    }
    if (this.mesh) {
      this.scene.remove(this.mesh);
      this.mesh = undefined;
    }
    this.geometry?.dispose();
    this.geometry = undefined;
    for (const edges of this.edges) {
      this.scene.remove(edges);
      edges.geometry.dispose();
    }
    this.edges = [];
  }

  private fitCanvas(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(width, height, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.camera.aspect = width / height;
    this.controls.setCanvasSize(width, height);
    this.camera.updateProjectionMatrix();
    this.requestRender();
  }
}
