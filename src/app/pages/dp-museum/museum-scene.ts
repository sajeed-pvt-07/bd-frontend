import {
  AdditiveBlending,
  AmbientLight,
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  DoubleSide,
  Group,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  QuadraticBezierCurve3,
  RepeatWrapping,
  SphereGeometry,
  SpotLight,
  SRGBColorSpace,
  Scene,
  Texture,
  TextureLoader,
  TubeGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

/**
 * The DP Museum: a gallery corridor with her DPs in gold frames, alternating left and right
 * walls, each with a pool of light and a velvet rope. The camera glides from frame to frame.
 * The last frame is empty ("next era: coming soon").
 */
const WALL_X = 3.2;
const EYE = 1.6;
const SPACING = 2.6;
const PICTURE = 1.25;
const BORDER = 0.14;
const GLIDE_MS = 1100;
/** Only exhibits this close to where she stands are drawn and loaded (phones and 50+ frames). */
const NEAR = 3;
/** Look slightly down, so the frame sits above the plaque overlay. */
const PITCH = -0.11;

export interface MuseumCallbacks {
  /** The camera arrived at frame i (or started moving away: null). */
  arrived: (index: number | null) => void;
}

function frameZ(i: number): number {
  return -3 - i * SPACING;
}
function sideOf(i: number): 1 | -1 {
  // 1 = left wall, -1 = right wall.
  return i % 2 === 0 ? 1 : -1;
}
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class MuseumScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(58, 1, 0.05, 80);
  private readonly resizeObserver: ResizeObserver;
  private readonly textures: Texture[] = [];
  private readonly exhibits: { group: Group; load: () => void; loaded: boolean }[] = [];
  private readonly spot = new SpotLight('#ffe2b8', 30, 9, 0.42, 0.65, 1.3);
  private readonly placeholderTexture = this.track(placeholder('🖼️'));
  private readonly glowTexture = this.track(glow());
  private frame = 0;
  private distance = 3;
  private index = -1;
  private from = { x: 0, z: 2, yaw: 0 };
  private to = { x: 0, z: 2, yaw: 0 };
  private glideStart = 0;
  private gliding = false;
  private disposed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly images: string[],
    private readonly comingSoon: string,
    private readonly callbacks: MuseumCallbacks,
    private readonly reducedMotion: boolean,
  ) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    this.renderer.outputColorSpace = SRGBColorSpace;
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    const pmrem = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.scene.environment = pmrem.fromScene(room, 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    room.dispose();
    pmrem.dispose();
    this.scene.add(new AmbientLight('#ffe9d6', 0.35));
    // One spotlight that follows the exhibit you're looking at.
    this.scene.add(this.spot, this.spot.target);
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.x = PITCH;
    this.buildHall();
    images.forEach((url, i) => this.scene.add(this.buildExhibit(i, url)));
    this.scene.add(this.buildExhibit(images.length, null));
    this.reveal(0);

    this.camera.position.set(0, EYE, 2.5);
    this.aimSpot(0, 1);
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas);
    this.resize();
    this.renderer.setAnimationLoop((t) => this.tick(t));
    setTimeout(() => this.go(0), reducedMotion ? 0 : 250);
  }

  get count(): number {
    return this.images.length + 1;
  }

  get current(): number {
    return this.index;
  }

  go(i: number): void {
    if (this.disposed) return;
    const target = Math.max(0, Math.min(this.count - 1, i));
    if (target === this.index && !this.gliding) return;
    this.from = { x: this.camera.position.x, z: this.camera.position.z, yaw: this.camera.rotation.y };
    this.to = this.pose(target);
    this.reveal(target, this.index);
    this.index = target;
    this.glideStart = performance.now();
    this.gliding = true;
    this.callbacks.arrived(null);
    if (this.reducedMotion) this.glideStart -= GLIDE_MS;
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.scene.traverse((object: Object3D) => {
      const mesh = object as Mesh;
      mesh.geometry?.dispose();
      const material = mesh.material as Material | Material[] | undefined;
      (Array.isArray(material) ? material : material ? [material] : []).forEach((m) => m.dispose());
    });
    this.textures.forEach((t) => t.dispose());
    this.scene.environment?.dispose();
    this.renderer.dispose();
  }

  /** Shows (and loads the photo of) exhibits near `center` (and `also`, while walking); hides the rest. */
  private reveal(center: number, also = -99): void {
    this.exhibits.forEach((exhibit, i) => {
      const near = Math.abs(i - center) <= NEAR || Math.abs(i - also) <= NEAR;
      exhibit.group.visible = near;
      if (near && !exhibit.loaded) {
        exhibit.loaded = true;
        exhibit.load();
      }
    });
  }

  /** Where the camera stands to look at frame i. */
  private pose(i: number): { x: number; z: number; yaw: number } {
    const side = sideOf(i);
    const wallX = -side * WALL_X;
    return { x: wallX + side * this.distance, z: frameZ(i), yaw: side * (Math.PI / 2) };
  }

  private resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.renderer.setSize(rect.width, rect.height, false);
    this.camera.aspect = rect.width / rect.height;
    // Step back far enough that the frame fills ~72% of the width (narrow phones) or 70% of the height.
    const tanV = Math.tan((this.camera.fov * Math.PI) / 360);
    const tanH = tanV * this.camera.aspect;
    const half = (PICTURE + BORDER * 2 + 0.2) / 2;
    this.distance = Math.min(5.6, Math.max(2.1, Math.max(half / 0.72 / tanH, half / 0.62 / tanV)));
    this.camera.updateProjectionMatrix();
    if (this.index >= 0 && !this.gliding) {
      const p = this.pose(this.index);
      this.camera.position.x = p.x;
    } else if (this.gliding) {
      this.to = this.pose(this.index);
    }
  }

  private tick(now: number): void {
    if (this.gliding) {
      const t = Math.min(1, (now - this.glideStart) / GLIDE_MS);
      const e = ease(t);
      this.camera.position.x = this.from.x + (this.to.x - this.from.x) * e;
      this.camera.position.z = this.from.z + (this.to.z - this.from.z) * e;
      this.camera.rotation.y = this.from.yaw + (this.to.yaw - this.from.yaw) * e;
      // A little walking bob.
      this.camera.position.y = EYE + (this.reducedMotion ? 0 : Math.sin(t * Math.PI * 4) * 0.025 * Math.sin(t * Math.PI));
      this.aimSpot(this.index, e);
      if (t >= 1) {
        this.gliding = false;
        this.reveal(this.index);
        this.callbacks.arrived(this.index);
      }
    } else if (!this.reducedMotion) {
      // Idle: breathe very slightly so it feels like standing there.
      const s = now / 1000;
      this.camera.position.y = EYE + Math.sin(s * 1.1) * 0.012;
      this.camera.rotation.y = this.to.yaw + Math.sin(s * 0.5) * 0.012;
    }
    this.renderer.render(this.scene, this.camera);
  }

  /** Moves the spotlight toward exhibit i (blend 0..1 from where it is). */
  private aimSpot(i: number, blend: number): void {
    const side = sideOf(i);
    const wallX = -side * WALL_X;
    const z = frameZ(i);
    const k = Math.min(1, blend);
    this.spot.position.x += (wallX + side * 1.7 - this.spot.position.x) * k;
    this.spot.position.y = 4;
    this.spot.position.z += (z - this.spot.position.z) * k;
    this.spot.target.position.x += (wallX - this.spot.target.position.x) * k;
    this.spot.target.position.y = EYE;
    this.spot.target.position.z += (z - this.spot.target.position.z) * k;
  }

  private track<T extends Texture>(texture: T): T {
    this.textures.push(texture);
    return texture;
  }

  private buildHall(): void {
    const length = this.count * SPACING + 10;
    const midZ = 3 - length / 2;
    const floor = new Mesh(
      new PlaneGeometry(WALL_X * 2, length),
      new MeshStandardMaterial({ map: this.track(planks(length)), roughness: 0.32, metalness: 0.05 }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.z = midZ;
    this.scene.add(floor);

    const wallMaterial = new MeshStandardMaterial({ color: '#4a2142', roughness: 0.85 });
    const lowerMaterial = new MeshStandardMaterial({ color: '#2e1129', roughness: 0.7 });
    const trimMaterial = goldMaterial(0.35);
    for (const side of [1, -1]) {
      const x = -side * WALL_X;
      const wall = new Mesh(new PlaneGeometry(length, 4.2), wallMaterial);
      wall.position.set(x, 2.1, midZ);
      wall.rotation.y = side * (Math.PI / 2);
      this.scene.add(wall);
      // Darker wainscot band and a thin gold rail.
      const lower = new Mesh(new BoxGeometry(0.04, 0.85, length), lowerMaterial);
      lower.position.set(x + side * 0.02, 0.425, midZ);
      this.scene.add(lower);
      const rail = new Mesh(new BoxGeometry(0.05, 0.035, length), trimMaterial);
      rail.position.set(x + side * 0.04, 0.86, midZ);
      this.scene.add(rail);
    }
    const ceiling = new Mesh(new PlaneGeometry(WALL_X * 2, length), new MeshStandardMaterial({ color: '#1b0f1d', roughness: 1 }));
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, 4.2, midZ);
    this.scene.add(ceiling);
    // End wall, so the corridor doesn't fade into nothing.
    const end = new Mesh(new PlaneGeometry(WALL_X * 2, 4.2), wallMaterial);
    end.position.set(0, 2.1, frameZ(this.count - 1) - SPACING * 1.5);
    this.scene.add(end);
    const back = new Mesh(new PlaneGeometry(WALL_X * 2, 4.2), wallMaterial);
    back.position.set(0, 2.1, 4.5);
    back.rotation.y = Math.PI;
    this.scene.add(back);
  }

  private buildExhibit(i: number, url: string | null): Group {
    const group = new Group();
    const side = sideOf(i);
    const wallX = -side * WALL_X;
    group.position.set(wallX, 0, frameZ(i));
    group.rotation.y = side * (Math.PI / 2);
    // From here on: local x along the wall, y up, z out of the wall.

    const pool = new Mesh(new PlaneGeometry(2.8, 3.4), new MeshBasicMaterial({ map: this.glowTexture, transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0.55 }));
    pool.position.set(0, EYE + 0.35, 0.01);
    group.add(pool);
    const floorPool = new Mesh(new PlaneGeometry(2.6, 2.2), new MeshBasicMaterial({ map: this.glowTexture, transparent: true, blending: AdditiveBlending, depthWrite: false, opacity: 0.35 }));
    floorPool.rotation.x = -Math.PI / 2;
    floorPool.position.set(0, 0.005, 0.9);
    group.add(floorPool);

    // Gold frame (four bars) + white mat + the picture.
    const outer = PICTURE + 0.12 * 2 + BORDER * 2;
    const gold = goldMaterial(0.28);
    const bars: [number, number, number, number][] = [
      [0, outer / 2 - BORDER / 2, outer, BORDER],
      [0, -outer / 2 + BORDER / 2, outer, BORDER],
      [-outer / 2 + BORDER / 2, 0, BORDER, outer - BORDER * 2],
      [outer / 2 - BORDER / 2, 0, BORDER, outer - BORDER * 2],
    ];
    for (const [x, y, w, h] of bars) {
      const bar = new Mesh(new BoxGeometry(w, h, 0.09), gold);
      bar.position.set(x, EYE + y, 0.05);
      group.add(bar);
    }
    const mat = new Mesh(new PlaneGeometry(outer - BORDER * 2, outer - BORDER * 2), new MeshBasicMaterial({ color: '#e9e1d3' }));
    mat.position.set(0, EYE, 0.02);
    group.add(mat);

    const pictureMaterial = new MeshBasicMaterial({ color: '#ffffff', side: DoubleSide, toneMapped: false });
    const picture = new Mesh(new PlaneGeometry(PICTURE, PICTURE), pictureMaterial);
    picture.position.set(0, EYE, 0.03);
    group.add(picture);
    let load = () => {};
    if (url) {
      pictureMaterial.map = this.placeholderTexture;
      // Loaded only when she gets near (see reveal).
      load = () => {
        const loader = new TextureLoader();
        loader.setCrossOrigin('anonymous');
        loader.load(url, (texture) => {
          if (this.disposed) return texture.dispose();
          texture.colorSpace = SRGBColorSpace;
          coverSquare(texture);
          this.track(texture);
          pictureMaterial.map = texture;
          pictureMaterial.needsUpdate = true;
        });
      };
    } else {
      pictureMaterial.map = this.track(comingSoonTexture(this.comingSoon));
    }

    // Small brass plaque under the frame.
    const plaque = new Mesh(new BoxGeometry(0.42, 0.14, 0.02), goldMaterial(0.45));
    plaque.position.set(0, EYE - outer / 2 - 0.2, 0.02);
    group.add(plaque);

    // Velvet rope between two brass posts.
    const postMaterial = goldMaterial(0.25);
    const ropeZ = 0.85;
    for (const x of [-1, 1]) {
      const post = new Mesh(new CylinderGeometry(0.025, 0.03, 0.95, 16), postMaterial);
      post.position.set(x, 0.475, ropeZ);
      group.add(post);
      const base = new Mesh(new CylinderGeometry(0.13, 0.15, 0.04, 24), postMaterial);
      base.position.set(x, 0.02, ropeZ);
      group.add(base);
      const knob = new Mesh(new SphereGeometry(0.05, 16, 12), postMaterial);
      knob.position.set(x, 0.97, ropeZ);
      group.add(knob);
    }
    const curve = new QuadraticBezierCurve3(new Vector3(-1, 0.9, ropeZ), new Vector3(0, 0.45, ropeZ), new Vector3(1, 0.9, ropeZ));
    const rope = new Mesh(new TubeGeometry(curve, 32, 0.03, 10, false), new MeshPhysicalMaterial({ color: '#8c1530', roughness: 0.85, sheen: 1, sheenColor: '#ff7a95', sheenRoughness: 0.5 }));
    group.add(rope);
    group.visible = false;
    this.exhibits.push({ group, load, loaded: false });
    return group;
  }
}

