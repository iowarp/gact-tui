import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export type OrbitCamera = THREE.PerspectiveCamera | THREE.OrthographicCamera;

/**
 * Minimum polar angle (in radians) from either pole of the orbit axis.
 * Keeps `OrbitControls` clear of the spherical-coordinate singularity where
 * `camera.lookAt` whips azimuthally, while still allowing near-exact top and
 * bottom views (~1.15° off the pole).
 */
export const ORBIT_POLAR_EPSILON = 0.02;

const MIN_ROTATE_SPEED = 0.1;
const MAX_ROTATE_SPEED = 2.0;

/**
 * Rotate speed for `OrbitControls` so a horizontal drag across the full canvas
 * width turns the camera by about half a turn (π radians) at any canvas size.
 *
 * Three.js `OrbitControls` computes `Δθ = 2π * rotateSpeed * (Δx / clientHeight)`
 * and `Δφ = 2π * rotateSpeed * (Δy / clientHeight)`. Setting
 * `rotateSpeed = 0.5 * (height / width)` yields `Δθ = π` for `Δx = width` and
 * preserves isotropic radians-per-pixel between horizontal and vertical drags.
 */
export function orbitRotateSpeedForCanvas(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return 0.5;
  const raw = 0.5 * (height / width);
  return Math.min(MAX_ROTATE_SPEED, Math.max(MIN_ROTATE_SPEED, raw));
}

/**
 * Ensure a view direction (unit vector from target toward camera) is at least
 * `ORBIT_POLAR_EPSILON` away from `orbitUp` and `-orbitUp`.
 *
 * When a caller requests a pole-aligned view (such as Top or Bottom) with a
 * desired `screenUpHint`, the direction is nudged by `ORBIT_POLAR_EPSILON` so
 * that `camera.lookAt(target)` with `camera.up = orbitUp` aligns screen-up
 * with `screenUpHint` while keeping the model's `orbitUp` as the turntable axis.
 */
export function safeOrbitDirection(
  direction: THREE.Vector3,
  orbitUp: THREE.Vector3,
  screenUpHint?: THREE.Vector3,
): THREE.Vector3 {
  const up = orbitUp.clone();
  if (up.lengthSq() < 1e-12) return direction.clone().normalize();
  up.normalize();

  const dir = direction.clone();
  if (dir.lengthSq() < 1e-12) {
    dir.set(1, 0, 0);
  } else {
    dir.normalize();
  }

  const dot = dir.dot(up);
  const cosLimit = Math.cos(ORBIT_POLAR_EPSILON);
  if (Math.abs(dot) <= cosLimit) return dir;

  const sign = dot >= 0 ? 1 : -1;
  // Project screenUpHint onto the plane perpendicular to orbitUp.
  const perp = new THREE.Vector3();
  if (screenUpHint && screenUpHint.lengthSq() > 1e-12) {
    perp.copy(screenUpHint).addScaledVector(up, -screenUpHint.dot(up));
  }
  if (perp.lengthSq() < 1e-12) {
    // Fallback to any axis perpendicular to orbitUp.
    const fallback = Math.abs(up.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, -1);
    perp.copy(fallback).addScaledVector(up, -fallback.dot(up));
  }
  perp.normalize();

  // For +pole (sign = +1), nudging camera toward -perp makes screen-up ≈ +perp.
  // For -pole (sign = -1), nudging camera toward +perp makes screen-up ≈ +perp.
  return up
    .multiplyScalar(sign * cosLimit)
    .addScaledVector(perp, -sign * Math.sin(ORBIT_POLAR_EPSILON))
    .normalize();
}

/**
 * Shared wrapper around Three.js `OrbitControls` for both 3D viewers.
 *
 * Three.js `OrbitControls` bakes its orbit-axis quaternion (`_quat`/`_quatInverse`)
 * from `camera.up` only in its constructor. This wrapper tracks the active camera
 * and baked up vector, rebuilding `OrbitControls` whenever `camera.up` changes or
 * the camera swaps between perspective and orthographic projection, while keeping
 * `target`, canvas-normalized `rotateSpeed`, pole clearance, and the `change`
 * listener in sync.
 */
