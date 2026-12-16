import {
  BoxGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Material,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  SphereGeometry,
  TorusGeometry,
  Vector2,
  Vector3,
} from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { clamp, damp, easeInOutCubic, easeOutBack, easeOutCubic } from '../../cake-celebration/scene/math';
import { buildCard, cardBackTexture, DrawGift, GiftArt, shade, Sparkles } from './gift-art';
import { chime, clunk, pop, tick, wakeAudio, whoosh } from './sounds';
import { DrawEvents, DrawScene, Stage3D } from './stage';

const FLOOR = -0.2;
const RAIL_Y = 1.4;
const HOME = { x: 0.7, z: 0.4, y: 1.12 };
const CHUTE = { x: 0.7, z: 0.42 };
const DOOR = new Vector3(0.62, -0.8, 0.82);
const PRESENT = new Vector3(0.25, 0.45, 1.5);
const BOX = 0.36;
const TURN = Math.PI * 2;
const OPEN = 0.6;
const CLOSED = 0.1;

interface Prize {
  group: Group;
  lid: Group;
  materials: Material[];
  home: Vector3;
  yaw: number;
}

type Phase = 'idle' | 'hunting' | 'grabbing' | 'open' | 'revealed';

/**
 * An arcade claw machine full of gift boxes, each with a gift's photo on the front, so she sees
 * everything in the draw. Grab: the claw roams, dives on her gift, carries it to the chute, and
 * the box comes out to her and pops open.
 */
