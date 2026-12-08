import {
  BufferGeometry,
  CapsuleGeometry,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Object3D,
  Quaternion,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { fbm3, seededRandom } from './math';
import { CAKE, cutFaceTextures } from './textures';

/** The slice that comes out: from angle 0 to SLICE_ANGLE (radians, around the cake's centre). */
export const SLICE_ANGLE = Math.PI / 3;
/** Height of the stand's plate, where the cake sits. */
export const STAND_HEIGHT = 0.62;

export interface CakeModel {
  /** Stand + cake; spin this to turn everything. */
  root: Group;
  /** The cake on top of the stand (cake-local coordinates: y = 0 is the bottom of the cake). */
  cake: Group;
  /** The wedge that slides out after the cut. */
  slice: Group;
  /** Everything else of the cake, which stays on the stand. */
  rest: Group;
  /** The "2" and "5" candles. */
  candles: Group;
  candleMaterial: MeshPhysicalMaterial;
  /** Wick tips in cake-local coordinates, where the flames sit. */
  wickTips: Vector3[];
  /** Shared by both wicks; glows orange for a moment after the flames go out. */
  wickMaterial: MeshStandardMaterial;
}

const R = CAKE.radius;
const H = CAKE.height;
const EDGE = 0.06;

/** A chocolate cake: milk-chocolate buttercream, dark ganache drip, raspberries and truffles. */
const materials = () => ({
  frosting: new MeshPhysicalMaterial({
    color: '#7a4a34',
    roughness: 0.5,
    sheen: 0.35,
    sheenRoughness: 0.6,
    sheenColor: new Color('#c99c80'),
    clearcoat: 0.15,
    clearcoatRoughness: 0.5,
    // Both sides, so the edge of the coat looks solid where the cake is cut.
    side: DoubleSide,
  }),
  piping: new MeshPhysicalMaterial({
    color: '#8b5a41',
    roughness: 0.48,
    sheen: 0.35,
    sheenRoughness: 0.6,
    sheenColor: new Color('#d6aa8c'),
  }),
  ganache: new MeshPhysicalMaterial({
    color: '#24100a',
    roughness: 0.3,
    clearcoat: 0.6,
    clearcoatRoughness: 0.12,
    // Less of the white room in the reflection, so the ganache stays brown rather than grey.
    envMapIntensity: 0.3,
    side: DoubleSide,
  }),
  porcelain: new MeshPhysicalMaterial({ color: '#f6f2ec', roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.06 }),
  gold: new MeshPhysicalMaterial({ color: '#e2b867', metalness: 1, roughness: 0.26 }),
  raspberry: new MeshPhysicalMaterial({
    color: '#ffffff',
    roughness: 0.36,
    clearcoat: 0.55,
    clearcoatRoughness: 0.3,
    sheen: 0.35,
    sheenColor: new Color('#ff8a9a'),
  }),
  truffle: new MeshPhysicalMaterial({
    color: '#3b2016',
    roughness: 0.95,
    sheen: 0.6,
    sheenRoughness: 0.9,
    sheenColor: new Color('#8a5a44'),
  }),
  wick: new MeshStandardMaterial({ color: '#1d1714', roughness: 0.9, emissive: '#ff6a1a', emissiveIntensity: 0 }),
});

type Materials = ReturnType<typeof materials>;

/** Which part an angle belongs to: inside the slice, or the rest of the cake. */
const inSlice = (angle: number, margin = 0) => {
  const a = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  return a > margin && a < SLICE_ANGLE - margin;
};
const nearCut = (angle: number, margin: number) => {
  const a = ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  return a < margin || Math.abs(a - SLICE_ANGLE) < margin || Math.PI * 2 - a < margin;
};
const onCircle = (radius: number, angle: number, y: number) => new Vector3(Math.sin(angle) * radius, y, Math.cos(angle) * radius);

const SEGMENTS = 180;
const SLICE_COLUMNS = Math.round((SLICE_ANGLE / (Math.PI * 2)) * SEGMENTS);

/**
 * Lathes a profile all the way round, shapes it, and works out its lighting as one piece, then
 * splits it into the slice and the rest. Because the normals come before the split, the two
 * parts join without a visible line until the knife goes in.
 */
function splitLathe(points: Vector2[], shape: (v: Vector3) => void): { slice: BufferGeometry; rest: BufferGeometry } {
  const geometry = new LatheGeometry(points, SEGMENTS);
  const position = geometry.getAttribute('position');
  const v = new Vector3();
  for (let i = 0; i < position.count; i++) {
    shape(v.fromBufferAttribute(position, i));
    position.setXYZ(i, v.x, v.y, v.z);
  }
  geometry.computeVertexNormals();
  // The first and last columns sit in the same place: give them the same normal too.
  const normal = geometry.getAttribute('normal');
  const rows = points.length;
  const a = new Vector3(), b = new Vector3();
  for (let j = 0; j < rows; j++) {
    a.fromBufferAttribute(normal, j).add(b.fromBufferAttribute(normal, SEGMENTS * rows + j)).normalize();
    normal.setXYZ(j, a.x, a.y, a.z);
    normal.setXYZ(SEGMENTS * rows + j, a.x, a.y, a.z);
  }
  // LatheGeometry stores its triangles column by column, so the slice is the first few columns.
  const index = Array.from(geometry.getIndex()!.array);
  const split = SLICE_COLUMNS * (rows - 1) * 6;
  const part = (triangles: number[]) => {
    const piece = new BufferGeometry();
    for (const name of ['position', 'normal', 'uv']) piece.setAttribute(name, geometry.getAttribute(name));
    piece.setIndex(triangles);
    return piece;
  };
  return { slice: part(index.slice(0, split)), rest: part(index.slice(split)) };
}

/** Buttercream body: straight sides, rounded top edge. */
function frostingProfile(): Vector2[] {
  const points: Vector2[] = [];
  for (let i = 0; i <= 24; i++) points.push(new Vector2(R, (i / 24) * (H - EDGE)));
  for (let i = 1; i <= 10; i++) {
    const a = (i / 10) * (Math.PI / 2);
    points.push(new Vector2(R - EDGE + Math.cos(a) * EDGE, H - EDGE + Math.sin(a) * EDGE));
  }
  for (let i = 1; i <= 18; i++) points.push(new Vector2((R - EDGE) * (1 - i / 18), H));
  return points;
}

/**
 * Hand-spread texture: spatula ridges and gentle unevenness. It only ever pushes outwards, so the
 * flat cut faces inside never poke through the frosting.
 */
function spreadFrosting(v: Vector3): void {
  const radius = Math.hypot(v.x, v.z);
  if (radius < 1e-4) return;
  const angle = Math.atan2(v.x, v.z);
  const nx = Math.cos(angle) * 3, nz = Math.sin(angle) * 3;
  if (v.y < H - EDGE * 0.5) {
    const wobble = (fbm3(nx, v.y * 5, nz) + 0.5) * 0.012;
    const ridges = (Math.sin(v.y * 62 + fbm3(nx * 2, v.y * 3, nz * 2) * 6) + 1) * 0.0011;
    const scale = (radius + wobble + ridges) / radius;
    v.x *= scale;
    v.z *= scale;
  } else {
    v.y += (fbm3(v.x * 3, 5, v.z * 3) + 0.5) * 0.008;
  }
}

const GLAZE = 0.011;

/** Dark ganache: a thin layer over the top that wraps the edge. */
function glazeProfile(): Vector2[] {
  const points: Vector2[] = [];
  for (let i = 0; i <= 12; i++) {
    const a = -0.3 + (i / 12) * (Math.PI / 2 + 0.3);
    points.push(new Vector2(R - EDGE + Math.cos(a) * (EDGE + GLAZE + 0.008), H - EDGE + Math.sin(a) * (EDGE + GLAZE + 0.006)));
  }
  for (let i = 1; i <= 14; i++) points.push(new Vector2((R - EDGE) * (1 - i / 14), H + GLAZE + 0.006));
  return points;
}

/** Gives the ganache an uneven hem where it runs over the edge. */
function hemGlaze(v: Vector3): void {
  if (v.y >= H - EDGE + 0.01) return;
  const angle = Math.atan2(v.x, v.z);
  v.y += (fbm3(Math.cos(angle) * 6, 1, Math.sin(angle) * 6) - 0.1) * 0.05;
}

/** The exposed inside of the cake on one cut plane. */
function cutFace(angle: number, material: MeshStandardMaterial): Mesh {
  const shape = new Shape();
  shape.moveTo(0, 0);
  for (const point of frostingProfile()) shape.lineTo(point.x, point.y);
  shape.lineTo(0, 0);
  const geometry = new ShapeGeometry(shape, 12);
  // ShapeGeometry's UVs are its x/y; scale them to the 0..1 texture space.
  const uv = geometry.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / R, uv.getY(i) / H);
  const mesh = new Mesh(geometry, material);
  mesh.rotation.y = angle - Math.PI / 2;
  mesh.receiveShadow = true;
  return mesh;
}

