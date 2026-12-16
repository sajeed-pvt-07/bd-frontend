import {
  CylinderGeometry,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  Material,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  Shape,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { easeInOutCubic, easeOutBack, easeOutCubic } from '../../cake-celebration/scene/math';
import { buildCard, cardBackTexture, DrawGift, GiftArt, shade, Sparkles } from './gift-art';
import { chime, clunk, pop, tick, wakeAudio, whoosh } from './sounds';
import { DrawEvents, DrawScene, Stage3D } from './stage';

const GLOBE = { center: new Vector3(0, 0.88, 0), radius: 0.95 };
const CHUTE = new Vector3(0, -1.18, 0.72);
const PRESENT = new Vector3(0.28, 0.5, 1.5);
const TURN = Math.PI * 2;

interface Capsule {
  group: Group;
  top: Mesh<SphereGeometry, MeshPhysicalMaterial>;
  bottom: Mesh<SphereGeometry, MeshPhysicalMaterial>;
  band: Mesh;
  badge: Sprite;
  p: Vector3;
  v: Vector3;
  roll: number;
  active: boolean;
}

type Phase = 'idle' | 'turning' | 'dropping' | 'open' | 'revealed';

/**
 * A capsule toy machine: a glass globe full of see-through capsules, each with a gift's photo
 * inside, so she can see everything in the draw. Turn the knob: the capsules tumble, hers drops
 * out of the chute, comes up to her and pops open.
 */
export class GachaScene extends Stage3D implements DrawScene {
  private readonly art: GiftArt;
  private readonly capsules: Capsule[] = [];
  private readonly sparkles: Sparkles;
  private readonly knob = new Group();
  private readonly capR: number;
  private readonly cardBack;
  private prize: Group | null = null;
  private phase: Phase = 'idle';
  private tumbling = false;
  private tumbleSince = 0;
  private knobTicks = 0;
  private openTap: (() => void) | null = null;

  constructor(
    canvas: HTMLCanvasElement,
    gifts: DrawGift[],
    private readonly events: DrawEvents,
    reduced: boolean,
  ) {
    super(canvas, reduced, 30);
    this.art = this.keep(new GiftArt(gifts, this.renderer.capabilities.getMaxAnisotropy()));
    this.cardBack = this.keep(cardBackTexture());
    this.sparkles = this.keep(new Sparkles(this.scene));
    this.capR = gifts.length > 10 ? 0.19 : gifts.length > 7 ? 0.22 : 0.26;
    this.buildMachine();
    gifts.forEach((_, i) => this.capsules.push(this.buildCapsule(i)));
    // Let them fall into a natural pile before she sees them.
    for (let i = 0; i < 240; i++) this.physics(1 / 60);
    this.placeCapsules(0);
    this.frameBox = { width: 2.1, height: 3.85, center: new Vector3(0, 0.3, 0) };
    this.view = { yaw: 0.2, pitch: 0.1, sway: 0.05, margin: 1.04 };
    this.startLoop();
  }

  begin(): void {
    if (this.phase === 'turning' || this.phase === 'dropping' || this.phase === 'open') return;
    wakeAudio();
    if (this.phase === 'revealed') this.reset();
    this.phase = 'turning';
    this.events.phase('busy');
    this.tumbling = true;
    this.tumbleSince = this.time;
    this.knobTicks = 0;
    const from = this.knob.rotation.z;
    void this.tweens.add(this.d(1.4), (t) => {
      this.knob.rotation.z = from - t * TURN;
      const ticks = Math.floor(t * 8);
      if (ticks > this.knobTicks) {
        this.knobTicks = ticks;
        tick(0.8, 900);
      }
    });
    this.events.go();
  }

  async reveal(index: number): Promise<void> {
    while (this.time - this.tumbleSince < this.d(1.9) && this.phase === 'turning') await this.wait(0.05);
    if (this.phase !== 'turning') return;
    this.phase = 'dropping';
    this.tumbling = false;
    const capsule = this.capsules[index];
    capsule.active = false;
    const g = capsule.group;
    // Down through the hole at the bottom of the globe…
    whoosh(0.6);
    await this.move(g, { x: 0, y: GLOBE.center.y - GLOBE.radius + this.capR * 0.6, z: 0 }, this.d(0.5), easeInOutCubic);
    g.visible = false;
    clunk(0.7);
    await this.wait(this.d(0.45));
    // …and out of the chute.
    g.position.set(CHUTE.x, CHUTE.y, CHUTE.z - 0.2);
    g.rotation.set(Math.PI / 2, 0, 0);
    g.visible = true;
    await this.move(g, { z: CHUTE.z + 0.2, y: CHUTE.y - 0.04 }, this.d(0.3), easeOutCubic);
    clunk(0.5);
    await this.move(g, { y: CHUTE.y + 0.08 }, 0.12, easeOutCubic);
    await this.move(g, { y: CHUTE.y - 0.04 }, 0.14, easeInOutCubic);
    // Up to her.
    whoosh(1);
    await this.move(g, { x: PRESENT.x, y: PRESENT.y, z: PRESENT.z, s: 1.9, rz: g.rotation.z + TURN }, this.d(0.8), easeOutCubic);
    this.phase = 'open';
    this.events.phase('open');
    await Promise.race([new Promise<void>((resolve) => (this.openTap = resolve)), this.wait(3.2)]);
    this.openTap = null;
    this.events.phase('busy');
    await this.open(capsule, index);
  }

  abort(): void {
    this.tumbling = false;
    if (this.phase === 'turning') {
      this.phase = 'idle';
      this.events.phase('ready');
    }
  }

  showWon(index: number): void {
    this.tweens.clear();
    const capsule = this.capsules[index];
    capsule.active = false;
    capsule.group.visible = false;
    this.showPrize(index, false);
    this.phase = 'revealed';
  }

  protected update(dt: number): void {
    this.physics(dt);
    this.placeCapsules(dt);
    this.sparkles.update(dt);
    if (this.prize && this.phase === 'revealed') {
      this.prize.position.y = PRESENT.y + Math.sin(this.time * 1.3) * 0.04;
      this.prize.rotation.y = Math.sin(this.time * 0.8) * 0.22;
    }
  }

  protected override onTap(_ndc: Vector2): void {
    this.openTap?.();
  }

  // ---------- Opening ----------

  private async open(capsule: Capsule, index: number): Promise<void> {
    pop();
    const fade = (material: Material, to: number) => {
      material.transparent = true;
      const from = (material as MeshPhysicalMaterial).opacity;
      return this.tweens.add(0.5, (t) => ((material as MeshPhysicalMaterial).opacity = from + (to - from) * t));
    };
    // Lid flies up (local −z is up), bottom drops away.
    void this.move(capsule.top, { z: -0.9, rx: 1.2 }, this.d(0.6), easeOutCubic);
    void this.move(capsule.bottom, { z: 0.7, rx: -0.8 }, this.d(0.6), easeOutCubic);
    void this.move(capsule.band, { s: 1.6 }, this.d(0.4), easeOutCubic);
    void fade(capsule.top.material, 0);
    void fade(capsule.bottom.material, 0);
    void fade(capsule.band.material as Material, 0);
    void fade(capsule.badge.material, 0);
    this.showPrize(index, true);
    this.sparkles.burst(PRESENT.clone().add(new Vector3(0, 0, 0.1)), 130, 2.6);
    chime();
    await this.move(this.prize!, { s: 1.75, ry: TURN }, this.d(0.9), easeOutBack);
    this.prize!.rotation.y = 0;
    capsule.group.visible = false;
    this.phase = 'revealed';
  }

  private showPrize(index: number, animate: boolean): void {
    if (this.prize) this.scene.remove(this.prize);
    const { group } = buildCard(this.art.texture('face', index), this.cardBack);
    group.position.copy(PRESENT);
    group.scale.setScalar(animate ? 0.2 : 1.75);
    this.scene.add(group);
    this.prize = group;
  }

  /** Practice again: the capsule goes back into the globe. */
  private reset(): void {
    this.tweens.clear();
    if (this.prize) this.scene.remove(this.prize);
    this.prize = null;
    for (const capsule of this.capsules) {
      if (capsule.active) continue;
      capsule.top.position.set(0, 0, 0);
      capsule.top.rotation.set(0, 0, 0);
      capsule.bottom.position.set(0, 0, 0);
      capsule.bottom.rotation.set(0, 0, 0);
      capsule.band.scale.setScalar(1);
      capsule.top.material.opacity = 0.22;
      capsule.bottom.material.opacity = 1;
      capsule.bottom.material.transparent = false;
      (capsule.band.material as MeshStandardMaterial).opacity = 1;
      capsule.badge.material.opacity = 1;
      capsule.group.scale.setScalar(1);
      capsule.group.visible = true;
      capsule.p.set(0, GLOBE.center.y + 0.4, 0);
      capsule.v.set(0, 0, 0);
      capsule.active = true;
    }
  }

  // ---------- Physics ----------

  private physics(dt: number): void {
    const steps = 3;
    const h = dt / steps;
    const c = GLOBE.center;
    const limit = GLOBE.radius - this.capR - 0.03;
    const active = this.capsules.filter((capsule) => capsule.active);
    for (let s = 0; s < steps; s++) {
      for (const b of active) {
        b.v.y -= 7 * h;
        if (this.tumbling) {
          // A swirl and a puff of air from below, like the mixer in a real machine.
          const rx = b.p.x - c.x;
          const rz = b.p.z - c.z;
          b.v.x += -rz * 9 * h;
          b.v.z += rx * 9 * h;
          if (b.p.y < c.y - 0.2) b.v.y += 24 * h;
          b.v.x += (Math.random() - 0.5) * 6 * h;
          b.v.z += (Math.random() - 0.5) * 6 * h;
        }
        b.v.multiplyScalar(1 - 0.5 * h);
        b.p.addScaledVector(b.v, h);
        const rel = b.p.clone().sub(c);
        const dist = rel.length();
        if (dist > limit) {
          const n = rel.divideScalar(dist);
          b.p.copy(c).addScaledVector(n, limit);
          const vn = b.v.dot(n);
          if (vn > 0) b.v.addScaledVector(n, -vn * 1.4);
          b.v.multiplyScalar(0.985);
        }
      }
      for (let i = 0; i < active.length; i++) {
        for (let j = i + 1; j < active.length; j++) {
          const a = active[i];
          const b = active[j];
          const d = b.p.clone().sub(a.p);
          const dist = d.length();
          const min = this.capR * 2;
          if (dist >= min || dist < 1e-5) continue;
          const n = d.divideScalar(dist);
          const overlap = (min - dist) / 2;
          a.p.addScaledVector(n, -overlap);
          b.p.addScaledVector(n, overlap);
          const rel = b.v.clone().sub(a.v).dot(n);
          if (rel < 0) {
            const impulse = (-(1 + 0.35) * rel) / 2;
            a.v.addScaledVector(n, -impulse);
            b.v.addScaledVector(n, impulse);
          }
        }
      }
    }
  }

  private placeCapsules(dt: number): void {
    for (const capsule of this.capsules) {
      if (!capsule.active) continue;
      capsule.group.position.copy(capsule.p);
      // Roll around the axis facing her, so the clear half (and the photo) stays in view.
      capsule.roll += -capsule.v.x * dt * 3;
      capsule.group.rotation.set(Math.PI / 2 + Math.sin(capsule.roll * 0.7) * 0.25, 0, capsule.roll);
    }
  }

  // ---------- Building ----------

  private buildCapsule(index: number): Capsule {
    const r = this.capR;
    const color = this.art.color(index);
    const group = new Group();
    // Tilt first (clear half towards her), then roll around the axis facing her.
    group.rotation.order = 'ZXY';
    const top = new Mesh(
      new SphereGeometry(r, 32, 16, 0, TURN, 0, Math.PI / 2),
      new MeshPhysicalMaterial({ color: shade(color, 0.6), transparent: true, opacity: 0.22, roughness: 0.05, clearcoat: 1, depthWrite: false }),
    );
    top.renderOrder = 3;
    const bottom = new Mesh(
      new SphereGeometry(r, 32, 16, 0, TURN, Math.PI / 2, Math.PI / 2),
      new MeshPhysicalMaterial({ color, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.1, side: DoubleSide }),
    );
    const band = new Mesh(new TorusGeometry(r, r * 0.07, 8, 40), new MeshStandardMaterial({ color: '#fff7ea', roughness: 0.4, transparent: true }));
    band.rotation.x = Math.PI / 2;
    const badge = new Sprite(new SpriteMaterial({ map: this.art.texture('badge', index), transparent: true, depthWrite: false }));
    badge.scale.setScalar(r * 1.55);
    badge.renderOrder = 2;
    group.add(bottom, badge, top, band);
    this.scene.add(group);
    const angle = (index / Math.max(1, this.art.count)) * TURN;
    const p = new Vector3(Math.cos(angle) * 0.4, GLOBE.center.y + 0.2 + (index % 3) * 0.2, Math.sin(angle) * 0.4);
    return { group, top, bottom, band, badge, p, v: new Vector3(), roll: Math.random() * TURN, active: true };
  }

  private buildMachine(): void {
    const red = new MeshPhysicalMaterial({ color: '#ff4f86', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 });
    const gold = new MeshPhysicalMaterial({ color: '#e7b453', metalness: 1, roughness: 0.22 });
    const dark = new MeshStandardMaterial({ color: '#160a1e', roughness: 0.6 });

    const body = new Mesh(new RoundedBoxGeometry(1.7, 1.5, 1.4, 5, 0.14), red);
    body.position.y = -0.75;
    this.scene.add(body);
    const trim = new Mesh(new RoundedBoxGeometry(1.78, 0.09, 1.48, 3, 0.04), gold);
    trim.position.y = -0.01;
    this.scene.add(trim);
    const collar = new Mesh(new CylinderGeometry(0.5, 0.58, 0.18, 48), gold);
    collar.position.y = 0.07;
    this.scene.add(collar);

    // The glass globe and its gold cap.
    const glass = new Mesh(
      new SphereGeometry(GLOBE.radius, 64, 48),
      new MeshPhysicalMaterial({ color: '#f6eeff', transparent: true, opacity: 0.1, roughness: 0, metalness: 0, clearcoat: 1, clearcoatRoughness: 0, depthWrite: false, envMapIntensity: 2.2 }),
    );
    glass.position.copy(GLOBE.center);
    glass.renderOrder = 5;
    this.scene.add(glass);
    const cap = new Mesh(new SphereGeometry(0.36, 40, 20, 0, TURN, 0, Math.PI / 2), gold);
    cap.position.set(0, GLOBE.center.y + GLOBE.radius - 0.12, 0);
    this.scene.add(cap);
    const ball = new Mesh(new SphereGeometry(0.09, 24, 16), red);
    ball.position.set(0, cap.position.y + 0.4, 0);
    this.scene.add(ball);

    // The knob she "turns".
    const disc = new Mesh(new CylinderGeometry(0.3, 0.3, 0.08, 48), new MeshPhysicalMaterial({ color: '#f3f0f6', metalness: 0.6, roughness: 0.25, clearcoat: 1 }));
    disc.rotation.x = Math.PI / 2;
    const handle = new Mesh(new RoundedBoxGeometry(0.54, 0.12, 0.1, 3, 0.04), gold);
    handle.position.z = 0.08;
    const hub = new Mesh(new CylinderGeometry(0.07, 0.07, 0.06, 24), red);
    hub.rotation.x = Math.PI / 2;
    hub.position.z = 0.14;
    this.knob.add(disc, handle, hub);
    this.knob.position.set(0, -0.56, 0.72);
    this.scene.add(this.knob);

    // Coin slot, chute and tray.
    const slot = new Mesh(new RoundedBoxGeometry(0.26, 0.14, 0.04, 2, 0.02), gold);
    slot.position.set(0, -0.12, 0.7);
    const slit = new Mesh(new RoundedBoxGeometry(0.03, 0.09, 0.02, 1, 0.01), dark);
    slit.position.set(0, -0.12, 0.725);
    const chute = new Mesh(new RoundedBoxGeometry(0.6, 0.34, 0.05, 3, 0.05), dark);
    chute.position.set(CHUTE.x, CHUTE.y, 0.7);
    const tray = new Mesh(new RoundedBoxGeometry(0.66, 0.06, 0.2, 2, 0.025), gold);
    tray.position.set(CHUTE.x, CHUTE.y - 0.2, 0.78);
    this.scene.add(slot, slit, chute, tray);

    // Gold stars and feet.
    const star = starShape(0.075);
    const starGeometry = new ExtrudeGeometry(star, { depth: 0.02, bevelEnabled: false });
    for (const [x, y] of [[-0.6, -0.28], [0.6, -0.3], [-0.58, -1.0], [0.58, -1.02], [-0.42, -0.62], [0.42, -0.62]]) {
      const mesh = new Mesh(starGeometry, gold);
      mesh.position.set(x, y, 0.7);
      mesh.scale.setScalar(x * y > 0 ? 0.7 : 1);
      this.scene.add(mesh);
    }
    const foot = new SphereGeometry(0.08, 20, 12);
    for (const x of [-0.7, 0.7]) {
      for (const z of [-0.55, 0.55]) {
        const mesh = new Mesh(foot, gold);
        mesh.position.set(x, -1.52, z);
        this.scene.add(mesh);
      }
    }
  }
}

function starShape(r: number): Shape {
  const shape = new Shape();
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 ? r * 0.45 : r;
    const a = (i / 10) * TURN + Math.PI / 2;
    const x = Math.cos(a) * radius;
    const y = Math.sin(a) * radius;
    if (i) shape.lineTo(x, y);
    else shape.moveTo(x, y);
  }
  shape.closePath();
  return shape;
}
