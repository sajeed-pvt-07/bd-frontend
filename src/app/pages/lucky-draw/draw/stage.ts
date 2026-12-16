import {
  DirectionalLight,
  HemisphereLight,
  Material,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  Object3D,
  PerspectiveCamera,
  PMREMGenerator,
  Raycaster,
  Scene,
  SpotLight,
  Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { clamp, damp, easeInOutCubic, Tweens } from '../../cake-celebration/scene/math';

/** What the page tells a draw scene, and what the scene tells the page. */
export type DrawPhase = 'ready' | 'busy' | 'pick' | 'open' | 'done';

export interface DrawEvents {
  /** The scene wants the server's pick now (the page calls the API, then `reveal`). */
  go(): void;
  /** For the hint under the scene ("pick a card", "tap to open"). */
  phase(phase: DrawPhase): void;
  /** A face-up gift is hovered or tapped: show its "why" at (x, y) px in the canvas (null: hide). */
  peek?(peek: { index: number; x: number; y: number } | null): void;
}

export interface DrawScene {
  /** The main button was pressed: start the show (and call `go` when it's time to ask the server). */
  begin(): void;
  /** The server picked gift `index`: play it out. Resolves once the gift is showing. */
  reveal(index: number): Promise<void>;
  /** The server call failed: settle back so she can try again. */
  abort(): void;
  /** Coming back later: show her gift at once, no show. */
  showWon(index: number): void;
  setInteractive(on: boolean): void;
  dispose(): void;
}

export interface Pose {
  x?: number;
  y?: number;
  z?: number;
  rx?: number;
  ry?: number;
  rz?: number;
  s?: number;
}

/**
 * Shared plumbing for the 3D lucky-draw scenes: renderer, soft studio light, a camera that keeps
 * a box in view on any screen, a clock with tweens, taps and hover, and clean-up.
 */
export abstract class Stage3D {
  protected readonly renderer: WebGLRenderer;
  protected readonly scene = new Scene();
  protected readonly camera: PerspectiveCamera;
  protected readonly tweens = new Tweens();
  protected readonly mobile: boolean;
  protected time = 0;
  protected disposed = false;
  protected interactive = true;
  /** The part of the world that must fit on screen. */
  protected frameBox = { width: 3, height: 3, center: new Vector3() };
  /** Camera angle (radians): a little from the right and above, with a slow sway. */
  protected view = { yaw: 0.12, pitch: 0.12, sway: 0.04, margin: 1.06 };
  private distance = 10;
  private readonly parallax = { x: 0, y: 0, targetX: 0, targetY: 0 };
  private readonly environment: Texture;
  private readonly fov: number;
  private resizeObserver: ResizeObserver | null = null;
  private lastFrame = performance.now();
  private tapStart: { x: number; y: number; time: number } | null = null;
  private readonly raycaster = new Raycaster();
  private readonly extra: { dispose(): void }[] = [];

  constructor(
    protected readonly canvas: HTMLCanvasElement,
    protected readonly reduced: boolean,
    fov = 30,
  ) {
    this.fov = fov;
    this.camera = new PerspectiveCamera(fov, 1, 0.1, 80);
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    this.mobile = matchMedia('(pointer: coarse)').matches;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.mobile ? 1.75 : 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    const pmrem = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environment = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    pmrem.dispose();
    this.scene.environment = this.environment;
    this.scene.environmentIntensity = 0.65;

    const key = new SpotLight('#fff1e0', 70, 25, 0.65, 0.7, 1.5);
    key.position.set(2.4, 4, 6);
    this.scene.add(key, key.target);
    const rim = new DirectionalLight('#c9a7ff', 1.5);
    rim.position.set(-4, 3, -3);
    this.scene.add(rim);
    this.scene.add(new HemisphereLight('#ffe9f4', '#2a1640', 0.55));
  }

  setInteractive(on: boolean): void {
    this.interactive = on;
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.resizeObserver?.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeave);
    window.removeEventListener('pointermove', this.onWindowMove);
    const textures = new Set<Texture>();
    this.scene.traverse((object) => {
      const mesh = object as Mesh;
      mesh.geometry?.dispose();
      const materials = mesh.material ? ([] as Material[]).concat(mesh.material) : [];
      materials.forEach((material) => {
        const map = (material as MeshStandardMaterial).map;
        if (map) textures.add(map);
        material.dispose();
      });
    });
    textures.forEach((texture) => texture.dispose());
    this.extra.forEach((item) => item.dispose());
    this.environment.dispose();
    this.renderer.dispose();
  }

  /** Something to clean up with the scene (textures not on a mesh, art caches…). */
  protected keep<T extends { dispose(): void }>(item: T): T {
    this.extra.push(item);
    return item;
  }

  /** Seconds, shortened when she prefers less motion. */
  protected d(seconds: number): number {
    return this.reduced ? seconds * 0.45 : seconds;
  }

  protected startLoop(): void {
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.canvas.parentElement ?? this.canvas);
    this.resize();
    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    this.canvas.addEventListener('pointerup', this.onPointerUp);
    this.canvas.addEventListener('pointermove', this.onPointerMove);
    this.canvas.addEventListener('pointerleave', this.onPointerLeave);
    window.addEventListener('pointermove', this.onWindowMove);
    this.lastFrame = performance.now();
    this.renderer.setAnimationLoop(this.frame);
  }

  protected abstract update(dt: number): void;

  /** A tap (short press, little movement) at this spot (-1..1 on both axes). */
  protected onTap(_ndc: Vector2): void {}

  /** The mouse or finger is over this spot (null: left the scene). */
  protected onHover(_ndc: Vector2 | null): void {}

  /** The first of these objects under the spot. */
  protected hit(ndc: Vector2, objects: Object3D[]): Object3D | null {
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.intersectObjects(objects, true)[0]?.object ?? null;
  }

  /** Tweens an object to a pose. `arc` lifts it along the way (towards the camera / up). */
  protected move(object: Object3D, to: Pose, duration: number, ease = easeInOutCubic, arc: { z?: number; y?: number } = {}): Promise<void> {
    const from = {
      x: object.position.x,
      y: object.position.y,
      z: object.position.z,
      rx: object.rotation.x,
      ry: object.rotation.y,
      rz: object.rotation.z,
      s: object.scale.x,
    };
    const target = { ...from, ...to };
    return this.tweens.add(duration, (t) => {
      const lift = Math.sin(Math.PI * t);
      object.position.set(
        from.x + (target.x - from.x) * t,
        from.y + (target.y - from.y) * t + (arc.y ?? 0) * lift,
        from.z + (target.z - from.z) * t + (arc.z ?? 0) * lift,
      );
      object.rotation.set(from.rx + (target.rx - from.rx) * t, from.ry + (target.ry - from.ry) * t, from.rz + (target.rz - from.rz) * t);
      object.scale.setScalar(from.s + (target.s - from.s) * t);
    }, ease);
  }

  protected wait(seconds: number): Promise<void> {
    return this.tweens.wait(seconds);
  }

  private resize(): void {
    const parent = this.canvas.parentElement ?? this.canvas;
    const width = Math.max(1, parent.clientWidth);
    const height = Math.max(1, parent.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    const tan = Math.tan((this.fov * Math.PI) / 360);
    const fitHeight = this.frameBox.height / 2 / tan;
    const fitWidth = this.frameBox.width / 2 / (tan * this.camera.aspect);
    this.distance = Math.max(fitHeight, fitWidth) * this.view.margin;
    this.camera.updateProjectionMatrix();
  }

  private readonly frame = (now: number) => {
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.time += dt;
    this.tweens.tick(this.time);
    this.update(dt);
    this.placeCamera(dt);
    this.renderer.render(this.scene, this.camera);
  };

  private placeCamera(dt: number): void {
    this.parallax.x = damp(this.parallax.x, this.parallax.targetX, 3, dt);
    this.parallax.y = damp(this.parallax.y, this.parallax.targetY, 3, dt);
    const sway = this.reduced ? 0 : Math.sin(this.time * 0.35) * this.view.sway;
    const yaw = this.view.yaw + sway + this.parallax.x * 0.1;
    const pitch = this.view.pitch + this.parallax.y * 0.05;
    const c = this.frameBox.center;
    const d = this.distance;
    this.camera.position.set(c.x + Math.sin(yaw) * Math.cos(pitch) * d, c.y + Math.sin(pitch) * d, c.z + Math.cos(yaw) * Math.cos(pitch) * d);
    this.camera.lookAt(c);
  }

  private ndc(event: PointerEvent): Vector2 {
    const rect = this.canvas.getBoundingClientRect();
    return new Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
  }

  private readonly onPointerDown = (event: PointerEvent) => {
    this.tapStart = { x: event.clientX, y: event.clientY, time: performance.now() };
  };

  private readonly onPointerUp = (event: PointerEvent) => {
    const start = this.tapStart;
    this.tapStart = null;
    if (!start || !this.interactive) return;
    const moved = Math.hypot(event.clientX - start.x, event.clientY - start.y);
    if (moved < 14 && performance.now() - start.time < 700) this.onTap(this.ndc(event));
  };

  private readonly onPointerMove = (event: PointerEvent) => {
    if (this.interactive) this.onHover(this.ndc(event));
  };

  private readonly onPointerLeave = () => this.onHover(null);

  private readonly onWindowMove = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    this.parallax.targetX = clamp((event.clientX / innerWidth) * 2 - 1, -1, 1);
    this.parallax.targetY = clamp((event.clientY / innerHeight) * 2 - 1, -1, 1);
  };
}