/** A piped star-tip swirl of buttercream. */
function rosetteGeometry(): BufferGeometry {
  const height = 0.17, base = 0.1;
  const points: Vector2[] = [];
  for (let i = 0; i <= 26; i++) {
    const t = i / 26;
    points.push(new Vector2(Math.max(0.0005, base * Math.pow(1 - Math.pow(t, 2.1), 0.55) * (1 + 0.18 * Math.sin(t * Math.PI))), t * height));
  }
  const lathed = new LatheGeometry(points, 56);
  lathed.deleteAttribute('uv');
  lathed.deleteAttribute('normal');
  const geometry = mergeVertices(lathed);
  const position = geometry.getAttribute('position');
  const v = new Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i);
    const u = Math.atan2(v.x, v.z), h = v.y / height;
    const ridge = 1 + 0.17 * Math.cos(8 * u + h * 7.5) * (1 - h * 0.4);
    position.setXYZ(i, v.x * ridge, v.y, v.z * ridge);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** A raspberry: little drupelets around a dome, hollow side down. */
function raspberry(material: MeshPhysicalMaterial, random: () => number): Object3D {
  const count = 48;
  const drupelet = new SphereGeometry(1, 10, 8);
  const mesh = new InstancedMesh(drupelet, material, count);
  const matrix = new Matrix4(), q = new Quaternion(), scale = new Vector3(), color = new Color();
  let placed = 0;
  for (let i = 0; placed < count; i++) {
    const y = 1 - (i + 0.5) / (count * 1.2) * 2;
    if (y < -0.7) break;
    const r = Math.sqrt(1 - y * y), a = i * 2.39996;
    const p = new Vector3(Math.cos(a) * r * 0.055, (y + 0.7) * 0.05, Math.sin(a) * r * 0.055);
    const size = 0.016 + random() * 0.004;
    scale.set(size, size * 1.08, size);
    matrix.compose(p, q.identity(), scale);
    mesh.setMatrixAt(placed, matrix);
    mesh.setColorAt(placed, color.setHSL(0.975 + random() * 0.02, 0.78, 0.26 + random() * 0.08));
    placed++;
  }
  mesh.count = placed;
  mesh.castShadow = true;
  return mesh;
}

