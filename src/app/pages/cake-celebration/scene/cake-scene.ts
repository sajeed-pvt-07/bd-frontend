import {
  DirectionalLight,
  Group,
  HemisphereLight,
  Material,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  Object3D,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  Scene,
  Sphere,
  SpotLight,
  Texture,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { Balloons } from './balloons';
import { buildCake, CakeModel, SLICE_ANGLE, STAND_HEIGHT } from './cake-model';
import { Flames } from './flames';
import { Night, TABLE_BACK } from './night';
import { buildKnife } from './knife';
import { clamp, damp, easeInOutCubic, easeOutCubic, Tweens } from './math';
import { playPop } from './sound';
import { CAKE, softSpotTexture } from './textures';
import { TopWriting } from './writing';

export type CakeSceneEvent =
  | { type: 'ready' }
  | { type: 'balloon-popped'; remaining: number }
  | { type: 'rising' }
  | { type: 'candles-lit' }
  | { type: 'candle-tap' }
  | { type: 'candles-out' }
  | { type: 'knife-ready' }
  | { type: 'swipe-cut' }
  | { type: 'cut-done' }
  | { type: 'spun' }
  | { type: 'looked-down' }
  | { type: 'failed' };

type Stage = 'balloons' | 'rising' | 'candles' | 'blown' | 'preparing' | 'knife' | 'cutting' | 'done';

/**
 * How the camera frames things: the cake fills most of a phone's width, and about half a wide
 * screen's height so the headline above and the buttons below never cover it.
 */
const FOV = 30;
const TARGET_Y = 1.22;
const CONTENT_WIDTH = 3;
const CONTENT_HEIGHT = 2.6;
/**
 * How far the camera looks down, how much of a wide screen's height (fill) and of a phone's width
 * (width) the cake fills, and where the table's far edge sits on screen, as a fraction from the
 * top. The table is a strip across the bottom eighth, and the headline and the buttons sit
 * together above the cake.
 */
const FRAMING = { elevation: 0.2, fill: 0.36, width: 0.8, edgeOnScreen: 0.87 };
const KNIFE_HOVER = CAKE.height + 0.5;
/**
 * Looking down on the cake: swiping down raises the camera this far (radians above the table), a
 * little closer, aimed at the middle of the cake's top, which then sits this far down the screen,
 * below the headline and the buttons.
 */
const TOP_VIEW = { elevation: 1.22, closer: 0.2, onScreen: 0.66 };
/** Snow and petals on a phone (a share of the full amount), and less again for reduced motion. */
const PHONE_DENSITY = 0.55;
const REDUCED_DENSITY = 0.6;

const ROOM_LIGHT = { key: 170, rim: 1.8, fill: 0.45, environment: 0.5 };
/** Distance from the cake's centre to the middle of the slice (the centroid of a 60° sector). */
const SLICE_CENTROID = (2 * CAKE.radius * Math.sin(SLICE_ANGLE / 2)) / (3 * (SLICE_ANGLE / 2));
/** How far the slice turns when it's served, so its cut side faces the camera. */
const SLICE_TURN = (Math.PI * 2) / 3;

/**
 * The 3D birthday cake: balloons to pop, a cake that rises onto its stand, candles to blow out,
 * and a slice to cut. Plain three.js with no Angular inside; the page drives it and listens to
 * its events.
 */
export class CakeScene {
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(FOV, 1, 0.1, 80);
  private readonly tweens = new Tweens();
  private readonly environment: Texture;
  private readonly lights: { key: SpotLight; rim: DirectionalLight; fill: HemisphereLight };
  private readonly model: CakeModel;
  private readonly flames: Flames;
  private readonly backdrop: Night;
  private readonly balloons: Balloons;
  private readonly knife: Group;
  private readonly knifeMaterials: Material[];
  private readonly contactShadow: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly motion: number;
  /** How far the picture is shifted up or down on screen (-1 to 1, as a lens shift would). */
  private lift = 0;
  /** Screen size, for the lens shift. */
  private view = { width: 1, height: 1 };
  /** How far toward the view from above (0 = in front, 1 = above), and where a swipe is taking it. */
  private look = { value: 0, target: 0 };
  /** The words piped on the cake's top. */
  private readonly writing: TopWriting;
  private readonly resizeObserver: ResizeObserver;

  private stage: Stage = 'balloons';
  private time = 0;
  private lastFrame = 0;
  private readyEmitted = false;
  private disposed = false;

  // Framing
  private distance = 8;
  private zoom = 1.12;
  private tilt = { x: 0, y: 0, targetX: 0, targetY: 0 };
  private orientationBase: { beta: number; gamma: number } | null = null;
  private roomLight = 1;
  /** The candles' own light (0 = out), and how hard she's blowing on them. */
  private candleLight = 0;
  private breath = 0;
  private lookedEmitted = false;

  // Spinning by hand
  private spin = 0;
  private spinVelocity = 0;
  private spunTotal = 0;
  private spunEmitted = false;
  private lastTouched = 0;
  private pointer: { id: number; startX: number; startY: number; lastX: number; lastY: number; lastTime: number; startTime: number; dragging: boolean } | null = null;

  private readonly raycaster = new Raycaster();
  private readonly cakeBounds = new Sphere(new Vector3(0, 1.3, 0), 1.6);

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly emit: (event: CakeSceneEvent) => void,
    reducedMotion: boolean,
  ) {
    this.motion = reducedMotion ? 0.35 : 1;
    this.renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
    const mobile = window.matchMedia('(pointer: coarse)').matches;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, mobile ? 1.75 : 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;

    // Soft studio reflections, so frosting, glaze, gold and porcelain all look like real materials.
    const pmrem = new PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.environment = pmrem.fromScene(room, 0.04).texture;
    room.dispose();
    pmrem.dispose();
    this.scene.environment = this.environment;
    this.scene.environmentIntensity = ROOM_LIGHT.environment;

    this.lights = this.buildLights(mobile);
    this.contactShadow = this.buildContactShadow();

    const density = (mobile ? PHONE_DENSITY : 1) * (reducedMotion ? REDUCED_DENSITY : 1);
    this.backdrop = new Night(reducedMotion ? 0.3 : 1, density);
    this.scene.add(this.backdrop.group);

    this.model = buildCake();
    this.model.root.visible = false;
    this.scene.add(this.model.root);
    this.writing = new TopWriting(this.model.slice, this.model.rest);
    this.flames = new Flames(this.model.cake, this.scene, this.model.wickTips, this.model.wickMaterial);

    // The balloons arrive on the wind.
    this.balloons = new Balloons(this.tweens);
    this.scene.add(this.balloons.group);

    const knife = buildKnife();
    this.knife = knife.knife;
    this.knifeMaterials = knife.materials;
    this.knife.visible = false;
    this.model.cake.add(this.knife);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(canvas.parentElement ?? canvas);
    this.resize();

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('webglcontextlost', this.onContextLost);

    this.lastFrame = performance.now();
    this.renderer.setAnimationLoop(this.frame);
    void this.balloons.enter(2.2 * this.motion);
  }

  // ---- Steps the page calls -------------------------------------------------------------

  /** Pops a balloon (the next one when no index is given, e.g. from the keyboard). */
  popBalloon(index?: number): void {
    if (this.stage !== 'balloons') return;
    const target = index ?? this.balloons.nextUnpopped();
    if (target === null || !this.balloons.pop(target)) return;
    playPop();
    navigator.vibrate?.(18);
    const remaining = this.balloons.remaining;
    this.emit({ type: 'balloon-popped', remaining });
    if (remaining === 0) void this.riseCake();
  }

  /** 0..1 from the microphone. */
  setWind(level: number): void {
    if (this.stage !== 'candles') return;
    this.flames.setWind(level);
    this.breath = level;
  }

  async blowOut(): Promise<void> {
    if (this.stage !== 'candles') return;
    this.stage = 'blown';
    this.flames.blowOut();
    this.breath = 0;
    navigator.vibrate?.(30);
    void this.tweens.add(0.35, (t) => (this.candleLight = 1 - t));
    await this.tweens.wait(0.5 * this.motion);
    await this.setRoomLight(1, 1.2 * this.motion);
    // Rise up and show her the words on top, turned to face her, unless she's moving it herself.
    if (!this.pointer) {
      this.look.target = 1;
      void this.turnTo(this.nearestSpin(0), 1.1 * this.motion);
    }
    this.emit({ type: 'candles-out' });
  }

  /** From the keyboard: up looks down on the top of the cake, down comes back in front. */
  lookFromTop(above: boolean): void {
    if (!this.canSpin()) return;
    this.look.target = above ? 1 : 0;
    this.noteLook();
  }

  /** From the keyboard: gives the cake a turn left (-1) or right (1). */
  nudgeSpin(direction: number): void {
    if (!this.canSpin()) return;
    this.spinVelocity = direction * 2.4;
    this.lastTouched = this.time;
    this.noteSpin(0.45);
  }

  /** Pipes these words on top of the cake. */
  setTopWriting(text: string): void {
    this.writing.write(text);
  }

  /** Takes the candles off, turns the cake so the slice faces her, and brings the knife in. */
  async prepareCut(): Promise<void> {
    if (this.stage !== 'blown') return;
    this.stage = 'preparing';
    // Back down in front for the knife.
    this.look.target = 0;
    const candles = this.model.candles;
    const material = this.model.candleMaterial;
    material.transparent = true;
    this.flames.hide();
    const turn = this.turnTo(this.nearestSpin(-SLICE_ANGLE / 2), 1.2 * this.motion);
    await this.tweens.add(0.9 * this.motion, (t) => {
      candles.position.y = t * 0.6;
      material.opacity = 1 - t;
    });
    candles.visible = false;
    await turn;

    this.placeKnife(0, KNIFE_HOVER, 0);
    this.knife.visible = true;
    await this.tweens.add(0.5 * this.motion, (t) => this.knifeMaterials.forEach((m) => (m.opacity = t)));
    this.stage = 'knife';
    this.emit({ type: 'knife-ready' });
  }

  async cut(): Promise<void> {
    if (this.stage !== 'knife') return;
    this.stage = 'cutting';
    const m = this.motion;
    await this.cutAlong(0, m);
    await this.tweens.add(0.45 * m, (t) => this.placeKnife(t * SLICE_ANGLE, KNIFE_HOVER, 0));
    await this.cutAlong(SLICE_ANGLE, m);
    await this.tweens.add(0.45 * m, (t) => {
      this.placeKnife(SLICE_ANGLE, KNIFE_HOVER + t * 0.5, 0);
      this.knifeMaterials.forEach((material) => (material.opacity = 1 - t));
    });
    this.knife.visible = false;

    // Served like a real slice: pulled out, lifted a little, turned so its layers face her, and
    // set down at the edge of the stand.
    await this.tweens.add(0.8 * m, (t) => this.placeSlice(0.78 * t, 0.12 * t, 0));
    await this.tweens.add(1.0 * m, (t) => this.placeSlice(0.78, 0.12, SLICE_TURN * t));
    await this.tweens.add(0.7 * m, (t) => this.placeSlice(0.78 - 0.4 * t, 0.12 * (1 - t), SLICE_TURN), easeOutCubic);
    await this.turnTo(this.spin + 0.35, 1.4 * m);
    this.stage = 'done';
    this.lastTouched = this.time;
    this.emit({ type: 'cut-done' });
  }

  /** Lets the phone's tilt peek around the cake (iOS asks permission first; the page handles that). */
  enableTilt(): void {
    window.addEventListener('deviceorientation', this.onOrientation);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.renderer.setAnimationLoop(null);
    this.canvas.removeEventListener('wheel', this.onWheel);
    this.tweens.clear();
    this.resizeObserver.disconnect();
    window.removeEventListener('deviceorientation', this.onOrientation);
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    this.canvas.removeEventListener('pointermove', this.onPointerMove);
    this.canvas.removeEventListener('pointerup', this.onPointerUp);
    this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    const seen = new Set<unknown>();
    const free = (thing: { dispose?: () => void } | null | undefined) => {
      if (!thing || seen.has(thing)) return;
      seen.add(thing);
      thing.dispose?.();
    };
    this.scene.traverse((object: Object3D) => {
      const mesh = object as Mesh;
      free(mesh.geometry);
      for (const material of ([] as Material[]).concat((mesh.material as Material | Material[] | undefined) ?? [])) {
        for (const value of Object.values(material)) if (value instanceof Texture) free(value);
        free(material);
      }
    });
    this.environment.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }

  // ---- The sequence --------------------------------------------------------------------

  private async riseCake(): Promise<void> {
    this.stage = 'rising';
    await this.tweens.wait(0.6 * this.motion);
    this.emit({ type: 'rising' });
    this.backdrop.windUp();
    const root = this.model.root;
    // Brought down from above and set on the table, starting out of view on any screen.
    const reach = TARGET_Y + this.distance * Math.tan(((FOV / 2) * Math.PI) / 180) * (1 + Math.abs(this.lift));
    const from = reach * 1.3 + 1;
    root.position.y = from;
    root.visible = true;
    const duration = 3.6 * this.motion;
    await this.tweens.add(duration, (t) => {
      root.position.y = from * (1 - t);
      this.spin = -1.5 * (1 - t);
      this.zoom = 1 + 0.12 * (1 - t);
      this.contactShadow.material.opacity = clamp((t - 0.7) / 0.3, 0, 1);
    }, easeOutCubic);
    this.backdrop.land();
    this.balloons.group.visible = false;

    // Candles light one by one, then the room dims so the flames carry the light.
    await this.tweens.wait(0.3 * this.motion);
    this.flames.ignite();
    void this.tweens.add(1.6 * this.motion, (t) => (this.candleLight = t));
    await this.setRoomLight(0.42, 1.4 * this.motion);
    this.stage = 'candles';
    this.lastTouched = this.time;
    this.emit({ type: 'candles-lit' });
  }

  private async cutAlong(angle: number, m: number): Promise<void> {
    navigator.vibrate?.(16);
    await this.tweens.add(0.7 * m, (t) => this.placeKnife(angle, KNIFE_HOVER + (0.03 - KNIFE_HOVER) * t, Math.sin(t * Math.PI * 4) * 0.05), easeInOutCubic);
    await this.tweens.add(0.4 * m, (t) => this.placeKnife(angle, 0.03 + (KNIFE_HOVER - 0.03) * t, 0));
  }

  /**
   * Moves the slice `out` along its middle line, `lift`s it, and turns it by `turn` around its
   * own centre (not the cake's), the way a hand would.
   */
  private placeSlice(out: number, lift: number, turn: number): void {
    const middle = SLICE_ANGLE / 2;
    const dx = Math.sin(middle), dz = Math.cos(middle);
    const centre = SLICE_CENTROID + out;
    const cos = Math.cos(turn), sin = Math.sin(turn);
    // Rotating about the cake's centre also swings the slice's centre; take that back out.
    const sx = dx * SLICE_CENTROID, sz = dz * SLICE_CENTROID;
    this.model.slice.rotation.y = turn;
    this.model.slice.position.set(dx * centre - (sx * cos + sz * sin), lift, dz * centre - (-sx * sin + sz * cos));
  }

  /** Puts the knife along the cut line at `angle`, its edge at `height` (cake-local), handle outside. */
  private placeKnife(angle: number, height: number, saw: number): void {
    const radius = 1.2 + saw;
    this.knife.position.set(Math.sin(angle) * radius, height, Math.cos(angle) * radius);
    this.knife.rotation.y = angle + Math.PI / 2;
  }

  private setRoomLight(level: number, duration: number): Promise<void> {
    const from = this.roomLight;
    return this.tweens.add(duration, (t) => (this.roomLight = from + (level - from) * t));
  }

  private turnTo(target: number, duration: number): Promise<void> {
    const from = this.spin;
    this.spinVelocity = 0;
    return this.tweens.add(duration, (t) => (this.spin = from + (target - from) * t));
  }

  /** The angle equal to `base` (mod a full turn) closest to where the cake is now. */
  private nearestSpin(base: number): number {
    return base + Math.round((this.spin - base) / (Math.PI * 2)) * Math.PI * 2;
  }

  private canSpin(): boolean {
    return this.stage === 'candles' || this.stage === 'blown' || this.stage === 'done';
  }

  // ---- Frame -----------------------------------------------------------------------------

  private readonly frame = (): void => {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.time += dt;
    this.tweens.tick(this.time);

    if (!this.pointer?.dragging && this.canSpin()) {
      this.spin += this.spinVelocity * dt;
      this.spinVelocity *= Math.exp(-2.4 * dt);
      // Once the slice is out, the cake slowly turns by itself when left alone.
      if (this.stage === 'done' && this.time - this.lastTouched > 2.5) this.spinVelocity = damp(this.spinVelocity, 0.16, 0.8, dt);
    }
    this.model.root.rotation.y = this.spin;

    this.tilt.x = damp(this.tilt.x, this.tilt.targetX, 4, dt);
    this.tilt.y = damp(this.tilt.y, this.tilt.targetY, 4, dt);
    this.look.value = damp(this.look.value, this.look.target, 5, dt);
    const look = easeInOutCubic(this.look.value);
    const distance = this.distance * this.zoom * (1 - TOP_VIEW.closer * look);
    const elevation = FRAMING.elevation + this.tilt.y + (TOP_VIEW.elevation - FRAMING.elevation) * look;
    const aim = TARGET_Y + (STAND_HEIGHT + CAKE.height - TARGET_Y) * look;
    this.camera.position.set(
      Math.sin(this.tilt.x) * Math.cos(elevation) * distance,
      aim + Math.sin(elevation) * distance,
      Math.cos(this.tilt.x) * Math.cos(elevation) * distance,
    );
    this.camera.lookAt(0, aim, 0);
    this.shiftLens(this.lift + (1 - 2 * TOP_VIEW.onScreen - this.lift) * look);

    this.lights.key.intensity = ROOM_LIGHT.key * this.roomLight;
    this.lights.fill.intensity = ROOM_LIGHT.fill * this.roomLight;
    this.lights.rim.intensity = ROOM_LIGHT.rim * (0.6 + 0.4 * this.roomLight);
    this.scene.environmentIntensity = ROOM_LIGHT.environment * (0.35 + 0.65 * this.roomLight);

    if (this.stage === 'knife') this.placeKnife(0, KNIFE_HOVER + Math.sin(this.time * 2.2) * 0.04, 0);
    this.backdrop.setRoomLight(this.roomLight);
    // The candles' light on the table: a gentle flicker, and dimmer while she blows on them.
    const flicker = 0.9 + 0.06 * Math.sin(this.time * 11.3) + 0.04 * Math.sin(this.time * 23.7 + 1.3);
    this.backdrop.setCandleLight(this.candleLight * flicker * (1 - 0.5 * this.breath));
    this.backdrop.update(this.time, dt);
    this.balloons.update(this.time, dt);
    this.flames.update(this.time, dt, this.camera);
    this.renderer.render(this.scene, this.camera);

    if (!this.readyEmitted) {
      this.readyEmitted = true;
      this.emit({ type: 'ready' });
    }
  };

  private resize(): void {
    const host = this.canvas.parentElement ?? this.canvas;
    const width = Math.max(1, host.clientWidth), height = Math.max(1, host.clientHeight);
    this.view = { width, height };
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    const tanV = Math.tan(((FOV / 2) * Math.PI) / 180);
    const tanH = tanV * this.camera.aspect;
    const { elevation, fill, width: across, edgeOnScreen } = FRAMING;
    this.distance = Math.max(CONTENT_WIDTH / 2 / (tanH * across), CONTENT_HEIGHT / 2 / (tanV * fill));
    // Shift the picture slightly (like a tilt-shift lens: the perspective stays the same) so the
    // table's far edge sits at the same height on any screen.
    const e = elevation, d = this.distance;
    const edge = -(TARGET_Y * Math.cos(e) + TABLE_BACK * Math.sin(e)) / ((d + TARGET_Y * Math.sin(e) - TABLE_BACK * Math.cos(e)) * tanV);
    this.lift = 1 - 2 * edgeOnScreen - edge;
    this.shiftLens(this.lift);
    this.backdrop.fit(this.distance, tanH, tanV, TARGET_Y, elevation, this.lift);
  }

  /** Moves the picture up or down by this much (in screen halves) without changing its perspective. */
  private shiftLens(lift: number): void {
    const { width, height } = this.view;
    this.camera.setViewOffset(width, height, 0, (lift / 2) * height, width, height);
  }

  // ---- Building ---------------------------------------------------------------------------

  private buildLights(mobile: boolean): { key: SpotLight; rim: DirectionalLight; fill: HemisphereLight } {
    const key = new SpotLight('#fff1e2', ROOM_LIGHT.key, 30, 0.42, 0.9, 2);
    key.position.set(-3, 7, 5);
    key.target.position.set(0, 0.9, 0);
    key.castShadow = true;
    key.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
    key.shadow.bias = -0.0002;
    key.shadow.normalBias = 0.02;
    key.shadow.radius = 6;
    key.shadow.camera.near = 4;
    key.shadow.camera.far = 16;
    // The rim is the light from behind: cool moonlight.
    const rim = new DirectionalLight('#a9c4ff', ROOM_LIGHT.rim);
    rim.position.set(3.5, 3.2, -4.5);
    const fill = new HemisphereLight('#eef0ff', '#05070d', ROOM_LIGHT.fill);
    this.scene.add(key, key.target, rim, fill);
    return { key, rim, fill };
  }

  /** A soft shadow pooled on the white table under the stand. */
  private buildContactShadow(): Mesh<PlaneGeometry, MeshBasicMaterial> {
    const contact = new Mesh(
      new PlaneGeometry(3.6, 3.6),
      new MeshBasicMaterial({ map: softSpotTexture('rgba(0,0,0,0.8)', 'rgba(0,0,0,0)'), transparent: true, depthWrite: false, opacity: 0 }),
    );
    contact.rotation.x = -Math.PI / 2;
    contact.position.y = 0.002;
    contact.scale.setScalar(0.62);
    this.scene.add(contact);
    return contact;
  }

  // ---- Input -----------------------------------------------------------------------------

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.pointer) return;
    this.canvas.setPointerCapture(event.pointerId);
    const now = performance.now();
    this.pointer = { id: event.pointerId, startX: event.clientX, startY: event.clientY, lastX: event.clientX, lastY: event.clientY, lastTime: now, startTime: now, dragging: false };
    this.spinVelocity = 0;
    this.lastTouched = this.time;
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const pointer = this.pointer;
    if (!pointer || pointer.id !== event.pointerId) {
      // A mouse just hovering: a gentle parallax, like moving your head.
      if (event.pointerType === 'mouse' && !this.orientationBase) {
        const rect = this.canvas.getBoundingClientRect();
        this.tilt.targetX = ((event.clientX - rect.left) / rect.width - 0.5) * 0.16;
        this.tilt.targetY = ((event.clientY - rect.top) / rect.height - 0.5) * 0.08;
      }
      return;
    }
    const moved = Math.hypot(event.clientX - pointer.startX, event.clientY - pointer.startY);
    if (!pointer.dragging && moved > 6) pointer.dragging = true;
    if (!pointer.dragging) return;
    const now = performance.now();
    if (this.canSpin()) {
      // Swiping down lifts the camera to look down on the top; up brings it back.
      this.look.target = clamp(this.look.target + (event.clientY - pointer.lastY) / (this.canvas.clientHeight * 0.45), 0, 1);
      this.noteLook();
      // A full swipe across the screen turns the cake about once, like a product viewer.
      const angle = ((event.clientX - pointer.lastX) / this.canvas.clientWidth) * Math.PI * 1.8;
      this.spin += angle;
      const velocity = angle / Math.max(0.008, (now - pointer.lastTime) / 1000);
      this.spinVelocity = this.spinVelocity * 0.5 + velocity * 0.5;
      this.noteSpin(Math.abs(angle));
    }
    pointer.lastX = event.clientX;
    pointer.lastY = event.clientY;
    pointer.lastTime = now;
    this.lastTouched = this.time;
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    const pointer = this.pointer;
    if (!pointer || pointer.id !== event.pointerId) return;
    this.pointer = null;
    if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
    if (performance.now() - pointer.lastTime > 80) this.spinVelocity = 0;
    const dx = event.clientX - pointer.startX, dy = event.clientY - pointer.startY;
    if (this.stage === 'knife' && dy > 40 && dy > Math.abs(dx)) {
      this.emit({ type: 'swipe-cut' });
      return;
    }
    if (!pointer.dragging && performance.now() - pointer.startTime < 600) this.onTap(event);
  };

  /** A mouse wheel raises and lowers the camera, like swiping down and up. */
  private readonly onWheel = (event: WheelEvent): void => {
    if (!this.canSpin()) return;
    event.preventDefault();
    const pixels = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
    this.look.target = clamp(this.look.target + pixels / 400, 0, 1);
    this.lastTouched = this.time;
    this.noteLook();
  };

  private noteSpin(angle: number): void {
    this.spunTotal += angle;
    if (!this.spunEmitted && this.spunTotal > 0.8) {
      this.spunEmitted = true;
      this.emit({ type: 'spun' });
    }
  }

  /** Tells the page once she has looked down on the top herself, so the hint can go. */
  private noteLook(): void {
    if (this.lookedEmitted || this.look.target < 0.7) return;
    this.lookedEmitted = true;
    this.emit({ type: 'looked-down' });
  }

  private onTap(event: PointerEvent): void {
    const rect = this.canvas.getBoundingClientRect();
    const ndc = new Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    if (this.stage === 'balloons') {
      const index = this.balloons.hitTest(ndc, this.camera);
      if (index !== null) this.popBalloon(index);
    } else if (this.stage === 'candles') {
      this.raycaster.setFromCamera(ndc, this.camera);
      if (this.raycaster.ray.intersectsSphere(this.cakeBounds)) this.emit({ type: 'candle-tap' });
    }
  }

  private readonly onOrientation = (event: DeviceOrientationEvent): void => {
    if (event.beta === null || event.gamma === null) return;
    this.orientationBase ??= { beta: event.beta, gamma: event.gamma };
    this.tilt.targetX = clamp((event.gamma - this.orientationBase.gamma) / 35, -1, 1) * 0.32;
    this.tilt.targetY = clamp((this.orientationBase.beta - event.beta) / 35, -1, 1) * 0.14;
  };

  private readonly onContextLost = (event: Event): void => {
    event.preventDefault();
    this.emit({ type: 'failed' });
  };
}

