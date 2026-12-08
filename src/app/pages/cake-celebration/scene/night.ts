import {
  AdditiveBlending,
  BufferAttribute,
  CanvasTexture,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  Object3D,
  PlaneGeometry,
  Points,
  PointsMaterial,
  SRGBColorSpace,
  Texture,
} from 'three';
import { clamp, noise3, seededRandom } from './math';
import { matteGrainTexture, petalTextures, softSpotTexture } from './textures';

/** Snow at three depths, farther flakes smaller and fainter. */
const SNOW = [
  { count: 400, z: [-9, -4], size: 0.15, opacity: 0.6 },
  { count: 260, z: [-4, 0.5], size: 0.21, opacity: 0.9 },
  { count: 60, z: [1, 3], size: 0.26, opacity: 0.6 },
] as const;

/** Petals near the cake are sharp; the ones far behind it are slightly out of focus. */
const PETALS = [
  { count: 520, z: [-2.5, 2.2], blur: 0, rate: 1 },
  { count: 210, z: [-6, -2.5], blur: 1, rate: 0.45 },
] as const;

/** Petals per second (near layer) at full wind. */
const MAX_RATE = 240;
/** The first big gust, as the cake comes down: seconds of full wind. */
const FIRST_GUST = 4.6;
/** Afterwards: a steady breeze, and a gust every few seconds. */
const BREEZE = 0.22;
const GUST = { peak: 0.6, duration: 2.6, every: [4, 7] } as const;
/** The cake on its stand, as a simple cylinder that snow and petals can't pass through. */
const CAKE = { radius: 1.45, top: 1.72 };
/** Where the stand's foot meets the floor, for the puff of snow powder when the cake is set down. */
const FOOT_RADIUS = 0.68;

/** Where the table's far edge is: just behind the stand. The camera frames it about two thirds down the screen. */
export const TABLE_BACK = -1;

/**
 * A matte white table under a spotlight, like a product photo: its top runs from a crisp far edge
 * just behind the stand, against the black, to past the bottom of the screen. Brightest around the
 * cake, a little greyer toward the front and the sides.
 */
const TABLE = { front: 9, width: 40, grain: 0.5, columns: 160 };

/** The table's colour where the spotlight is brightest (sRGB 0–255): a cool, matte white, as in the reference photo. */
const TABLE_PEAK = [234, 236, 240] as const;

/** The table top from the far edge forward, as [y, z] rows: close together near the cake so the light falls off smoothly. */
const TABLE_ROWS: readonly (readonly [number, number])[] = [
  ...Array.from({ length: 25 }, (_, i) => [0, TABLE_BACK + i * 0.25] as const),
  [0, 5.5], [0, 6], [0, 7], [0, 8], [0, TABLE.front],
];

/**
 * How much of the spotlight reaches a point on the table (1 = brightest, in sRGB terms). Measured
 * off the reference photo: a pool centred just in front of the cake, dimming toward the front, and
 * much more toward the far corners, so the sides of the back edge go grey.
 */
/** The candles' warm light pooled on the table round the stand: how far it reaches, and how bright it gets. */
const CANDLE_POOL = { size: 11, strength: 0.4 };

/**
 * How dark the table gets when the room is dimmed for the candles (its colour at room light 0), so
 * the candles' warm pool shows on it. At full light it's exactly as measured.
 */
const TABLE_DIM = 0.34;

function tableLight(x: number, z: number): number {
  const forward = Math.exp(-(((z - 0.9) / 13) ** 2));
  const width = 10.6 + 0.6 * z;
  const across = Math.exp(-((x / width) ** 2));
  return forward * Math.max(across, 0.45);
}

interface Flake {
  x: number;
  y: number;
  z: number;
  fall: number;
  sway: number;
  phase: number;
  /** Seconds left lying on the snow before it fades; 0 while falling. */
  settled: number;
}

interface Petal {
  alive: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  wx: number;
  wy: number;
  wz: number;
  size: number;
  seed: number;
  /** Seconds left resting on the snow; 0 while flying. */
  resting: number;
}

interface PetalLayer {
  mesh: InstancedMesh;
  petals: Petal[];
  z: readonly [number, number];
  rate: number;
  owed: number;
}