export class ClawScene extends Stage3D implements DrawScene {
  private readonly art: GiftArt;
  private readonly prizes: Prize[] = [];
  private readonly sparkles: Sparkles;
  private readonly cardBack;
  private readonly bridge: Mesh;
  private readonly carriage: Mesh;
  private readonly cable: Mesh;
  private readonly claw = new Group();
  private readonly prongs: Group[] = [];
  private readonly joystick = new Group();
  private readonly bulbs: MeshStandardMaterial[] = [];
  private readonly at = { x: HOME.x, z: HOME.z, y: HOME.y, open: CLOSED };
  private target = { x: HOME.x, z: HOME.z };
  private velocity = { x: 0, z: 0 };
  private phase: Phase = 'idle';
  private huntSince = 0;
  private nextHunt = 0;
  private held: { prize: Prize; offset: Vector3 } | null = null;
  private prize: Group | null = null;
  private chase = 0;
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
    const gold = new MeshPhysicalMaterial({ color: '#e7b453', metalness: 1, roughness: 0.22 });
    this.buildCabinet(gold);
    this.bridge = new Mesh(new RoundedBoxGeometry(0.1, 0.07, 1.36, 2, 0.02), gold);
    this.carriage = new Mesh(new RoundedBoxGeometry(0.18, 0.1, 0.18, 2, 0.03), new MeshPhysicalMaterial({ color: '#ff4f86', roughness: 0.3, clearcoat: 1 }));
    this.cable = new Mesh(new CylinderGeometry(0.009, 0.009, 1, 8), new MeshStandardMaterial({ color: '#cfcad8', metalness: 0.8, roughness: 0.3 }));
    this.scene.add(this.bridge, this.carriage, this.cable);
    this.buildClaw(gold);
    const slots = this.layout(gifts.length);
    gifts.forEach((_, i) => this.prizes.push(this.buildPrize(i, slots[i])));
    this.frameBox = { width: 2.5, height: 3.55, center: new Vector3(0, 0.22, 0) };
    this.view = { yaw: 0.16, pitch: 0.14, sway: 0.04, margin: 1.04 };
    this.placeClaw();
    this.startLoop();
  }

  begin(): void {
    if (this.phase === 'hunting' || this.phase === 'grabbing' || this.phase === 'open') return;
    wakeAudio();
    if (this.phase === 'revealed') this.reset();
    this.phase = 'hunting';
    this.huntSince = this.time;
    this.nextHunt = 0;
    this.events.phase('busy');
    this.events.go();
  }

  async reveal(index: number): Promise<void> {
    while (this.time - this.huntSince < this.d(1.6) && this.phase === 'hunting') await this.wait(0.05);
    if (this.phase !== 'hunting') return;
    this.phase = 'grabbing';
    const prize = this.prizes[index];
    const at = prize.group.position;
    // Over the box, open up, down.
    await this.travel(at.x, at.z, this.d(1.0));
    await this.tweens.add(this.d(0.25), (t) => (this.at.open = CLOSED + (OPEN - CLOSED) * t));
    const startY = this.at.y;
    const grabY = at.y + BOX * 0.5 + 0.2;
    whoosh(0.5);
    await this.tweens.add(this.d(0.9), (t) => (this.at.y = startY + (grabY - startY) * t), easeInOutCubic);
    await this.wait(this.d(0.15));
    clunk(0.5);
    await this.tweens.add(this.d(0.3), (t) => (this.at.open = OPEN + (CLOSED + 0.12 - OPEN) * t));
    // Got it: up it goes, swinging a little (and slipping a bit, for suspense).
    const held = { prize, offset: prize.group.position.clone().sub(this.clawPosition()) };
    this.held = held;
    const heldY = held.offset.y;
    await this.tweens.add(this.d(0.25), (t) => (held.offset.y = heldY - 0.03 * t));
    tick(1, 700);
    await this.tweens.add(this.d(1.0), (t) => {
      this.at.y = grabY + (HOME.y - grabY) * t;
      prize.group.rotation.z = Math.sin(t * 16) * 0.12 * (1 - t);
    }, easeInOutCubic);
    await this.travel(CHUTE.x, CHUTE.z, this.d(1.1));
    await this.wait(this.d(0.2));
    // Let go: down the chute.
    await this.tweens.add(this.d(0.2), (t) => (this.at.open = CLOSED + 0.12 + (OPEN - CLOSED - 0.12) * t));
    this.held = null;
    const from = prize.group.position.clone();
    whoosh(0.7);
    await this.tweens.add(this.d(0.45), (t) => {
      prize.group.position.y = from.y - (from.y - (FLOOR - 0.6)) * t * t;
      prize.group.rotation.x = t * 0.8;
    }, (t) => t);
    prize.group.visible = false;
    clunk(1);
    void this.tweens.add(this.d(0.3), (t) => (this.at.open = OPEN + (CLOSED - OPEN) * t));
    await this.wait(this.d(0.4));
    // Out of the door at the front.
    prize.group.position.copy(DOOR).setZ(DOOR.z - 0.2);
    prize.group.rotation.set(0, 0, 0);
    prize.group.scale.setScalar(0.85);
    prize.group.visible = true;
    await this.move(prize.group, { z: DOOR.z + 0.22 }, this.d(0.35), easeOutCubic);
    clunk(0.5);
    void this.travel(HOME.x, HOME.z, 1.2);
    // Up to her.
    whoosh(1);
    await this.move(prize.group, { x: PRESENT.x, y: PRESENT.y - 0.2, z: PRESENT.z, s: 2.0, ry: TURN }, this.d(0.85), easeOutCubic);
    prize.group.rotation.y = 0;
    this.phase = 'open';
    this.events.phase('open');
    await Promise.race([new Promise<void>((resolve) => (this.openTap = resolve)), this.wait(3.2)]);
    this.openTap = null;
    this.events.phase('busy');
    await this.open(prize, index);
  }

  abort(): void {
    if (this.phase !== 'hunting') return;
    this.phase = 'idle';
    void this.travel(HOME.x, HOME.z, 1);
    this.events.phase('ready');
  }

  showWon(index: number): void {
    this.tweens.clear();
    this.prizes[index].group.visible = false;
    this.showPrize(index, false);
    this.phase = 'revealed';
  }

  protected update(dt: number): void {
    if (this.phase === 'hunting') {
      // Roaming over the pile while the server picks.
      if (this.time > this.nextHunt) {
        this.nextHunt = this.time + 0.55 + Math.random() * 0.3;
        this.target = { x: -0.8 + Math.random() * 1.2, z: -0.4 + Math.random() * 0.7 };
        tick(0.4, 600);
      }
      const px = this.at.x;
      const pz = this.at.z;
      this.at.x = damp(this.at.x, this.target.x, 4, dt);
      this.at.z = damp(this.at.z, this.target.z, 4, dt);
      this.velocity = { x: (this.at.x - px) / Math.max(dt, 1e-3), z: (this.at.z - pz) / Math.max(dt, 1e-3) };
    }
    this.placeClaw();
    if (this.held) this.held.prize.group.position.copy(this.clawPosition()).add(this.held.offset);
    // Joystick leans the way the claw moves.
    this.joystick.rotation.z = damp(this.joystick.rotation.z, clamp(-this.velocity.x * 0.35, -0.45, 0.45), 10, dt);
    this.joystick.rotation.x = damp(this.joystick.rotation.x, clamp(this.velocity.z * 0.35, -0.45, 0.45), 10, dt);
    // Marquee bulbs chase, faster while it's playing.
    const busy = this.phase === 'hunting' || this.phase === 'grabbing';
    this.chase = (this.chase + (busy ? 9 : 2) * dt) % 3;
    this.bulbs.forEach((material, group) => {
      const on = this.phase === 'revealed' ? Math.sin(this.time * 10) > 0 : Math.floor(this.chase) === group;
      material.emissiveIntensity = damp(material.emissiveIntensity, on ? 2.6 : 0.4, 16, dt);
    });
    this.sparkles.update(dt);
    if (this.prize && this.phase === 'revealed') {
      this.prize.position.y = PRESENT.y + Math.sin(this.time * 1.3) * 0.04;
      this.prize.rotation.y = Math.sin(this.time * 0.8) * 0.22;
    }
  }

  protected override onTap(_ndc: Vector2): void {
    this.openTap?.();
  }

  // ---------- Moves ----------

  private travel(x: number, z: number, duration: number): Promise<void> {
    const from = { x: this.at.x, z: this.at.z };
    let last = { ...from };
    return this.tweens.add(duration, (t) => {
      this.at.x = from.x + (x - from.x) * t;
      this.at.z = from.z + (z - from.z) * t;
      this.velocity = { x: (this.at.x - last.x) * 60, z: (this.at.z - last.z) * 60 };
      last = { x: this.at.x, z: this.at.z };
      if (t >= 1) this.velocity = { x: 0, z: 0 };
    }, easeInOutCubic);
  }

  private async open(prize: Prize, index: number): Promise<void> {
    pop();
    void this.move(prize.lid, { y: prize.lid.position.y + 0.5, rx: -1.1, rz: 0.4 }, this.d(0.6), easeOutCubic);
    prize.materials.forEach((material) => {
      material.transparent = true;
      void this.tweens.add(0.6, (t) => ((material as MeshStandardMaterial).opacity = 1 - t));
    });
    void this.move(prize.group, { y: prize.group.position.y - 0.3 }, 0.6, easeInOutCubic);
    this.showPrize(index, true);
    this.sparkles.burst(PRESENT.clone(), 130, 2.6);
    chime();
    await this.move(this.prize!, { s: 1.75, ry: TURN, y: PRESENT.y }, this.d(0.9), easeOutBack);
    this.prize!.rotation.y = 0;
    prize.group.visible = false;
    this.phase = 'revealed';
  }

  private showPrize(index: number, animate: boolean): void {
    if (this.prize) this.scene.remove(this.prize);
    const { group } = buildCard(this.art.texture('face', index), this.cardBack);
    group.position.copy(PRESENT);
    if (animate) group.position.y -= 0.3;
    group.scale.setScalar(animate ? 0.2 : 1.75);
    this.scene.add(group);
    this.prize = group;
  }

  /** Practice again: the box goes back on the pile. */
  private reset(): void {
    this.tweens.clear();
    if (this.prize) this.scene.remove(this.prize);
    this.prize = null;
    this.held = null;
    for (const prize of this.prizes) {
      prize.group.position.copy(prize.home);
      prize.group.rotation.set(0, prize.yaw, 0);
      prize.group.scale.setScalar(1);
      prize.group.visible = true;
      prize.lid.position.set(0, BOX * 0.43 + 0.035, 0);
      prize.lid.rotation.set(0, 0, 0);
      prize.materials.forEach((material) => ((material as MeshStandardMaterial).opacity = 1));
    }
    Object.assign(this.at, { x: HOME.x, z: HOME.z, y: HOME.y, open: CLOSED });
  }

  private clawPosition(): Vector3 {
    return new Vector3(this.at.x, this.at.y, this.at.z);
  }

  private placeClaw(): void {
    this.bridge.position.set(this.at.x, RAIL_Y, 0);
    this.carriage.position.set(this.at.x, RAIL_Y - 0.06, this.at.z);
    const top = RAIL_Y - 0.1;
    const length = Math.max(0.01, top - this.at.y);
    this.cable.scale.y = length;
    this.cable.position.set(this.at.x, this.at.y + length / 2, this.at.z);
    this.claw.position.set(this.at.x, this.at.y, this.at.z);
    this.prongs.forEach((prong) => (prong.children[0].rotation.z = this.at.open));
  }

  // ---------- Building ----------

  private layout(n: number): Vector3[] {
    const xs = [-0.8, -0.38, 0.04, 0.42];
    const rows = [
      { z: -0.36, xs },
      { z: 0.18, xs: xs.slice(0, 3) },
    ];
    const slots: Vector3[] = [];
    let layer = 0;
    while (slots.length < n) {
      for (const row of rows) {
        for (const x of row.xs) {
          if (slots.length >= n) break;
          const jitter = () => (Math.random() - 0.5) * 0.05;
          slots.push(new Vector3(x + jitter() + layer * 0.15, FLOOR + BOX * 0.43 + layer * (BOX + 0.02), row.z + jitter()));
        }
      }
      layer++;
    }
    return slots;
  }

  private buildPrize(index: number, at: Vector3): Prize {
    const color = this.art.color(index);
    const group = new Group();
    const side = new MeshPhysicalMaterial({ color, roughness: 0.35, clearcoat: 0.8, transparent: false });
    const label = new MeshPhysicalMaterial({ map: this.art.texture('label', index), roughness: 0.4, clearcoat: 0.6 });
    const ribbonMaterial = new MeshPhysicalMaterial({ color: '#f6d58a', metalness: 0.7, roughness: 0.3 });
    const lidMaterial = new MeshPhysicalMaterial({ color: shade(color, -0.18), roughness: 0.35, clearcoat: 0.8 });
    const h = BOX * 0.86;
    const body = new Mesh(new BoxGeometry(BOX, h, BOX), [side, side, side, side, label, side]);
    group.add(body);
    const ribbon = new Mesh(new BoxGeometry(BOX + 0.006, h + 0.006, 0.05), ribbonMaterial);
    group.add(ribbon);
    const lid = new Group();
    const lidBox = new Mesh(new BoxGeometry(BOX * 1.08, 0.07, BOX * 1.08), lidMaterial);
    const lidRibbon = new Mesh(new BoxGeometry(BOX * 1.09, 0.075, 0.05), ribbonMaterial);
    const loop = new TorusGeometry(0.05, 0.016, 8, 20);
    const bowA = new Mesh(loop, ribbonMaterial);
    bowA.position.set(-0.04, 0.07, 0);
    bowA.rotation.set(0, 0, 0.6);
    const bowB = new Mesh(loop, ribbonMaterial);
    bowB.position.set(0.04, 0.07, 0);
    bowB.rotation.set(0, 0, -0.6);
    lid.add(lidBox, lidRibbon, bowA, bowB);
    lid.position.y = h / 2 + 0.035;
    group.add(lid);
    const yaw = (Math.random() - 0.5) * 0.5;
    group.position.copy(at);
    group.rotation.y = yaw;
    this.scene.add(group);
    return { group, lid, materials: [side, label, ribbonMaterial, lidMaterial], home: at.clone(), yaw };
  }

  private buildClaw(gold: MeshPhysicalMaterial): void {
    const hub = new Mesh(new CylinderGeometry(0.075, 0.06, 0.1, 24), gold);
    const knob = new Mesh(new SphereGeometry(0.05, 16, 12), gold);
    knob.position.y = -0.06;
    this.claw.add(hub, knob);
    const steel = new MeshPhysicalMaterial({ color: '#d9d4e2', metalness: 1, roughness: 0.25 });
    for (let k = 0; k < 3; k++) {
      const prong = new Group();
      prong.rotation.y = (k / 3) * TURN;
      const swing = new Group();
      swing.position.set(0.06, -0.04, 0);
      const upper = new Mesh(new BoxGeometry(0.024, 0.2, 0.024), steel);
      upper.position.y = -0.1;
      const elbow = new Group();
      elbow.position.y = -0.2;
      elbow.rotation.z = -0.9;
      const lower = new Mesh(new BoxGeometry(0.02, 0.13, 0.02), steel);
      lower.position.y = -0.065;
      const tip = new Mesh(new SphereGeometry(0.018, 10, 8), gold);
      tip.position.y = -0.13;
      elbow.add(lower, tip);
      swing.add(upper, elbow);
      prong.add(swing);
      this.claw.add(prong);
      this.prongs.push(prong);
    }
    this.scene.add(this.claw);
  }

  private buildCabinet(gold: MeshPhysicalMaterial): void {
    const purple = new MeshPhysicalMaterial({ color: '#4a1670', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 });
    const pink = new MeshPhysicalMaterial({ color: '#ff4f86', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.08 });
    const dark = new MeshStandardMaterial({ color: '#140a1c', roughness: 0.7 });

    const base = new Mesh(new RoundedBoxGeometry(2.3, 1.25, 1.65, 5, 0.1), purple);
    base.position.y = -0.85;
    const baseTrim = new Mesh(new RoundedBoxGeometry(2.34, 0.06, 1.69, 2, 0.03), gold);
    baseTrim.position.y = -0.23;
    const floor = new Mesh(new PlaneGeometry(2.12, 1.5), new MeshStandardMaterial({ color: '#2d1645', roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = FLOOR;
    this.scene.add(base, baseTrim, floor);

    for (const x of [-1.09, 1.09]) {
      for (const z of [-0.77, 0.77]) {
        const post = new Mesh(new RoundedBoxGeometry(0.1, 1.74, 0.1, 2, 0.03), pink);
        post.position.set(x, 0.65, z);
        this.scene.add(post);
      }
    }
    const top = new Mesh(new RoundedBoxGeometry(2.3, 0.44, 1.65, 5, 0.1), purple);
    top.position.y = 1.74;
    const topTrim = new Mesh(new RoundedBoxGeometry(2.34, 0.05, 1.69, 2, 0.02), gold);
    topTrim.position.y = 1.51;
    this.scene.add(top, topTrim);

    // Marquee bulbs along the top front.
    for (let g = 0; g < 3; g++) this.bulbs.push(new MeshStandardMaterial({ color: '#fff6d8', emissive: '#ffc95c', emissiveIntensity: 1, roughness: 0.25 }));
    const bulb = new SphereGeometry(0.035, 14, 10);
    for (let row = 0; row < 2; row++) {
      for (let i = 0; i < 16; i++) {
        const mesh = new Mesh(bulb, this.bulbs[(i + row) % 3]);
        mesh.position.set(-1.0 + (i / 15) * 2.0, 1.62 + row * 0.24, 0.84);
        this.scene.add(mesh);
      }
    }
    // A big heart-ish badge in the middle of the marquee.
    const badge = new Mesh(new CylinderGeometry(0.13, 0.13, 0.03, 32), pink);
    badge.rotation.x = Math.PI / 2;
    badge.position.set(0, 1.74, 0.84);
    const badgeRing = new Mesh(new TorusGeometry(0.13, 0.015, 8, 40), gold);
    badgeRing.position.set(0, 1.74, 0.86);
    this.scene.add(badge, badgeRing);

    // Glass.
    const glass = new MeshPhysicalMaterial({ color: '#ffffff', transparent: true, opacity: 0.035, roughness: 0, clearcoat: 1, clearcoatRoughness: 0, depthWrite: false, side: DoubleSide, envMapIntensity: 2 });
    const panes: [number, number, number, number, number][] = [
      [0, 0.65, 0.775, 2.08, 0],
      [0, 0.65, -0.775, 2.08, 0],
      [1.095, 0.65, 0, 1.45, Math.PI / 2],
      [-1.095, 0.65, 0, 1.45, Math.PI / 2],
    ];
    for (const [x, y, z, w, rot] of panes) {
      const pane = new Mesh(new PlaneGeometry(w, 1.7), glass);
      pane.position.set(x, y, z);
      pane.rotation.y = rot;
      pane.renderOrder = 6;
      this.scene.add(pane);
    }

    // Rails for the claw.
    for (const z of [-0.66, 0.66]) {
      const rail = new Mesh(new CylinderGeometry(0.02, 0.02, 2.1, 12), gold);
      rail.rotation.z = Math.PI / 2;
      rail.position.set(0, RAIL_Y, z);
      this.scene.add(rail);
    }

    // The chute: a little see-through pen in the front corner, with a dark hole.
    const penMaterial = new MeshPhysicalMaterial({ color: '#ffb3cf', transparent: true, opacity: 0.3, roughness: 0.1, side: DoubleSide, depthWrite: false });
    const penLeft = new Mesh(new PlaneGeometry(0.5, 0.32), penMaterial);
    penLeft.rotation.y = Math.PI / 2;
    penLeft.position.set(CHUTE.x - 0.25, FLOOR + 0.16, CHUTE.z + 0.06);
    const penBack = new Mesh(new PlaneGeometry(0.5, 0.32), penMaterial);
    penBack.position.set(CHUTE.x, FLOOR + 0.16, CHUTE.z - 0.19);
    const hole = new Mesh(new PlaneGeometry(0.48, 0.48), new MeshStandardMaterial({ color: '#05020a', roughness: 1 }));
    hole.rotation.x = -Math.PI / 2;
    hole.position.set(CHUTE.x, FLOOR + 0.003, CHUTE.z + 0.06);
    this.scene.add(penLeft, penBack, hole);

    // Prize door, control panel with joystick and button.
    const door = new Mesh(new RoundedBoxGeometry(0.52, 0.4, 0.04, 2, 0.04), dark);
    door.position.set(DOOR.x, DOOR.y, 0.83);
    const tray = new Mesh(new RoundedBoxGeometry(0.58, 0.05, 0.16, 2, 0.02), gold);
    tray.position.set(DOOR.x, DOOR.y - 0.22, 0.9);
    const panel = new Mesh(new RoundedBoxGeometry(0.9, 0.1, 0.34, 2, 0.03), pink);
    panel.position.set(-0.5, -0.36, 0.92);
    panel.rotation.x = 0.25;
    this.scene.add(door, tray, panel);
    const stick = new Mesh(new CylinderGeometry(0.018, 0.018, 0.2, 10), new MeshStandardMaterial({ color: '#2a2230', metalness: 0.6, roughness: 0.3 }));
    stick.position.y = 0.1;
    const ball = new Mesh(new SphereGeometry(0.06, 20, 14), new MeshPhysicalMaterial({ color: '#e11d48', roughness: 0.2, clearcoat: 1 }));
    ball.position.y = 0.21;
    this.joystick.add(stick, ball);
    this.joystick.position.set(-0.68, -0.3, 0.94);
    const button = new Mesh(new CylinderGeometry(0.07, 0.07, 0.05, 24), new MeshPhysicalMaterial({ color: '#facc15', roughness: 0.25, clearcoat: 1 }));
    button.position.set(-0.3, -0.29, 0.95);
    button.rotation.x = 0.25;
    this.scene.add(this.joystick, button);
  }
}
