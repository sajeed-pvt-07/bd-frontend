import {
  CatmullRomCurve3,
  Color,
  DoubleSide,
  Group,
  LatheGeometry,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Raycaster,
  SphereGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three';
import { easeOutCubic, Tweens } from './math';
import { softSpotTexture } from './textures';

interface Balloon {
  body: Group;
  hit: Mesh;
  /** A soft shadow on the table right under it. */
  shadow: Mesh;
  home: Vector3;
  phase: number;
  popped: boolean;
  material: MeshPhysicalMaterial;
  /** Height while floating in, then how far it has fallen after popping. */
  rise: number;
  /** How far right of home it still is while the wind carries it in. */
  slide: number;
  drop: number;
}

interface Shard {
  mesh: Mesh<PlaneGeometry, MeshPhysicalMaterial>;
  velocity: Vector3;
  spin: Vector3;
  age: number;
}

const LOOKS = [
  { color: '#b0102a', options: { roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.12, sheen: 0.3, sheenColor: new Color('#ff9aa8') } },
  { color: '#d6a556', options: { metalness: 0.9, roughness: 0.2, clearcoat: 0.6, clearcoatRoughness: 0.1 } },
  { color: '#f2ebe3', options: { roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.12, iridescence: 0.5, iridescenceIOR: 1.4 } },
];

const HOMES = [new Vector3(-0.85, 1.55, 0.45), new Vector3(0.05, 1.95, 0.05), new Vector3(0.92, 1.45, 0.35)];
const SCALE = 1.2;

/**
 * A string that comes down to the table and lies on it, curling toward the camera, for a balloon
 * floating at the given height (in the balloon's own scaled space, where the table is at -height).
 */
function restingString(height: number, index: number): CatmullRomCurve3 {
  const table = -height / SCALE + 0.004;
  const side = index % 2 ? -1 : 1;
  return new CatmullRomCurve3([
    new Vector3(0, -0.49, 0),
    new Vector3(0.04 * side, (-0.49 + table) * 0.45, 0.02),
    new Vector3(-0.03 * side, table + 0.22, 0.04),
    new Vector3(0, table, 0.14),
    new Vector3(0.1 * side, table, 0.34),
    new Vector3(0.24 * side, table, 0.44),
  ]);
}

/** Latex balloon outline: rounder at the top, pinched to a knot at the bottom. */
function balloonGeometry(): LatheGeometry {
  const points: Vector2[] = [];
  for (let i = 0; i <= 40; i++) {
    const a = -Math.PI / 2 + (i / 40) * Math.PI;
    const r = 0.36 * Math.cos(a) * (1 + 0.13 * Math.sin(a));
    points.push(new Vector2(Math.max(0.0005, r), 0.45 * Math.sin(a)));
  }
  return new LatheGeometry(points, 64);
}

export class Balloons {
  readonly group = new Group();
  private readonly balloons: Balloon[] = [];
  private readonly shards: Shard[] = [];
  private readonly raycaster = new Raycaster();
  private shadowMaterial?: MeshBasicMaterial;

  /** They're carried in by the wind from the right, their strings trailing on the table. */
  constructor(private readonly tweens: Tweens) {
    const shape = balloonGeometry();
    const knot = new SphereGeometry(0.032, 14, 10);
    const hitShape = new SphereGeometry(0.62, 12, 8);
    const stringMaterial = new MeshStandardMaterial({ color: '#e9e2da', roughness: 0.7 });
    const hitMaterial = new MeshBasicMaterial({ visible: false });
    LOOKS.forEach((look, index) => {
      const material = new MeshPhysicalMaterial({ color: look.color, ...look.options });
      const body = new Group();
      const balloon = new Mesh(shape, material);
      const tie = new Mesh(knot, material);
      tie.position.y = -0.47;
      tie.scale.y = 0.75;
      // Carried in by the wind over the table, the strings trail along it and lie on it.
      const string = new Mesh(new TubeGeometry(restingString(HOMES[index].y, index), 90, 0.0035, 5), stringMaterial);
      const hit = new Mesh(hitShape, hitMaterial);
      hit.userData['index'] = index;
      body.add(balloon, tie, string, hit);
      body.position.copy(HOMES[index]);
      body.scale.setScalar(SCALE);
      this.group.add(body);
      const shadow = this.buildShadow();
      const start = this.startOffset(index);
      this.balloons.push({ body, hit, shadow, home: HOMES[index].clone(), phase: index * 1.9, popped: false, material, rise: HOMES[index].y + start.y, slide: start.x, drop: 0 });
    });
  }

  /** A soft round shadow lying on the table, under a balloon lit from straight above. */
  private buildShadow(): Mesh {
    this.shadowMaterial ??= new MeshBasicMaterial({
      map: softSpotTexture('rgba(0, 0, 0, 0.75)', 'rgba(0, 0, 0, 0)'),
      transparent: true,
      depthWrite: false,
      opacity: 0.32,
    });
    const shadow = new Mesh(new PlaneGeometry(1.15, 1.15), this.shadowMaterial);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = 0.004;
    this.group.add(shadow);
    return shadow;
  }

  get remaining(): number {
    return this.balloons.filter((b) => !b.popped).length;
  }

  private startOffset(index: number): { x: number; y: number } {
    return { x: 7 + index * 0.8, y: 0 };
  }

  /** Brings the balloons into view. */
  async enter(duration: number): Promise<void> {
    await Promise.all(
      this.balloons.map(async (balloon, index) => {
        await this.tweens.wait(index * 0.18 * duration);
        const start = this.startOffset(index);
        await this.tweens.add(duration, (t) => {
          balloon.rise = balloon.home.y + start.y * (1 - t);
          balloon.slide = start.x * (1 - t);
        }, easeOutCubic);
      }),
    );
  }

  /** Index of the balloon under the pointer, if any. */
  hitTest(pointer: Vector2, camera: Parameters<Raycaster['setFromCamera']>[1]): number | null {
    this.raycaster.setFromCamera(pointer, camera);
    const targets = this.balloons.filter((b) => !b.popped).map((b) => b.hit);
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    return hit ? (hit.object.userData['index'] as number) : null;
  }

  nextUnpopped(): number | null {
    const index = this.balloons.findIndex((b) => !b.popped);
    return index < 0 ? null : index;
  }

  pop(index: number): boolean {
    const balloon = this.balloons[index];
    if (!balloon || balloon.popped) return false;
    balloon.popped = true;
    const center = balloon.body.position.clone();
    void this.tweens.add(0.07, (t) => balloon.body.children[0].scale.setScalar(1 + t * 0.12)).then(() => {
      balloon.body.children.slice(0, 2).forEach((part) => (part.visible = false));
      balloon.shadow.visible = false;
      this.burst(center, balloon.material);
      // The string drops away.
      const string = balloon.body.children[2];
      void this.tweens.add(0.9, (t) => {
        balloon.drop = -t * t * 3;
        string.rotation.z = t * 0.4;
      }, (t) => t).then(() => (balloon.body.visible = false));
    });
    return true;
  }

  private burst(center: Vector3, material: MeshPhysicalMaterial): void {
    const shardMaterial = material.clone();
    shardMaterial.side = DoubleSide;
    shardMaterial.transparent = true;
    const shape = new PlaneGeometry(0.09, 0.06, 2, 1);
    for (let i = 0; i < 18; i++) {
      const mesh = new Mesh(shape, shardMaterial);
      mesh.position.copy(center).add(new Vector3((Math.random() - 0.5) * 0.4, (Math.random() - 0.3) * 0.5, (Math.random() - 0.5) * 0.3));
      mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      const direction = mesh.position.clone().sub(center).normalize();
      this.group.add(mesh);
      this.shards.push({
        mesh,
        velocity: direction.multiplyScalar(1.6 + Math.random() * 1.8).add(new Vector3(0, 0.8, 0)),
        spin: new Vector3(Math.random() * 12, Math.random() * 12, Math.random() * 12),
        age: 0,
      });
    }
  }

  update(time: number, dt: number): void {
    for (const balloon of this.balloons) {
      if (!balloon.body.visible) continue;
      // A string lying on the table holds a balloon at one height, so it doesn't bob.
      balloon.body.position.y = balloon.rise + balloon.drop;
      balloon.body.position.x = balloon.home.x + balloon.slide + Math.sin(time * 0.7 + balloon.phase) * 0.03;
      balloon.shadow.position.set(balloon.body.position.x, 0.004, balloon.body.position.z);
      balloon.body.rotation.z = Math.sin(time * 0.8 + balloon.phase) * 0.025;
      balloon.body.rotation.y = Math.sin(time * 0.35 + balloon.phase) * 0.5;
    }
    for (const shard of this.shards) {
      if (!shard.mesh.visible) continue;
      shard.age += dt;
      shard.velocity.y -= 5.5 * dt;
      shard.velocity.multiplyScalar(1 - 1.4 * dt);
      shard.mesh.position.addScaledVector(shard.velocity, dt);
      shard.mesh.rotation.x += shard.spin.x * dt;
      shard.mesh.rotation.y += shard.spin.y * dt;
      shard.mesh.material.opacity = Math.max(0, 1 - shard.age / 1.1);
      if (shard.age > 1.1) shard.mesh.visible = false;
    }
  }
}