interface Gust {
  start: number;
  duration: number;
  peak: number;
}

interface Speck {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
}

/** A petal shaped like a shallow cup, so it catches the light differently as it tumbles. */
function cuppedPetal(): PlaneGeometry {
  const geometry = new PlaneGeometry(1, 1, 6, 6);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i);
    position.setZ(i, 0.22 * (x * x + 0.5 * y * y));
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** Points that can each fade on their own (white, with a per-point alpha). */
function fadingPoints(count: number, map: Texture, size: number, opacity = 1): Points<BufferGeometry, PointsMaterial> {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(count * 3), 3).setUsage(DynamicDrawUsage));
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(count * 4).fill(1), 4).setUsage(DynamicDrawUsage));
  const material = new PointsMaterial({
    map,
    size,
    opacity,
    vertexColors: true,
    sizeAttenuation: true,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const points = new Points(geometry, material);
  points.frustumCulled = false;
  return points;
}

/**
 * A snowy, windy winter night: a milky white floor in the dark, snow falling straight down and settling on it, and rose petals blown in from the right edge, as if someone just out of frame is
 * blowing them across. The big gust comes as the cake is set down; then the wind keeps coming.
 */
export class Night {
  readonly group = new Group();
  private readonly snow: { points: Points<BufferGeometry, PointsMaterial>; flakes: Flake[] }[] = [];
  private readonly layers: PetalLayer[] = [];
  private readonly floor: Mesh;
  private readonly candlePool: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly powder: { points: Points<BufferGeometry, PointsMaterial>; specks: Speck[] };
  private readonly random = seededRandom(21);
  private readonly dummy = new Object3D();

  private frame = { distance: 10, tanH: 0.3, tanV: 0.27, centerY: 1, lift: 0 };
  private placed = false;
  private time = 0;
  private wind = 0;
  private breeze = 0;
  private cakeDown = false;
  private readonly gusts: Gust[] = [];
  private nextGust = Infinity;

  /**
   * @param speed below 1 for reduced motion: slower snow and a much softer wind.
   * @param density below 1 on phones: fewer flakes and petals, so it stays smooth.
   */
  constructor(
    private readonly speed = 1,
    private readonly density = 1,
  ) {
    this.floor = this.buildTable();
    this.candlePool = this.buildCandlePool();

    const flake = softSpotTexture('rgba(255, 255, 255, 1)', 'rgba(255, 255, 255, 0)', 64);
    for (const layer of SNOW) {
      const count = Math.round(layer.count * density);
      const flakes: Flake[] = Array.from({ length: count }, () => ({
        x: 0, y: 0,
        z: layer.z[0] + this.random() * (layer.z[1] - layer.z[0]),
        fall: 0.85 + this.random() * 0.6,
        sway: 0.04 + this.random() * 0.08,
        phase: this.random() * Math.PI * 2,
        settled: 0,
      }));
      const points = fadingPoints(count, flake, layer.size, layer.opacity);
      this.group.add(points);
      this.snow.push({ points, flakes });
    }

    this.powder = { points: fadingPoints(70, flake, 0.13), specks: [] };
    this.group.add(this.powder.points);

    const [sharp, soft] = petalTextures();
    const shape = cuppedPetal();
    for (const layer of PETALS) {
      const map = layer.blur ? soft : sharp;
      const material = new MeshStandardMaterial({
        map,
        side: DoubleSide,
        transparent: true,
        depthWrite: false,
        roughness: 0.5,
        // A little of their own colour, so they never turn into black specks in the dark.
        emissive: '#ffffff',
        emissiveMap: map,
        emissiveIntensity: 0.2,
      });
      const count = Math.round(layer.count * density);
      const mesh = new InstancedMesh(shape, material, count);
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.frustumCulled = false;
      const shade = new Color();
      for (let i = 0; i < count; i++) mesh.setColorAt(i, shade.setScalar(0.7 + this.random() * 0.3));
      const petals = Array.from({ length: count }, () => ({ alive: false }) as Petal);
      this.group.add(mesh);
      this.layers.push({ mesh, petals, z: layer.z, rate: layer.rate, owed: 0 });
    }
    this.hideDeadPetals();
  }

  /**
   * Matches the snow and the petals' path to what the camera sees, and runs the floor past the
   * bottom of the view on any screen shape.
   */
  fit(cameraDistance: number, tanH: number, tanV: number, centerY: number, _elevation = 0, lift = 0): void {
    this.frame = { distance: cameraDistance, tanH, tanV, centerY, lift };
    // Past the camera, so the floor always reaches the bottom edge of the screen.

    if (this.placed) return;
    this.placed = true;
    for (const { flakes } of this.snow) {
      for (const flake of flakes) {
        const { halfWidth, top, bottom } = this.bounds(flake.z);
        flake.x = (this.random() * 2 - 1) * halfWidth;
        flake.y = Math.max(this.surface(flake.x, flake.z) ?? bottom, bottom) + this.random() * (top - bottom);
      }
    }
  }

  /** The cake is coming: the big gust of petals from the right. */
  windUp(): void {
    if (this.gusts.length || this.breeze) return;
    this.gusts.push({ start: this.time, duration: FIRST_GUST, peak: this.speed < 1 ? 0.35 : 1 });
    this.breeze = BREEZE;
    this.nextGust = this.time + FIRST_GUST + GUST.every[0];
  }

  /** The cake has been set down: a soft puff of snow powder around the stand. */
  land(): void {
    this.cakeDown = true;
    const r = this.random;
    this.powder.specks = Array.from({ length: 70 }, () => {
      const angle = r() * Math.PI * 2;
      const out = 0.5 + r() * 1.1;
      return {
        x: Math.sin(angle) * FOOT_RADIUS,
        y: 0.03,
        z: Math.cos(angle) * FOOT_RADIUS,
        vx: Math.sin(angle) * out,
        vy: 0.35 + r() * 0.7,
        vz: Math.cos(angle) * out,
        age: 0,
        life: 0.9 + r() * 0.8,
      };
    });
  }

  update(time: number, dt: number): void {
    this.time = time;
    const step = dt * this.speed;
    this.updateWind(time, dt);
    this.updateSnow(time, step);
    this.updatePowder(step);
    for (const layer of this.layers) this.updatePetals(layer, time, step);
  }

  /**
   * The matte white table. Its light is shaped by hand (lit for real, it picked up hot spots and
   * grey patches that looked glossy). It dims a touch with the room when the candles are lit.
   */
  private buildTable(): Mesh {
    const rows = TABLE_ROWS.length, columns = TABLE.columns + 1;
    const positions = new Float32Array(rows * columns * 3);
    const colors = new Float32Array(rows * columns * 3);
    const uvs = new Float32Array(rows * columns * 2);
    const color = new Color();
    let along = 0;
    TABLE_ROWS.forEach(([y, z], row) => {
      if (row > 0) along += Math.hypot(y - TABLE_ROWS[row - 1][0], z - TABLE_ROWS[row - 1][1]);
      for (let column = 0; column < columns; column++) {
        const x = (column / TABLE.columns - 0.5) * TABLE.width;
        const i = row * columns + column;
        const light = tableLight(x, z);
        positions.set([x, y, z], i * 3);
        // Shaded in sRGB, like the photo it was measured from, then stored in the renderer's linear space.
        const [r, g, b] = TABLE_PEAK.map(channel => (channel / 255) * light);
        color.setRGB(r, g, b, SRGBColorSpace);
        colors.set([color.r, color.g, color.b], i * 3);
        uvs.set([x / TABLE.grain, along / TABLE.grain], i * 2);
      }
    });
    const indices: number[] = [];
    for (let row = 0; row < rows - 1; row++) {
      for (let column = 0; column < columns - 1; column++) {
        const a = row * columns + column, b = a + 1, c = a + columns, d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setAttribute('color', new BufferAttribute(colors, 3));
    geometry.setAttribute('uv', new BufferAttribute(uvs, 2));
    geometry.setIndex(indices);
    const table = new Mesh(
      geometry,
      new MeshBasicMaterial({ map: matteGrainTexture(), vertexColors: true, toneMapped: false, side: DoubleSide }),
    );
    this.group.add(table);
    return table;
  }

  /** The room's light level (1 = full), so the table dims with everything else for the candles. */
  setRoomLight(level: number): void {
    (this.floor.material as MeshBasicMaterial).color.setScalar(TABLE_DIM + (1 - TABLE_DIM) * level);
  }

  /** How brightly the candles are burning (0 = out), for their warm light on the table. */
  setCandleLight(level: number): void {
    this.candlePool.visible = level > 0.002;
    this.candlePool.material.opacity = CANDLE_POOL.strength * level;
  }

  /** A warm glow lying on the table round the stand, added on top of the white. */
  private buildCandlePool(): Mesh<PlaneGeometry, MeshBasicMaterial> {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const context = canvas.getContext('2d')!;
    const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    // Falls off like light does: bright close in, a long soft tail.
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      gradient.addColorStop(t, `rgba(255, 128, 40, ${(Math.exp(-3.2 * t * t) * (1 - t * t)).toFixed(3)})`);
    }
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
    const map = new CanvasTexture(canvas);
    map.colorSpace = SRGBColorSpace;
    const pool = new Mesh(
      new PlaneGeometry(CANDLE_POOL.size, CANDLE_POOL.size),
      new MeshBasicMaterial({ map, transparent: true, blending: AdditiveBlending, depthWrite: false, toneMapped: false, opacity: 0 }),
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.y = 0.003;
    pool.visible = false;
    this.group.add(pool);
    return pool;
  }

  /** Height of the table top under a point, or null off the table (behind its far edge). */
  private surface(x: number, z: number): number | null {
    return z >= TABLE_BACK && z <= TABLE.front && Math.abs(x) < TABLE.width / 2 ? 0 : null;
  }

  /** How wide the view is at a depth, and where its top and bottom edges are. */
  private bounds(z: number): { halfWidth: number; top: number; bottom: number } {
    const depth = Math.max(1, this.frame.distance - z);
    const halfHeight = depth * this.frame.tanV;
    // The picture may be shifted down (lift below 0), showing more sky above.
    const shift = -this.frame.lift * halfHeight;
    return {
      halfWidth: depth * this.frame.tanH,
      top: this.frame.centerY + shift + halfHeight + 0.6,
      bottom: this.frame.centerY + shift - halfHeight - 0.6,
    };
  }

  private insideCake(x: number, y: number, z: number): boolean {
    return this.cakeDown && y < CAKE.top && x * x + z * z < CAKE.radius * CAKE.radius;
  }

  private updateWind(time: number, dt: number): void {
    if (time >= this.nextGust) {
      this.gusts.push({ start: time, duration: GUST.duration, peak: GUST.peak * Math.min(1, this.speed * 2) });
      this.nextGust = time + GUST.duration + GUST.every[0] + this.random() * (GUST.every[1] - GUST.every[0]);
    }
    let target = this.breeze;
    for (let i = this.gusts.length - 1; i >= 0; i--) {
      const gust = this.gusts[i];
      const t = time - gust.start;
      if (t > gust.duration) {
        this.gusts.splice(i, 1);
        continue;
      }
      // Quick to arrive, slow to die down.
      const envelope = clamp(t / 0.5, 0, 1) * clamp((gust.duration - t) / 1.4, 0, 1);
      target = Math.max(target, gust.peak * envelope);
    }
    this.wind += (target - this.wind) * Math.min(1, dt * 3);
  }

  private dropFlake(flake: Flake): void {
    const { halfWidth, top } = this.bounds(flake.z);
    flake.settled = 0;
    flake.y = top;
    flake.x = (this.random() * 2 - 1) * halfWidth;
  }

  private updateSnow(time: number, step: number): void {
    for (const { points, flakes } of this.snow) {
      const position = points.geometry.getAttribute('position') as BufferAttribute;
      const color = points.geometry.getAttribute('color') as BufferAttribute;
      flakes.forEach((flake, i) => {
        let alpha = 1;
        if (flake.settled > 0) {
          // Lying on the floor, then slowly gone.
          flake.settled -= step;
          alpha = clamp(flake.settled / 1.2, 0, 1);
          if (flake.settled <= 0) this.dropFlake(flake);
        } else {
          flake.y -= flake.fall * step;
          // Straight down, whatever the wind does to the petals, with only a gentle flutter.
          flake.x += Math.sin(time * 0.7 + flake.phase) * flake.sway * step;
          const floor = this.surface(flake.x, flake.z);
          const { halfWidth, bottom } = this.bounds(flake.z);
          if (floor !== null && flake.y <= floor + 0.02 && flake.y > floor - 0.3) {
            // Settles on the floor.
            flake.y = floor + 0.02;
            flake.settled = 2 + this.random() * 3;
          } else if (this.insideCake(flake.x, flake.y, flake.z) || Math.abs(flake.x) > halfWidth + 0.2 || flake.y < bottom) {
            this.dropFlake(flake);
          }
        }
        position.setXYZ(i, flake.x, flake.y, flake.z);
        color.setW(i, alpha);
      });
      position.needsUpdate = true;
      color.needsUpdate = true;
    }
  }

  private updatePowder(step: number): void {
    const { points, specks } = this.powder;
    if (!specks.length) return;
    const position = points.geometry.getAttribute('position') as BufferAttribute;
    const color = points.geometry.getAttribute('color') as BufferAttribute;
    let alive = false;
    for (let i = 0; i < position.count; i++) {
      const speck = specks[i];
      if (!speck || speck.age >= speck.life) {
        color.setW(i, 0);
        continue;
      }
      alive = true;
      speck.age += step;
      speck.vy -= 1.3 * step;
      const drag = Math.exp(-2.2 * step);
      speck.vx *= drag;
      speck.vz *= drag;
      speck.x += speck.vx * step;
      speck.y = Math.max((this.surface(speck.x, speck.z) ?? -10) + 0.02, speck.y + speck.vy * step);
      speck.z += speck.vz * step;
      position.setXYZ(i, speck.x, speck.y, speck.z);
      color.setW(i, 0.8 * (1 - speck.age / speck.life));
    }
    position.needsUpdate = true;
    color.needsUpdate = true;
    if (!alive) this.powder.specks = [];
  }

  private updatePetals(layer: PetalLayer, time: number, step: number): void {
    layer.owed += this.wind * MAX_RATE * this.density * layer.rate * step;
    for (const petal of layer.petals) {
      if (layer.owed < 1) break;
      if (petal.alive) continue;
      this.spawn(petal, layer.z);
      layer.owed -= 1;
    }
    layer.owed = Math.min(layer.owed, 4);

    const push = 1 + 4 * this.wind;
    const swirl = 0.4 + this.wind;
    const drag = Math.min(1, 1.4 * step);
    let changed = false;
    layer.petals.forEach((petal, i) => {
      if (!petal.alive) return;
      changed = true;
      if (petal.resting > 0) this.rest(petal, step);
      else this.fly(petal, time, step, push, swirl, drag);

      const { halfWidth, top, bottom } = this.bounds(petal.z);
      if (!petal.alive || petal.x < -halfWidth - 0.4 || petal.y > top + 0.4 || petal.y < bottom) {
        petal.alive = false;
        this.dummy.scale.setScalar(0);
      } else {
        this.dummy.position.set(petal.x, petal.y, petal.z);
        this.dummy.rotation.set(petal.rx, petal.ry, petal.rz);
        // A resting petal sinks into the snow at the end.
        this.dummy.scale.setScalar(petal.size * (petal.resting > 0 ? Math.min(1, petal.resting / 0.6) : 1));
      }
      this.dummy.updateMatrix();
      layer.mesh.setMatrixAt(i, this.dummy.matrix);
    });
    if (changed) layer.mesh.instanceMatrix.needsUpdate = true;
  }

  private fly(petal: Petal, time: number, step: number, push: number, swirl: number, drag: number): void {
    // The wind blows right to left, with eddies that lift, drop and twist each petal.
    const t = time * 0.5 + petal.seed;
    const windX = -push + (noise3(petal.x * 0.5, petal.y * 0.5, t) - 0.5) * 1.4 * swirl;
    const windY = 0.15 * this.wind + (noise3(petal.y * 0.5 + 17, petal.z * 0.5, t) - 0.5) * 2.4 * swirl;
    const windZ = (noise3(petal.z * 0.5 + 31, petal.x * 0.5, t) - 0.5) * 0.9 * swirl;
    petal.vx += (windX - petal.vx) * drag;
    petal.vy += (windY - petal.vy) * drag - 0.4 * step;
    petal.vz += (windZ - petal.vz) * drag;
    petal.x += petal.vx * step;
    petal.y += petal.vy * step;
    petal.z += petal.vz * step;

    // The wind carries petals around the cake, not through it.
    if (this.insideCake(petal.x, petal.y, petal.z)) {
      const distance = Math.max(0.001, Math.hypot(petal.x, petal.z));
      const nx = petal.x / distance, nz = petal.z / distance;
      petal.x = nx * CAKE.radius;
      petal.z = nz * CAKE.radius;
      const inward = petal.vx * nx + petal.vz * nz;
      if (inward < 0) {
        petal.vx -= inward * nx;
        petal.vz -= inward * nz;
      }
    }

    // Faster petals tumble faster.
    const tumble = step * (0.35 + 0.65 * Math.min(1, Math.hypot(petal.vx, petal.vy) / 2.5));
    petal.rx += petal.wx * tumble;
    petal.ry += petal.wy * tumble;
    petal.rz += petal.wz * tumble;

    // Touching the floor: it settles there, lying flat.
    const floor = this.surface(petal.x, petal.z);
    if (floor !== null && petal.y <= floor + 0.012 && petal.y > floor - 0.3) {
      petal.y = floor + 0.012;
      petal.resting = 2.5 + this.random() * 3.5;
      petal.rx = -Math.PI / 2 + (this.random() - 0.5) * 0.4;
      petal.ry = (this.random() - 0.5) * 0.4;
      petal.vx *= 0.3;
      petal.vz *= 0.3;
    }
  }

  private rest(petal: Petal, step: number): void {
    // Nudged along the floor a little by the wind, then gone.
    petal.vx += (-0.25 * this.wind - petal.vx) * Math.min(1, 2 * step);
    petal.vz *= Math.exp(-3 * step);
    petal.x += petal.vx * step;
    petal.z += petal.vz * step;
    petal.resting -= step;
    // Blown off the front edge: it falls away.
    if (petal.resting <= 0 || this.surface(petal.x, petal.z) === null) petal.alive = false;
  }

  /** A new petal leaves the hand just past the right edge, fanning out as it flies. */
  private spawn(petal: Petal, z: readonly [number, number]): void {
    const r = this.random;
    petal.z = z[0] + r() * (z[1] - z[0]);
    const { halfWidth } = this.bounds(petal.z);
    const spread = (r() + r() + r()) / 3 - 0.5;
    const halfHeight = Math.max(1, this.frame.distance - petal.z) * this.frame.tanV;
    petal.x = halfWidth + 0.25;
    petal.y = Math.max(0.3, this.frame.centerY + halfHeight * (0.1 + spread * 0.55));
    const speed = (4.2 + r() * 2.2) * (0.5 + 0.5 * this.wind);
    const angle = 0.08 + (r() - 0.5) * 0.7;
    petal.vx = -Math.cos(angle) * speed;
    petal.vy = Math.sin(angle) * speed;
    petal.vz = (r() - 0.5) * 0.6;
    petal.rx = r() * Math.PI * 2;
    petal.ry = r() * Math.PI * 2;
    petal.rz = r() * Math.PI * 2;
    petal.wx = (r() < 0.5 ? -1 : 1) * (3 + r() * 4);
    petal.wy = (r() < 0.5 ? -1 : 1) * (2.5 + r() * 3.5);
    petal.wz = (r() - 0.5) * 5;
    petal.size = 0.065 + r() * 0.045;
    petal.seed = r() * 100;
    petal.resting = 0;
    petal.alive = true;
  }

  private hideDeadPetals(): void {
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    for (const layer of this.layers) {
      for (let i = 0; i < layer.petals.length; i++) layer.mesh.setMatrixAt(i, this.dummy.matrix);
      layer.mesh.instanceMatrix.needsUpdate = true;
    }
  }
}