/** A cocoa-dusted chocolate truffle, slightly squashed where it sits. */
function truffle(material: MeshPhysicalMaterial): Object3D {
  const ball = new Mesh(new SphereGeometry(0.048, 28, 18), material);
  ball.scale.y = 0.9;
  ball.castShadow = true;
  return ball;
}

/** Centre line of a digit, in a 1-unit-high box with x centred. */
function digitPath(digit: '2' | '5'): Vector3[] {
  const points: Vector3[] = [];
  const arc = (cx: number, cy: number, r: number, from: number, to: number, steps: number) => {
    for (let i = 0; i <= steps; i++) {
      const a = from + (to - from) * (i / steps);
      points.push(new Vector3(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 0));
    }
  };
  const line = (x1: number, y1: number, x2: number, y2: number, steps: number) => {
    for (let i = 1; i <= steps; i++) points.push(new Vector3(x1 + (x2 - x1) * (i / steps), y1 + (y2 - y1) * (i / steps), 0));
  };
  const deg = Math.PI / 180;
  if (digit === '2') {
    arc(0, 0.71, 0.25, 155 * deg, -35 * deg, 26);
    const start = points[points.length - 1];
    const control = new Vector3(start.x - 0.574 * 0.24, start.y - 0.819 * 0.24, 0);
    for (let i = 1; i <= 12; i++) {
      const t = i / 12, mt = 1 - t;
      points.push(new Vector3(mt * mt * start.x + 2 * mt * t * control.x + t * t * -0.25, mt * mt * start.y + 2 * mt * t * control.y + t * t * 0.0, 0));
    }
    line(-0.25, 0, 0.27, 0, 8);
  } else {
    points.push(new Vector3(0.26, 1, 0));
    line(0.26, 1, -0.17, 1, 7);
    line(-0.17, 1, -0.21, 0.6, 6);
    line(-0.21, 0.6, -0.05, 0.611, 3);
    arc(0, 0.33, 0.285, 100 * deg, -150 * deg, 36);
  }
  return points;
}