function goldMaterial(roughness: number): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({ color: '#e8b64c', metalness: 1, roughness, clearcoat: 0.4, clearcoatRoughness: 0.3, envMapIntensity: 1.8 });
}

/** Crops a non-square photo to the middle square, like object-fit: cover. */
function coverSquare(texture: Texture): void {
  const image = texture.image as { width?: number; height?: number } | undefined;
  const w = image?.width ?? 1;
  const h = image?.height ?? 1;
  if (w > h) {
    texture.repeat.set(h / w, 1);
    texture.offset.set((1 - h / w) / 2, 0);
  } else if (h > w) {
    texture.repeat.set(1, w / h);
    texture.offset.set(0, (1 - w / h) / 2);
  }
}

function canvasTexture(size: number, draw: (ctx: CanvasRenderingContext2D) => void, w = size, h = size): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext('2d')!);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function glow(): CanvasTexture {
  return canvasTexture(256, (ctx) => {
    const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
    g.addColorStop(0, 'rgba(255, 214, 150, 0.9)');
    g.addColorStop(0.45, 'rgba(255, 190, 120, 0.35)');
    g.addColorStop(1, 'rgba(255, 170, 100, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 256, 256);
  });
}

function placeholder(emoji: string): CanvasTexture {
  return canvasTexture(256, (ctx) => {
    ctx.fillStyle = '#e9e1d6';
    ctx.fillRect(0, 0, 256, 256);
    ctx.font = '96px serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(emoji, 128, 136);
  });
}

function comingSoonTexture(text: string): CanvasTexture {
  return canvasTexture(512, (ctx) => {
    ctx.fillStyle = '#f7f2ea';
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = '#cbbfae';
    ctx.setLineDash([14, 10]);
    ctx.lineWidth = 4;
    ctx.strokeRect(40, 40, 432, 432);
    ctx.fillStyle = '#5a4a5c';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 40px system-ui, sans-serif';
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width > 380 && line) {
        lines.push(line);
        line = word;
      } else {
        line = next;
      }
    }
    if (line) lines.push(line);
    lines.forEach((l, n) => ctx.fillText(l, 256, 256 + (n - (lines.length - 1) / 2) * 52));
  });
}

function planks(length: number): CanvasTexture {
  const texture = canvasTexture(512, (ctx) => {
    ctx.fillStyle = '#3a2418';
    ctx.fillRect(0, 0, 512, 512);
    const rows = 8;
    for (let r = 0; r < rows; r++) {
      const x = (r * 512) / rows;
      const tone = 40 + ((r * 37) % 22);
      ctx.fillStyle = `rgb(${tone + 30}, ${tone}, ${tone - 14})`;
      ctx.fillRect(x + 1, 0, 512 / rows - 2, 512);
      for (let k = 0; k < 14; k++) {
        ctx.strokeStyle = `rgba(0, 0, 0, ${0.06 + ((k * 13 + r * 7) % 10) / 100})`;
        ctx.beginPath();
        const gx = x + 4 + ((k * 23 + r * 11) % (512 / rows - 8));
        ctx.moveTo(gx, 0);
        ctx.bezierCurveTo(gx + 3, 170, gx - 3, 340, gx + 1, 512);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.fillRect(x, ((r * 197) % 512), 512 / rows, 2);
    }
  });
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(2, length / 3);
  texture.anisotropy = 4;
  return texture;
}