export class OrbitCameraControls {
  private camera: OrbitCamera;
  private controls: OrbitControls;
  private readonly bakedUp = new THREE.Vector3();
  private rotateSpeed = 0.5;
  private suppressChange = false;
  private readonly onChange: () => void;
  private readonly handleControlsChange = (): void => {
    if (!this.suppressChange) this.onChange();
  };

  public constructor(
    camera: OrbitCamera,
    private readonly domElement: HTMLElement,
    onChange: () => void,
  ) {
    this.camera = camera;
    this.onChange = onChange;
    this.rotateSpeed = orbitRotateSpeedForCanvas(domElement.clientWidth, domElement.clientHeight);
    this.controls = this.createControls(new THREE.Vector3());
  }

  /** The orbit pivot point in world coordinates. */
  public get target(): THREE.Vector3 {
    return this.controls.target;
  }

  /** Update rotate speed when the canvas resizes. */
  public setCanvasSize(width: number, height: number): void {
    this.rotateSpeed = orbitRotateSpeedForCanvas(width, height);
    this.controls.rotateSpeed = this.rotateSpeed;
  }

  /**
   * Set the camera's up axis and rebuild the underlying `OrbitControls` if the
   * orbit axis changed, preserving the current target and camera pose.
   */
  public setUp(up: THREE.Vector3): void {
    if (up.lengthSq() < 1e-12) return;
    const normalized = up.clone().normalize();
    this.camera.up.copy(normalized);
    if (this.bakedUp.dot(normalized) < 1 - 1e-6) {
      this.rebuild();
    }
  }

  /**
   * Switch the controlled camera (e.g. Perspective ↔ Orthographic), rebuilding
   * `OrbitControls` so its orbit basis and internal state stay synchronized.
   */
  public setCamera(camera: OrbitCamera): void {
    if (camera === this.camera) {
      this.ensureUpSynced();
      return;
    }
    this.camera = camera;
    this.rebuild();
  }

  /**
   * Synchronize `OrbitControls` with any programmatic camera/target change.
   * Pass `silent = true` to suppress the `onChange` callback during this update.
   */
  public update(silent = false): void {
    this.ensureUpSynced();
    const prev = this.suppressChange;
    if (silent) this.suppressChange = true;
    try {
      this.controls.update();
    } finally {
      this.suppressChange = prev;
    }
  }

  public dispose(): void {
    this.controls.removeEventListener('change', this.handleControlsChange);
    this.controls.dispose();
  }

  private ensureUpSynced(): void {
    if (this.camera.up.lengthSq() < 1e-12) return;
    const normalized = this.camera.up.clone().normalize();
    if (this.bakedUp.dot(normalized) < 1 - 1e-6) {
      this.camera.up.copy(normalized);
      this.rebuild();
    }
  }

  private rebuild(): void {
    const savedTarget = this.controls.target.clone();
    const savedPosition = this.camera.position.clone();
    const savedZoom = this.camera.zoom;
    const prevSuppress = this.suppressChange;
    this.suppressChange = true;
    try {
      this.controls.removeEventListener('change', this.handleControlsChange);
      this.controls.dispose();
      this.controls = this.createControls(savedTarget);
      this.camera.position.copy(savedPosition);
      this.camera.zoom = savedZoom;
      this.controls.target.copy(savedTarget);
    } finally {
      this.suppressChange = prevSuppress;
    }
  }

  private createControls(initialTarget: THREE.Vector3): OrbitControls {
    const savedPosition = this.camera.position.clone();
    const savedZoom = this.camera.zoom;
    if (this.camera.up.lengthSq() > 1e-12) {
      this.camera.up.normalize();
    } else {
      this.camera.up.set(0, 1, 0);
    }
    this.bakedUp.copy(this.camera.up);

    const controls = new OrbitControls(this.camera, this.domElement);
    // Restore pose because OrbitControls' constructor calls update() with target=(0,0,0).
    this.camera.position.copy(savedPosition);
    this.camera.zoom = savedZoom;
    controls.target.copy(initialTarget);
    controls.enableDamping = false;
    controls.rotateSpeed = this.rotateSpeed;
    controls.minPolarAngle = ORBIT_POLAR_EPSILON;
    controls.maxPolarAngle = Math.PI - ORBIT_POLAR_EPSILON;
    controls.addEventListener('change', this.handleControlsChange);
    return controls;
  }
}