function candle(digit: '2' | '5', material: MeshPhysicalMaterial, wickMaterial: MeshStandardMaterial): { group: Group; wickTip: Vector3 } {
  const size = 0.46, tube = 0.085;
  const path = digitPath(digit);
  const curve = new CatmullRomCurve3(path, false, 'centripetal');
  const geometry = new TubeGeometry(curve, 220, tube, 18, false);
  const body = new Mesh(geometry, material);
  body.castShadow = true;
  // End caps so the tube looks solid.
  for (const end of [path[0], path[path.length - 1]]) {
    const cap = new Mesh(new SphereGeometry(tube, 18, 12), material);
    cap.position.copy(end);
    body.add(cap);
  }
  const group = new Group();
  group.add(body);
  group.scale.set(size, size, size * 0.55);
  const top = path.reduce((best, p) => (p.y > best.y + 0.001 || (Math.abs(p.y - best.y) < 0.001 && Math.abs(p.x - 0.03) < Math.abs(best.x - 0.03)) ? p : best), path[0]);
  const wick = new Mesh(new CylinderGeometry(0.006, 0.007, 0.06, 8), wickMaterial);
  // Wick in world size, so undo the group's scale.
  wick.scale.set(1 / size, 1 / size, 1 / (size * 0.55));
  wick.position.set(top.x, top.y + tube + 0.03 / size, 0);
  wick.rotation.z = digit === '2' ? 0.08 : -0.06;
  group.add(wick);
  const wickTip = new Vector3(top.x * size, (top.y + tube) * size + 0.06, 0);
  return { group, wickTip };
}

function stand(m: Materials): Group {
  const group = new Group();
  const profile = [
    [0, 0], [0.6, 0], [0.64, 0.012], [0.63, 0.04], [0.5, 0.07], [0.3, 0.12], [0.16, 0.2], [0.11, 0.3],
    [0.1, 0.4], [0.13, 0.47], [0.24, 0.52], [0.6, 0.555], [1.2, 0.575], [1.34, 0.585], [1.37, 0.6],
    [1.36, 0.615], [1.3, 0.62], [0.6, 0.62], [0, 0.62],
  ].map(([x, y]) => new Vector2(x, y));
  const body = new Mesh(new LatheGeometry(profile, 128), m.porcelain);
  body.castShadow = true;
  body.receiveShadow = true;
  const rim = new Mesh(new TorusGeometry(1.365, 0.012, 10, 160), m.gold);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 0.603;
  const foot = new Mesh(new TorusGeometry(0.635, 0.009, 8, 100), m.gold);
  foot.rotation.x = Math.PI / 2;
  foot.position.y = 0.022;
  group.add(body, rim, foot);
  return group;
}

