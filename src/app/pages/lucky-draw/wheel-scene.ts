import {
  AdditiveBlending,
  BoxGeometry,
  CanvasTexture,
  CircleGeometry,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  HemisphereLight,
  Material,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  RingGeometry,
  Scene,
  Shape,
  SphereGeometry,
  SpotLight,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { clamp, damp } from '../cake-celebration/scene/math';
import { softSpotTexture } from '../cake-celebration/scene/textures';
import { stopRotation } from '../../utils/lucky-draw';
import { DrawEvents, DrawScene } from './draw/stage';

export interface WheelGift {
  emoji: string;
  name: string;
  image: string | null;
}

export const WHEEL_COLORS = ['#e8467c', '#f5a524', '#17b3a3', '#8b5cf6', '#3b82f6', '#ef6c4a', '#10b981', '#ec4899'];

const R = 1;
const FRAME_R = 1.17;
const BULBS = 30;
const FOV = 30;
/** What must fit on screen: the wheel, its pointer and its stand. */
const CONTENT = { width: 2.75, top: 1.5, bottom: -1.78 };
const LOOK_Y = (CONTENT.top + CONTENT.bottom) / 2;
/** Top speed while waiting for (and just after) the server's pick, in degrees a second. */
const TOP_SPEED = { full: 760, reduced: 300 };
/** How long the slow-down to the winning slice takes, in seconds. */
const LANDING = { full: 4.8, reduced: 1.3 };

type Mode = 'rest' | 'drag' | 'windup' | 'free' | 'landing';

/**
 * The lucky-draw wheel in 3D: a lacquered wheel with gift photos on its slices, a gold rim with
 * pegs, a ring of marquee bulbs, a pointer that ticks over the pegs, all on a little stand.
 * Plain three.js; the page drives it. Angles are degrees clockwise as seen from the front, the
 * same as the server's and `stopRotation`'s.
 */
export class WheelScene implements DrawScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FOV, 1, 0.1, 60);
  private readonly environment: Texture;
  private readonly wheel = new Group();
  private readonly pointer = new Group();
  private readonly bulbMaterials: MeshStandardMaterial[] = [];
  private readonly highlight: Mesh<RingGeometry, MeshBasicMaterial>;
  private readonly halo: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly face: { canvas: HTMLCanvasElement; texture: CanvasTexture };
  private readonly photos = new Map<number, HTMLImageElement>();
  private readonly resizeObserver: ResizeObserver;
  private readonly disposables: { dispose(): void }[] = [];
  private readonly speed: number;
  private readonly landingTime: number;

  private mode: Mode = 'rest';
  private angle = 0;
  private velocity = 0;
  private modeTime = 0;
  private landing: { from: number; to: number; v0: number; time: number; duration: number; done: () => void } | null = null;
  private pendingLand: { index: number; done: () => void } | null = null;
  private windupFrom = 0;
  private lastPeg = 0;
  private flap = 0;
  private flapVelocity = 0;
  private lastTick = 0;
  private celebrateTime = -1;
  private highlighted = -1;
  private time = 0;
  private lastFrame = performance.now();
  private interactive = true;
  private parallax = { x: 0, y: 0, targetX: 0, targetY: 0 };
  private drag: { id: number; lastAngle: number; lastTime: number; speed: number; moved: number } | null = null;
  private disposed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly gifts: WheelGift[],
    hub: string | null,
    private readonly events: DrawEvents,
    private readonly reducedMotion: boolean,
  ) {
    this.speed = reducedMotion ? TOP_SPEED.reduced : TOP_SPEED.full;
    this.landingTime = reducedMotion ? LANDING.reduced : LANDING.full;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    const mobile = matchMedia('(pointer: coarse)').matches;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, mobile ? 1.75 : 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    const pmrem = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environment = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    pmrem.dispose();
    this.scene.environment = this.environment;
    this.scene.environmentIntensity = 0.6;
    this.addLights();

    this.halo = this.buildHalo();
    this.face = this.buildFace(mobile ? 1024 : 2048);
    this.buildWheel(hub);
    this.buildFrame();
    this.buildPointer();
    this.buildStand();
    this.highlight = this.buildHighlight();
    this.loadPhotos();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement ?? canvas);
    this.resize();

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    window.addEventListener('pointermove', this.onHover);
    this.renderer.setAnimationLoop(this.frame);
  }

  begin(): void {
    if (this.mode === 'windup' || this.mode === 'free' || this.mode === 'landing') return;
    this.startSpin();
    this.events.phase('busy');
    this.events.go();
  }

  async reveal(index: number): Promise<void> {
    await this.land(index);
    this.celebrate(index);
  }

  abort(): void {
    this.stopAnywhere();
    this.events.phase('ready');
  }

  showWon(index: number): void {
    const count = this.gifts.length;
    if (index < 0 || index >= count) return;
    this.restAt(stopRotation(index, count, 0.5, 0, 0), index);
  }

  /** Puts the wheel at this angle at once (e.g. resting on her gift when she comes back). */
  restAt(angle: number, highlight = -1): void {
    this.mode = 'rest';
    this.angle = angle;
    this.velocity = 0;
    this.lastPeg = Math.floor(angle / this.slice);
    this.setHighlight(highlight);
  }

  /** Whether a finger can turn and flick the wheel. */
  setInteractive(on: boolean): void {
    this.interactive = on;
  }

  /** Starts spinning straight away, before the server has picked (a little pull back, then off). */
  startSpin(): void {
    if (this.mode === 'windup' || this.mode === 'free' || this.mode === 'landing') return;
    this.setHighlight(-1);
    this.celebrateTime = -1;
    this.pendingLand = null;
    audio();
    if (this.mode === 'drag' && this.velocity > 120) {
      // Flicked by hand: carry on from the flick.
      this.mode = 'free';
    } else {
      this.windupFrom = this.angle;
      this.velocity = 0;
      this.mode = this.reducedMotion ? 'free' : 'windup';
    }
    this.drag = null;
    this.modeTime = 0;
  }

  /** Slows down to land inside slice `index` (the server's pick). Resolves when it has stopped. */
  land(index: number): Promise<void> {
    return new Promise((done) => {
      this.pendingLand = { index, done };
      if (this.mode === 'rest' || this.mode === 'drag') this.startSpin();
    });
  }

  /** Something went wrong: just slow to a stop wherever. */
  stopAnywhere(): void {
    this.pendingLand = null;
    if (this.mode !== 'free' && this.mode !== 'windup') return;
    const v0 = Math.max(this.velocity, 60);
    this.beginLanding(this.angle + (v0 * this.landingTime) / 2, v0, () => undefined, this.landingTime * 0.6);
  }

  /** The win: the slice glows and the bulbs flash. */
  celebrate(index: number): void {
    this.setHighlight(index);
    this.celebrateTime = 0;
    chime();
  }

  dispose(): void {
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    window.removeEventListener('pointermove', this.onHover);
    this.scene.traverse((object) => {
      const mesh = object as Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const materials = mesh.material ? ([] as Material[]).concat(mesh.material) : [];
      materials.forEach((material) => {
        const map = (material as MeshStandardMaterial).map;
        map?.dispose();
        material.dispose();
      });
    });
    this.disposables.forEach((item) => item.dispose());
    this.environment.dispose();
    this.renderer.dispose();
  }

  private get slice(): number {
    return 360 / Math.max(1, this.gifts.length);
  }

  // ---------- Building ----------

  private addLights(): void {
    const key = new SpotLight('#fff1e0', 60, 20, 0.6, 0.7, 1.6);
    key.position.set(2.2, 3.4, 5);
    key.target.position.set(0, 0, 0);
    this.scene.add(key, key.target);
    const rim = new DirectionalLight('#c9a7ff', 1.4);
    rim.position.set(-4, 2, -3);
    this.scene.add(rim);
    this.scene.add(new HemisphereLight('#ffe9f4', '#2a1640', 0.5));
  }

  private buildHalo(): Mesh<PlaneGeometry, MeshBasicMaterial> {
    const texture = softSpotTexture('rgba(255,170,225,0.55)', 'rgba(255,170,225,0)', 256);
    const halo = new Mesh(
      new PlaneGeometry(3.3, 3.3),
      new MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0.55 }),
    );
    halo.position.set(0, 0, -0.45);
    this.scene.add(halo);
    return halo;
  }

  private buildFace(size: number): { canvas: HTMLCanvasElement; texture: CanvasTexture } {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    texture.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    this.drawFace(canvas);
    return { canvas, texture };
  }

  /** The slices, photos (or emoji) and names, painted once and again as each photo arrives. */
  private drawFace(canvas: HTMLCanvasElement): void {
    const ctx = canvas.getContext('2d')!;
    const size = canvas.width;
    const c = size / 2;
    const r = c;
    const count = Math.max(1, this.gifts.length);
    const slice = (Math.PI * 2) / count;
    const font = getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
    ctx.clearRect(0, 0, size, size);

    for (let i = 0; i < count; i++) {
      const color = sliceColor(i, count);
      const start = -Math.PI / 2 + i * slice;
      const gradient = ctx.createRadialGradient(c, c, r * 0.15, c, c, r);
      gradient.addColorStop(0, shade(color, 0.35));
      gradient.addColorStop(0.55, color);
      gradient.addColorStop(1, shade(color, -0.28));
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.arc(c, c, r, start, start + slice);
      ctx.closePath();
      ctx.fillStyle = gradient;
      ctx.fill();
    }

    // Gold dividers.
    ctx.lineWidth = size * 0.007;
    ctx.strokeStyle = '#f6d58a';
    for (let i = 0; i < count && count > 1; i++) {
      const a = -Math.PI / 2 + i * slice;
      ctx.beginPath();
      ctx.moveTo(c, c);
      ctx.lineTo(c + Math.cos(a) * r, c + Math.sin(a) * r);
      ctx.stroke();
    }
    // A soft inner shadow by the rim, so the face looks set into the wheel.
    const edge = ctx.createRadialGradient(c, c, r * 0.86, c, c, r);
    edge.addColorStop(0, 'rgba(0,0,0,0)');
    edge.addColorStop(1, 'rgba(0,0,0,0.32)');
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, size, size);

    const half = Math.min(slice / 2, Math.PI / 2);
    const photoAt = r * 0.6;
    const photoR = Math.min(r * 0.19, photoAt * Math.sin(half) * 0.78);
    const labelAt = r * 0.84;
    const fontSize = Math.min(r * 0.085, ((labelAt * slice * 0.86) / 10) * 1.4);

    this.gifts.forEach((gift, i) => {
      const mid = (i + 0.5) * slice;
      ctx.save();
      ctx.translate(c, c);
      ctx.rotate(mid);
      // Photo in a white-and-gold ring, or the emoji.
      const photo = this.photos.get(i);
      ctx.save();
      ctx.shadowColor = 'rgba(0,0,0,0.35)';
      ctx.shadowBlur = size * 0.012;
      ctx.shadowOffsetY = size * 0.004;
      ctx.beginPath();
      ctx.arc(0, -photoAt, photoR + size * 0.012, 0, Math.PI * 2);
      ctx.fillStyle = '#fff8ec';
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(0, -photoAt, photoR + size * 0.012, 0, Math.PI * 2);
      ctx.lineWidth = size * 0.004;
      ctx.strokeStyle = '#e9b949';
      ctx.stroke();
      if (photo) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, -photoAt, photoR, 0, Math.PI * 2);
        ctx.clip();
        const scale = Math.max((photoR * 2) / photo.naturalWidth, (photoR * 2) / photo.naturalHeight);
        const w = photo.naturalWidth * scale;
        const h = photo.naturalHeight * scale;
        ctx.drawImage(photo, -w / 2, -photoAt - h / 2, w, h);
        ctx.restore();
      } else {
        ctx.font = `${photoR * 1.1}px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(gift.emoji || '🎁', 0, -photoAt + photoR * 0.06);
      }
      // The name, curved along the rim.
      ctx.font = `800 ${fontSize}px ${font}`;
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = size * 0.006;
      ctx.shadowOffsetY = size * 0.002;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      curvedText(ctx, fitName(ctx, gift.name, labelAt * slice * 0.84), labelAt);
      ctx.restore();
    });
    if (this.face) this.face.texture.needsUpdate = true;
  }

  private loadPhotos(): void {
    this.gifts.forEach((gift, i) => {
      if (!gift.image) return;
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.decoding = 'async';
      image.onload = () => {
        if (this.disposed) return;
        this.photos.set(i, image);
        this.drawFace(this.face.canvas);
      };
      image.src = gift.image;
    });
  }

  private buildWheel(hub: string | null): void {
    const lacquer = new MeshPhysicalMaterial({ color: '#3a1238', roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.12 });
    const gold = goldMaterial(0.22);

    const body = new Mesh(new CylinderGeometry(R, R, 0.14, 96, 1), lacquer);
    body.rotation.x = Math.PI / 2;
    this.wheel.add(body);

    const face = new Mesh(
      new CircleGeometry(R * 0.985, 128),
      new MeshPhysicalMaterial({ map: this.face.texture, roughness: 0.32, clearcoat: 0.8, clearcoatRoughness: 0.18 }),
    );
    face.position.z = 0.071;
    this.wheel.add(face);

    const rim = new Mesh(new TorusGeometry(R, 0.045, 16, 160), gold);
    rim.position.z = 0.06;
    this.wheel.add(rim);

    // Pegs at each divider: they make the pointer tick.
    const count = this.gifts.length;
    const pegGeometry = new CylinderGeometry(0.022, 0.022, 0.12, 14);
    pegGeometry.rotateX(Math.PI / 2);
    const capGeometry = new SphereGeometry(0.03, 14, 10);
    for (let i = 0; i < count && count > 1; i++) {
      const a = Math.PI / 2 - (i * Math.PI * 2) / count;
      const x = Math.cos(a) * R * 0.92;
      const y = Math.sin(a) * R * 0.92;
      const peg = new Mesh(pegGeometry, gold);
      peg.position.set(x, y, 0.13);
      const cap = new Mesh(capGeometry, gold);
      cap.position.set(x, y, 0.19);
      this.wheel.add(peg, cap);
    }

    // The hub: gold boss with her DP.
    const boss = new Mesh(new CylinderGeometry(0.24, 0.27, 0.12, 64), gold);
    boss.rotation.x = Math.PI / 2;
    boss.position.z = 0.12;
    this.wheel.add(boss);
    const ring = new Mesh(new TorusGeometry(0.205, 0.022, 12, 64), goldMaterial(0.15));
    ring.position.z = 0.18;
    this.wheel.add(ring);
    const dpMaterial = new MeshStandardMaterial({ color: '#ffffff', roughness: 0.6 });
    const dp = new Mesh(new CircleGeometry(0.2, 64), dpMaterial);
    dp.position.z = 0.182;
    this.wheel.add(dp);
    if (hub) {
      const loader = new TextureLoader();
      loader.setCrossOrigin('anonymous');
      loader.load(hub, (texture) => {
        if (this.disposed) return texture.dispose();
        texture.colorSpace = SRGBColorSpace;
        coverSquare(texture);
        dpMaterial.map = texture;
        dpMaterial.needsUpdate = true;
      });
    } else {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 256;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff3f8';
      ctx.fillRect(0, 0, 256, 256);
      ctx.font = '150px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('🎁', 128, 138);
      const texture = new CanvasTexture(canvas);
      texture.colorSpace = SRGBColorSpace;
      dpMaterial.map = texture;
    }
    this.scene.add(this.wheel);
  }

  /** The fixed outer ring with marquee bulbs. */
  private buildFrame(): void {
    const frame = new Group();
    const lacquer = new MeshPhysicalMaterial({ color: '#2a0f33', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.1 });
    const ring = new Mesh(new TorusGeometry(FRAME_R, 0.1, 24, 180), lacquer);
    ring.scale.z = 0.8;
    frame.add(ring);
    const gold = goldMaterial(0.2);
    for (const radius of [FRAME_R - 0.1, FRAME_R + 0.1]) {
      const trim = new Mesh(new TorusGeometry(radius, 0.016, 10, 180), gold);
      trim.position.z = 0.03;
      frame.add(trim);
    }
    const bulbGeometry = new SphereGeometry(0.038, 16, 12);
    const socketGeometry = new CylinderGeometry(0.03, 0.034, 0.03, 14);
    socketGeometry.rotateX(Math.PI / 2);
    for (let group = 0; group < 3; group++) {
      this.bulbMaterials.push(
        new MeshStandardMaterial({ color: '#fff6d8', emissive: '#ffc95c', emissiveIntensity: 1, roughness: 0.25 }),
      );
    }
    for (let i = 0; i < BULBS; i++) {
      const a = (i / BULBS) * Math.PI * 2;
      const x = Math.cos(a) * FRAME_R;
      const y = Math.sin(a) * FRAME_R;
      const socket = new Mesh(socketGeometry, gold);
      socket.position.set(x, y, 0.08);
      const bulb = new Mesh(bulbGeometry, this.bulbMaterials[i % 3]);
      bulb.position.set(x, y, 0.11);
      frame.add(socket, bulb);
    }
    this.scene.add(frame);
  }

  /** A red lacquer teardrop at the top, hinged so the pegs can flick it. */
  private buildPointer(): void {
    const shape = new Shape();
    shape.moveTo(0, -0.34);
    shape.bezierCurveTo(0.05, -0.2, 0.12, -0.08, 0.12, 0);
    shape.absarc(0, 0, 0.12, 0, Math.PI, false);
    shape.bezierCurveTo(-0.12, -0.08, -0.05, -0.2, 0, -0.34);
    const geometry = new ExtrudeGeometry(shape, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.018, bevelSegments: 4, curveSegments: 24 });
    geometry.translate(0, 0, -0.03);
    const body = new Mesh(geometry, new MeshPhysicalMaterial({ color: '#d61f4f', roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.08 }));
    const rivet = new Mesh(new SphereGeometry(0.05, 20, 14), goldMaterial(0.15));
    rivet.position.z = 0.05;
    rivet.scale.z = 0.6;
    this.pointer.add(body, rivet);
    this.pointer.position.set(0, FRAME_R + 0.05, 0.24);
    this.scene.add(this.pointer);
  }

  private buildStand(): void {
    const stand = new Group();
    const wood = new MeshPhysicalMaterial({ color: '#2a0f33', roughness: 0.35, clearcoat: 0.9, clearcoatRoughness: 0.15 });
    const gold = goldMaterial(0.25);
    for (const side of [-1, 1]) {
      const leg = new Mesh(new BoxGeometry(0.12, 1.9, 0.1), wood);
      const top = new Vector3(0, 0, -0.16);
      const bottom = new Vector3(side * 0.62, -1.62, -0.16);
      leg.position.copy(top).add(bottom).multiplyScalar(0.5);
      leg.scale.y = top.distanceTo(bottom) / 1.9;
      leg.rotation.z = Math.atan2(bottom.x - top.x, top.y - bottom.y);
      stand.add(leg);
    }
    const axle = new Mesh(new CylinderGeometry(0.07, 0.07, 0.3, 20), gold);
    axle.rotation.x = Math.PI / 2;
    axle.position.z = -0.1;
    stand.add(axle);
    const base = new Mesh(new CylinderGeometry(0.85, 0.92, 0.14, 64), wood);
    base.scale.z = 0.42;
    base.position.set(0, -1.68, -0.16);
    stand.add(base);
    const trim = new Mesh(new TorusGeometry(0.86, 0.018, 10, 96), gold);
    trim.rotation.x = Math.PI / 2;
    trim.scale.y = 0.42;
    trim.position.set(0, -1.61, -0.16);
    stand.add(trim);
    const shadow = new Mesh(
      new PlaneGeometry(2.6, 1.1),
      new MeshBasicMaterial({ map: softSpotTexture('rgba(0,0,0,0.5)', 'rgba(0,0,0,0)'), transparent: true, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(0, -1.76, -0.16);
    stand.add(shadow);
    this.scene.add(stand);
  }

  /** A soft glow over one slice (the won gift). */
  private buildHighlight(): Mesh<RingGeometry, MeshBasicMaterial> {
    const mesh = new Mesh(
      new RingGeometry(0.28, 0.97, 64, 1, 0, 1),
      new MeshBasicMaterial({ color: '#fff4c2', transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, side: DoubleSide }),
    );
    mesh.position.z = 0.074;
    mesh.visible = false;
    this.wheel.add(mesh);
    return mesh;
  }

  private setHighlight(index: number): void {
    this.highlighted = index;
    this.highlight.visible = index >= 0;
    if (index < 0) return;
    const slice = (Math.PI * 2) / Math.max(1, this.gifts.length);
    const old = this.highlight.geometry;
    // Slice i runs clockwise from the top; RingGeometry measures anticlockwise from +x.
    this.highlight.geometry = new RingGeometry(0.28, 0.97, 64, 1, Math.PI / 2 - (index + 1) * slice, slice);
    old.dispose();
  }

  // ---------- Running ----------

  private resize(): void {
    const parent = this.canvas.parentElement ?? this.canvas;
    const width = Math.max(1, parent.clientWidth);
    const height = Math.max(1, parent.clientHeight);
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    const tan = Math.tan((FOV * Math.PI) / 360);
    const fitHeight = (CONTENT.top - CONTENT.bottom) / 2 / tan;
    const fitWidth = CONTENT.width / 2 / (tan * this.camera.aspect);
    this.distance = Math.max(fitHeight, fitWidth) * 1.06 + 0.3;
    this.camera.updateProjectionMatrix();
  }

  private distance = 9;

  private readonly frame = (now: number) => {
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.time += dt;
    this.modeTime += dt;
    this.step(dt);
    this.animateDetails(dt);
    this.placeCamera(dt);
    this.renderer.render(this.scene, this.camera);
  };

  private step(dt: number): void {
    switch (this.mode) {
      case 'windup': {
        // Pull back a little, like a hand taking hold.
        const t = clamp(this.modeTime / 0.38, 0, 1);
        this.angle = this.windupFrom - 14 * Math.sin(t * Math.PI * 0.5);
        if (t >= 1) {
          this.mode = 'free';
          this.modeTime = 0;
          this.velocity = 0;
        }
        break;
      }
      case 'free': {
        this.velocity = Math.min(this.speed, this.velocity + this.speed * 1.8 * dt);
        this.angle += this.velocity * dt;
        if (this.pendingLand && this.velocity >= this.speed && this.modeTime > 0.5) {
          const { index, done } = this.pendingLand;
          this.pendingLand = null;
          // Far enough ahead that the slow-down is smooth (never speeds up, never reverses).
          const minimum = (this.velocity * this.landingTime) / 2.7;
          const target = stopRotation(index, this.gifts.length, Math.random(), this.angle + minimum, 0);
          this.beginLanding(target, this.velocity, done, this.landingTime);
        }
        break;
      }
      case 'landing': {
        const landing = this.landing!;
        landing.time += dt;
        const T = landing.duration;
        const s = clamp(landing.time / T, 0, 1);
        // Cubic Hermite from the current speed to a stop exactly on the target.
        const h10 = s * s * s - 2 * s * s + s;
        const h01 = -2 * s * s * s + 3 * s * s;
        const previous = this.angle;
        this.angle = landing.from + h10 * T * landing.v0 + h01 * (landing.to - landing.from);
        this.velocity = (this.angle - previous) / Math.max(dt, 1e-4);
        if (s >= 1) {
          this.angle = landing.to;
          this.velocity = 0;
          this.mode = 'rest';
          this.landing = null;
          landing.done();
        }
        break;
      }
      case 'drag':
        break;
      case 'rest':
        this.velocity = 0;
        break;
    }
    this.wheel.rotation.z = (-this.angle * Math.PI) / 180;

    // A peg passing the pointer flicks it and ticks.
    const peg = Math.floor(this.angle / this.slice);
    if (peg !== this.lastPeg && this.gifts.length > 1) {
      const direction = peg > this.lastPeg ? 1 : -1;
      this.lastPeg = peg;
      this.flap = clamp(this.flap + direction * 0.35, -0.55, 0.55);
      this.flapVelocity += direction * 6;
      if (this.mode !== 'rest' && this.time - this.lastTick > 0.03) {
        this.lastTick = this.time;
        tick(clamp(Math.abs(this.velocity) / this.speed, 0.25, 1));
      }
    }
  }

  private beginLanding(to: number, v0: number, done: () => void, duration: number): void {
    this.landing = { from: this.angle, to, v0, time: 0, duration, done };
    this.mode = 'landing';
    this.modeTime = 0;
  }

  private animateDetails(dt: number): void {
    // Pointer: a damped spring back to straight.
    this.flapVelocity += (-90 * this.flap - 9 * this.flapVelocity) * dt;
    this.flap += this.flapVelocity * dt;
    this.pointer.rotation.z = this.flap;

    // Bulbs: a slow chase at rest, a fast one while spinning, all flashing for a win.
    const spinning = this.mode === 'free' || this.mode === 'landing' || this.mode === 'windup';
    let celebrating = false;
    if (this.celebrateTime >= 0) {
      this.celebrateTime += dt;
      celebrating = this.celebrateTime < 3.2;
    }
    const rate = spinning ? 3 + (Math.abs(this.velocity) / this.speed) * 12 : 1.6;
    this.chase = (this.chase + rate * dt) % 3;
    this.bulbMaterials.forEach((material, group) => {
      let intensity: number;
      if (celebrating) {
        intensity = Math.sin(this.celebrateTime * 14) > 0 ? 3.2 : 0.3;
      } else {
        const lit = Math.floor(this.chase) === group;
        intensity = lit ? (spinning ? 3 : 2.2) : spinning ? 0.35 : 0.7;
      }
      material.emissiveIntensity = damp(material.emissiveIntensity, intensity, celebrating ? 40 : 18, dt);
    });

    // Glow over the won slice; the halo breathes brighter while it all happens.
    if (this.highlighted >= 0) {
      const pulse = celebrating ? 0.2 + 0.14 * Math.sin(this.celebrateTime * 9) : 0.1 + 0.05 * Math.sin(this.time * 2.2);
      this.highlight.material.opacity = damp(this.highlight.material.opacity, pulse, 10, dt);
    } else {
      this.highlight.material.opacity = 0;
    }
    const halo = celebrating ? 1 : spinning ? 0.8 : 0.55;
    this.halo.material.opacity = damp(this.halo.material.opacity, halo, 4, dt);
  }

  private chase = 0;

  private placeCamera(dt: number): void {
    this.parallax.x = damp(this.parallax.x, this.parallax.targetX, 3, dt);
    this.parallax.y = damp(this.parallax.y, this.parallax.targetY, 3, dt);
    const sway = this.reducedMotion ? 0 : Math.sin(this.time * 0.35) * 0.05;
    const yaw = 0.2 + sway + this.parallax.x * 0.12;
    const pitch = 0.1 + this.parallax.y * 0.06;
    const d = this.distance;
    this.camera.position.set(Math.sin(yaw) * Math.cos(pitch) * d, LOOK_Y + Math.sin(pitch) * d, Math.cos(yaw) * Math.cos(pitch) * d);
    this.camera.lookAt(0, LOOK_Y, 0);
  }

  // ---------- Touch ----------

  /** The pointer's angle around the wheel's centre on screen, in degrees clockwise. */
  private screenAngle(event: PointerEvent): number {
    const rect = this.canvas.getBoundingClientRect();
    const centre = new Vector3(0, 0, 0).project(this.camera);
    const cx = rect.left + ((centre.x + 1) / 2) * rect.width;
    const cy = rect.top + ((1 - centre.y) / 2) * rect.height;
    return (Math.atan2(event.clientY - cy, event.clientX - cx) * 180) / Math.PI;
  }

  private readonly onPointerDown = (event: PointerEvent) => {
    if (!this.interactive || (this.mode !== 'rest' && this.mode !== 'drag')) return;
    this.drag = { id: event.pointerId, lastAngle: this.screenAngle(event), lastTime: performance.now(), speed: 0, moved: 0 };
    this.mode = 'drag';
    this.canvas.setPointerCapture?.(event.pointerId);
  };

  private readonly onPointerMove = (event: PointerEvent) => {
    const drag = this.drag;
    if (!drag || drag.id !== event.pointerId || this.mode !== 'drag') return;
    const angle = this.screenAngle(event);
    let delta = angle - drag.lastAngle;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    const now = performance.now();
    const dt = Math.max(1, now - drag.lastTime) / 1000;
    drag.speed = drag.speed * 0.6 + (delta / dt) * 0.4;
    drag.lastAngle = angle;
    drag.lastTime = now;
    drag.moved += Math.abs(delta);
    this.angle += delta;
    this.velocity = drag.speed;
  };

  private readonly onPointerUp = (event: PointerEvent) => {
    const drag = this.drag;
    if (!drag || drag.id !== event.pointerId) return;
    this.drag = null;
    const recent = performance.now() - drag.lastTime < 120;
    if (recent && Math.abs(drag.speed) > 150 && drag.moved > 8) {
      // Spins go forward (clockwise) whichever way she flicked.
      this.velocity = Math.min(this.speed, Math.abs(drag.speed));
      this.begin();
      if (this.mode === 'drag') this.mode = 'rest';
    } else {
      this.mode = 'rest';
    }
  };

  private readonly onHover = (event: PointerEvent) => {
    if (event.pointerType !== 'mouse') return;
    this.parallax.targetX = clamp((event.clientX / innerWidth) * 2 - 1, -1, 1);
    this.parallax.targetY = clamp((event.clientY / innerHeight) * 2 - 1, -1, 1);
  };
}

// ---------- Helpers ----------

export function sliceColor(index: number, count: number): string {
  // Avoid two neighbours with the same colour where the list wraps around.
  if (count % WHEEL_COLORS.length === 1 && index === count - 1) return WHEEL_COLORS[2];
  return WHEEL_COLORS[index % WHEEL_COLORS.length];
}

function goldMaterial(roughness: number): MeshPhysicalMaterial {
  return new MeshPhysicalMaterial({ color: '#e7b453', metalness: 1, roughness, clearcoat: 0.3 });
}

/** Lighter (amount > 0) or darker (< 0) version of a #rrggbb colour. */
function shade(hex: string, amount: number): string {
  const value = parseInt(hex.slice(1), 16);
  const channel = (shift: number) => {
    const c = (value >> shift) & 255;
    return Math.round(amount > 0 ? c + (255 - c) * amount : c * (1 + amount));
  };
  return `rgb(${channel(16)},${channel(8)},${channel(0)})`;
}

/** Shortens a name with … until it fits the width. */
function fitName(ctx: CanvasRenderingContext2D, name: string, width: number): string {
  if (ctx.measureText(name).width <= width) return name;
  let text = name;
  while (text.length > 2 && ctx.measureText(text + '…').width > width) text = text.slice(0, -1);
  return text.trimEnd() + '…';
}

/** Draws text along an arc of this radius, centred on the top (the context is already rotated). */
function curvedText(ctx: CanvasRenderingContext2D, text: string, radius: number): void {
  const characters = Array.from(text);
  const widths = characters.map((character) => ctx.measureText(character).width);
  const total = widths.reduce((sum, width) => sum + width, 0);
  let angle = -total / 2 / radius;
  characters.forEach((character, i) => {
    const half = widths[i] / 2 / radius;
    angle += half;
    ctx.save();
    ctx.rotate(angle);
    ctx.fillText(character, 0, -radius);
    ctx.restore();
    angle += half;
  });
}

/** Crops a texture to its middle square so a photo isn't squashed on a round face. */
function coverSquare(texture: Texture): void {
  const image = texture.image as { width: number; height: number };
  const aspect = image.width / image.height;
  if (aspect > 1) {
    texture.repeat.set(1 / aspect, 1);
    texture.offset.set((1 - 1 / aspect) / 2, 0);
  } else {
    texture.repeat.set(1, aspect);
    texture.offset.set(0, (1 - aspect) / 2);
  }
}

let audioContext: AudioContext | null = null;

function audio(): AudioContext | null {
  try {
    audioContext ??= new AudioContext();
    if (audioContext.state === 'suspended') void audioContext.resume();
    return audioContext;
  } catch {
    return null;
  }
}

/** A short wooden click as a peg passes the pointer. */
function tick(loudness: number): void {
  const ctx = audio();
  if (!ctx || ctx.state !== 'running') return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(1900, now);
  osc.frequency.exponentialRampToValueAtTime(700, now + 0.025);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.09 * loudness, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.05);
}

/** A little two-note "ding-ding" for the win. */
function chime(): void {
  const ctx = audio();
  if (!ctx || ctx.state !== 'running') return;
  [0, 0.14].forEach((delay, i) => {
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = i ? 1568 : 1175;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.16, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 1);
  });
}