export function buildCake(): CakeModel {
  const m = materials();
  const random = seededRandom(2025);
  const root = new Group();
  root.add(stand(m));

  const cake = new Group();
  cake.position.y = STAND_HEIGHT;
  root.add(cake);
  const slice = new Group();
  const rest = new Group();
  cake.add(rest, slice);
  const partFor = (angle: number) => (inSlice(angle) ? slice : rest);

  // Body and glaze, split into the slice and the rest along the two cut lines.
  const { map, bump } = cutFaceTextures();
  const inside = new MeshStandardMaterial({ map, bumpMap: bump, bumpScale: 2.2, roughness: 0.88, side: DoubleSide });
  const body = splitLathe(frostingProfile(), spreadFrosting);
  const glaze = splitLathe(glazeProfile(), hemGlaze);
  for (const [part, key, from, to] of [[slice, 'slice', 0, SLICE_ANGLE], [rest, 'rest', SLICE_ANGLE, Math.PI * 2]] as const) {
    const frosting = new Mesh(body[key], m.frosting);
    frosting.castShadow = true;
    frosting.receiveShadow = true;
    const topping = new Mesh(glaze[key], m.ganache);
    topping.receiveShadow = true;
    part.add(frosting, topping, cutFace(from, inside), cutFace(to, inside));
  }

  // Ganache drips down the side, kept away from the cut lines.
  for (let i = 0; i < 30; i++) {
    const angle = (i / 30) * Math.PI * 2 + (random() - 0.5) * 0.12;
    if (nearCut(angle, 0.08)) continue;
    const length = 0.06 + Math.pow(random(), 1.6) * 0.36;
    const radius = 0.026 + random() * 0.01;
    const drip = new Mesh(new CapsuleGeometry(radius, length, 6, 14), m.ganache);
    drip.position.copy(onCircle(R + 0.012, angle, H - EDGE - 0.005 - length / 2));
    drip.rotation.y = angle;
    drip.scale.z = 0.42;
    drip.castShadow = true;
    partFor(angle).add(drip);
  }

  // Ring of chocolate swirls, each topped with a raspberry or a truffle, and gold pearls between them.
  const rosette = rosetteGeometry();
  for (let i = 0; i < 12; i++) {
    const angle = ((i + 0.5) / 12) * Math.PI * 2;
    const swirl = new Mesh(rosette, m.piping);
    swirl.position.copy(onCircle(0.79, angle, H + 0.008));
    swirl.rotation.y = random() * Math.PI;
    swirl.scale.setScalar(0.95 + random() * 0.12);
    swirl.castShadow = true;
    swirl.receiveShadow = true;
    const berry = i % 2 === 0 ? raspberry(m.raspberry, random) : truffle(m.truffle);
    berry.position.copy(onCircle(0.79, angle, H + 0.008 + (i % 2 === 0 ? 0.11 : 0.15)));
    berry.rotation.set((random() - 0.5) * 0.5, random() * Math.PI, (random() - 0.5) * 0.5);
    partFor(angle).add(swirl, berry);
  }
  const pearl = new SphereGeometry(0.016, 16, 12);
  for (let i = 0; i < 28; i++) {
    const angle = (i / 28) * Math.PI * 2 + 0.05;
    if (nearCut(angle, 0.05)) continue;
    const bead = new Mesh(pearl, m.gold);
    bead.position.copy(onCircle(0.58 + (i % 2) * 0.05, angle, H + 0.024));
    partFor(angle).add(bead);
  }

  // Number candles in the middle.
  const candleMaterial = m.gold.clone();
  const candles = new Group();
  const wickTips: Vector3[] = [];
  (['2', '5'] as const).forEach((digit, index) => {
    const built = candle(digit, candleMaterial, m.wick);
    const x = index === 0 ? -0.2 : 0.2;
    built.group.position.set(x, H + 0.05, 0.02);
    candles.add(built.group);
    wickTips.push(built.wickTip.clone().add(built.group.position));
  });
  cake.add(candles);

  return { root, cake, slice, rest, candles, candleMaterial, wickTips, wickMaterial: m.wick };
}
