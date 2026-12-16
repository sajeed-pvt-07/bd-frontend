import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  Group,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  Points,
  PointsMaterial,
  Vector2,
  Vector3,
} from 'three';
import { clamp, damp, easeInOutCubic, easeOutBack, easeOutCubic } from '../../cake-celebration/scene/math';
import { buildCard, CARD, cardBackTexture, DrawGift, GiftArt, magicCircleTexture, raysTexture, sheenTexture, Sparkles } from './gift-art';
import { buzz, chime, shimmer, tick, wakeAudio, whoosh } from './sounds';
import { DrawEvents, DrawScene, Stage3D } from './stage';

interface Card {
  group: Group;
  front: MeshBasicMaterial;
  back: MeshBasicMaterial;
  sheens: MeshBasicMaterial[];
  /** Its place in the face-up grid at the start. */
  slot: Vector3;
  /** Its place in the fan she picks from. */
  fan: { x: number; y: number; rz: number; angle: number };
  /** Which gift its face shows. */
  face: number;
  lift: number;
  seed: number;
}

type Phase = 'show' | 'shuffle' | 'pick' | 'picked' | 'charge' | 'flipping' | 'revealed';

const TURN = Math.PI * 2;
const DIM = new Color('#5a5370');
const WHITE = new Color('#ffffff');
/** Where the chosen card is shown, in front of everything. */
const STAGE = { x: 0, y: 0.12, z: 1.05, s: 1.65 };
/** The fan is part of a circle centred below the screen. */
const FAN = { cx: 0, cy: -2.3, radius: 2.25 };
/** The rest of the deck, small, along the bottom. */
const TRAY_Y = -1.2;
/** If she doesn't tap the charged card, it flips by itself after this long. */
const AUTO_FLIP = 6;

/**
 * Mystery cards, magician style. Every gift is a holo card, face up, so she sees what's in the
 * draw. Shuffle: they flip, gather, get riffle-shuffled twice, spin, and are dealt into a fan.
 * She pulls one out; it comes up to her, glowing and shaking, and she taps to flip it: her gift
 * (the server's pick, so it's really random), with light rays and glitter.
 */
export class CardsScene extends Stage3D implements DrawScene {
  private readonly art: GiftArt;
  private readonly cards: Card[] = [];
  private readonly sparkles: Sparkles;
  private readonly backTexture: CanvasTexture;
  private readonly circle: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly rays: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly flash: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly dust: Points<BufferGeometry, PointsMaterial>;
  private readonly dustSpeed: Float32Array;
  private phase: Phase = 'show';
  private chosen: Card | null = null;
  private hovered: Card | null = null;
  private pointer = new Vector2();
  private chargeAt = 0;
  private flipWanted = false;
  private pending: { index: number; done: () => void } | null = null;
  private raysTarget = 0;
  private circleTarget = 0.16;

  constructor(
    canvas: HTMLCanvasElement,
    gifts: DrawGift[],
    hub: string | null,
    private readonly events: DrawEvents,
    reduced: boolean,
  ) {
    super(canvas, reduced, 30);
    this.art = this.keep(new GiftArt(gifts, this.renderer.capabilities.getMaxAnisotropy()));
    this.backTexture = this.keep(cardBackTexture(hub));
    const sheen = this.keep(sheenTexture());

    this.circle = new Mesh(
      new PlaneGeometry(3.2, 3.2),
      new MeshBasicMaterial({ map: magicCircleTexture(), transparent: true, opacity: 0.16, blending: AdditiveBlending, depthWrite: false }),
    );
    this.circle.position.set(0, 0, -0.7);
    this.scene.add(this.circle);
    this.rays = new Mesh(
      new PlaneGeometry(3.1, 3.1),
      new MeshBasicMaterial({ map: raysTexture(), transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false }),
    );
    this.rays.position.set(STAGE.x, STAGE.y, STAGE.z - 0.35);
    this.scene.add(this.rays);
    this.flash = new Mesh(
      new PlaneGeometry(9, 9),
      new MeshBasicMaterial({ color: '#fff6e0', transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false }),
    );
    this.flash.position.z = STAGE.z + 0.45;
    this.flash.renderOrder = 20;
    this.scene.add(this.flash);
    const dust = this.buildDust(this.mobile ? 70 : 120);
    this.dust = dust.points;
    this.dustSpeed = dust.speed;

    const slots = this.grid(gifts.length);
    gifts.forEach((_, i) => {
      const card = buildCard(this.art.texture('face', i), this.backTexture, sheen);
      card.group.position.copy(slots[i]);
      this.scene.add(card.group);
      this.cards.push({ ...card, slot: slots[i].clone(), fan: this.fanPose(i, gifts.length), face: i, lift: 0, seed: Math.random() * 10 });
    });
    this.sparkles = this.keep(new Sparkles(this.scene));
    this.frameBox = { width: 3.3, height: 2.95, center: new Vector3(0, -0.08, 0) };
    this.view = { yaw: 0.03, pitch: 0.05, sway: 0.025, margin: 1.03 };
    this.startLoop();
  }

  begin(): void {
    if (this.phase !== 'show' && this.phase !== 'revealed') return;
    wakeAudio();
    this.peekAt(null);
    if (this.phase === 'revealed') this.resetCards();
    this.events.phase('busy');
    void this.shuffle();
  }

  reveal(index: number): Promise<void> {
    const chosen = this.chosen;
    if (!chosen) return Promise.resolve();
    // The chosen card becomes her gift; the others get the rest, in any order.
    const rest = this.cards.map((_, i) => i).filter((i) => i !== index).sort(() => Math.random() - 0.5);
    chosen.face = index;
    this.cards.filter((card) => card !== chosen).forEach((card, k) => this.setFace(card, rest[k]));
    return new Promise((done) => {
      this.pending = { index, done };
      this.maybeFlip();
    });
  }

  abort(): void {
    const chosen = this.chosen;
    if (!chosen || (this.phase !== 'picked' && this.phase !== 'charge')) return;
    this.tweens.clear();
    this.pending = null;
    this.chosen = null;
    this.flipWanted = false;
    this.raysTarget = 0;
    this.phase = 'shuffle';
    const moves = this.cards.map((card) => {
      this.dim(card, false);
      return this.move(card.group, { x: card.fan.x, y: card.fan.y, z: 0.012 * this.cards.indexOf(card), rz: card.fan.rz, rx: 0, ry: Math.PI, s: 1 }, this.d(0.5));
    });
    void Promise.all(moves).then(() => {
      this.phase = 'pick';
      this.events.phase('pick');
    });
  }

  showWon(index: number): void {
    this.tweens.clear();
    const chosen = this.cards[0];
    const rest = this.cards.map((_, i) => i).filter((i) => i !== index);
    this.setFace(chosen, index);
    this.cards.slice(1).forEach((card, k) => {
      this.setFace(card, rest[k]);
      const pose = this.trayPose(k, this.cards.length - 1);
      card.group.position.set(pose.x, TRAY_Y, pose.z);
      card.group.rotation.set(0, 0, pose.rz);
      card.group.scale.setScalar(0.55);
      card.front.color.copy(DIM);
      card.back.color.copy(DIM);
    });
    chosen.group.position.set(STAGE.x, STAGE.y, STAGE.z);
    chosen.group.rotation.set(0, 0, 0);
    chosen.group.scale.setScalar(STAGE.s);
    this.chosen = chosen;
    this.raysTarget = 0.5;
    this.circleTarget = 0.26;
    this.phase = 'revealed';
  }

  protected update(dt: number): void {
    const t = this.time;
    this.sparkles.update(dt);
    this.updateDust(dt);
    this.circle.rotation.z += dt * (this.phase === 'shuffle' ? 0.5 : 0.06);
    this.circle.material.opacity = damp(this.circle.material.opacity, this.circleTarget, 3, dt);
    this.rays.rotation.z -= dt * 0.25;
    this.rays.material.opacity = damp(this.rays.material.opacity, this.raysTarget + (this.raysTarget ? Math.sin(t * 2.2) * 0.06 : 0), 4, dt);
    this.flash.material.opacity = damp(this.flash.material.opacity, 0, 5, dt);
    // Holo foil sweeps across, faster as a card tilts.
    this.cards.forEach((card) => {
      const sweep = (t * 0.12 + card.seed + card.group.rotation.y * 0.3 + card.group.rotation.x * 0.3) % 1;
      card.sheens.forEach((material) => (material.map!.offset.x = sweep));
    });

    if (this.phase === 'show') {
      this.cards.forEach((card, i) => {
        card.lift = damp(card.lift, card === this.peeked ? 1 : 0, 12, dt);
        const g = card.group;
        const calm = 1 - card.lift;
        g.position.set(card.slot.x, card.slot.y + Math.sin(t * 1.6 + i * 0.9) * 0.025 * calm, card.lift * 0.25);
        g.rotation.set(Math.sin(t * 0.8 + i) * 0.07 * calm, Math.sin(t * 0.7 + i * 1.3) * 0.18 * calm, 0);
        g.scale.setScalar(1 + card.lift * 0.08);
      });
    } else if (this.phase === 'pick') {
      this.cards.forEach((card, i) => {
        card.lift = damp(card.lift, card === this.hovered ? 1 : 0, 14, dt);
        const breathe = Math.sin(t * 2 + i * 0.7) * 0.012;
        const out = card.lift * 0.22 + breathe;
        const g = card.group;
        g.position.set(card.fan.x + Math.sin(card.fan.angle) * out, card.fan.y + Math.cos(card.fan.angle) * out, 0.012 * i + card.lift * 0.15);
        g.rotation.set(0, Math.PI + Math.sin(t * 0.9 + i) * 0.08, card.fan.rz);
        g.scale.setScalar(1 + card.lift * 0.06);
      });
    } else if (this.phase === 'charge' && this.chosen) {
      // Glowing and trembling, more and more, until she taps it.
      const g = this.chosen.group;
      const power = clamp((t - this.chargeAt) / 3, 0, 1);
      const shake = 0.006 + power * 0.022;
      g.position.set(STAGE.x + Math.sin(t * 53) * shake, STAGE.y + Math.sin(t * 1.5) * 0.04 + Math.cos(t * 61) * shake, STAGE.z);
      g.rotation.set(Math.sin(t * 0.9) * 0.08, Math.PI + Math.sin(t * 1.1) * 0.18, Math.sin(t * 47) * shake * 1.6);
      this.raysTarget = 0.18 + power * 0.22;
      if (this.pending && t - this.chargeAt > AUTO_FLIP) {
        this.flipWanted = true;
        this.maybeFlip();
      }
    } else if (this.phase === 'revealed' && this.chosen) {
      // Floats, and tilts towards the finger or mouse so the foil catches the light.
      const g = this.chosen.group;
      g.position.y = STAGE.y + Math.sin(t * 1.3) * 0.035;
      g.rotation.y = damp(g.rotation.y, this.pointer.x * 0.35 + Math.sin(t * 0.8) * 0.12, 4, dt);
      g.rotation.x = damp(g.rotation.x, -this.pointer.y * 0.25 + Math.sin(t * 0.6) * 0.04, 4, dt);
    }
  }

  protected override onHover(ndc: Vector2 | null): void {
    if (ndc) this.pointer.copy(ndc);
    const peekable = this.phase === 'show' || this.phase === 'revealed';
    const card = ndc && (this.phase === 'pick' || peekable) ? this.cardAt(ndc) : null;
    this.hovered = card;
    this.canvas.style.cursor = card || this.phase === 'charge' ? 'pointer' : '';
    if (peekable) this.peekAt(card);
  }

  /** Tells the page which face-up gift is under the pointer (for its "why" bubble). */
  private peeked: Card | null = null;

  private peekAt(card: Card | null): void {
    if (card === this.peeked) return;
    this.peeked = card;
    if (!card) {
      this.events.peek?.(null);
      return;
    }
    // Anchor the bubble just above the card's top edge, as seen on screen.
    const top = new Vector3(0, CARD.height / 2, 0);
    card.group.updateWorldMatrix(true, false);
    card.group.localToWorld(top);
    top.project(this.camera);
    const x = ((top.x + 1) / 2) * this.canvas.clientWidth;
    const y = ((1 - top.y) / 2) * this.canvas.clientHeight;
    this.events.peek?.({ index: card.face, x, y });
  }

  protected override onTap(ndc: Vector2): void {
    if (this.phase === 'show' || this.phase === 'revealed') {
      // Touch has no hover: a tap on a face-up card shows its "why" (tap again or elsewhere to hide).
      const card = this.cardAt(ndc);
      this.peekAt(card === this.peeked ? null : card);
    } else if (this.phase === 'pick') {
      const card = this.cardAt(ndc);
      if (card) void this.choose(card);
    } else if (this.phase === 'charge') {
      this.flipWanted = true;
      if (!this.pending) this.events.phase('busy');
      this.maybeFlip();
    }
  }

  // ---------- The show ----------

  private async shuffle(): Promise<void> {
    this.phase = 'shuffle';
    this.circleTarget = 0.4;
    const n = this.cards.length;
    // Face down, in a wave.
    await Promise.all(
      this.cards.map((card, i) =>
        this.wait(this.d(i * 0.05)).then(() => {
          whoosh(0.3);
          return this.move(card.group, { ry: Math.PI, rx: 0, rz: 0, s: 1, z: 0 }, this.d(0.4), easeInOutCubic, { z: 0.3 });
        }),
      ),
    );
    // Gather into a deck.
    whoosh(0.8);
    let deck = [...this.cards].sort(() => Math.random() - 0.5);
    await Promise.all(deck.map((card, i) => this.move(card.group, { x: 0, y: 0, z: 0.012 * i, rz: (Math.random() - 0.5) * 0.1 }, this.d(0.5), easeInOutCubic, { z: 0.4 })));
    // Riffle shuffles: split in two, then the halves fall together card by card.
    for (let round = 0; round < (this.reduced ? 1 : 2); round++) {
      const half = Math.ceil(n / 2);
      const left = deck.slice(0, half);
      const right = deck.slice(half);
      whoosh(0.7);
      await Promise.all([
        ...left.map((card, k) => this.move(card.group, { x: -0.6, y: -0.04, z: 0.012 * k, rz: 0.2 }, this.d(0.3), easeOutCubic)),
        ...right.map((card, k) => this.move(card.group, { x: 0.6, y: -0.04, z: 0.012 * k, rz: -0.2 }, this.d(0.3), easeOutCubic)),
      ]);
      const merged: Card[] = [];
      for (let k = 0; k < half; k++) {
        if (left[k]) merged.push(left[k]);
        if (right[k]) merged.push(right[k]);
      }
      await Promise.all(
        merged.map((card, k) =>
          this.wait(this.d(k * 0.07)).then(() => {
            tick(0.45, 1500 + k * 40);
            buzz(4);
            return this.move(card.group, { x: 0, y: 0, z: 0.012 * k, rz: (Math.random() - 0.5) * 0.08 }, this.d(0.15), easeInOutCubic, { y: 0.1 });
          }),
        ),
      );
      deck = merged;
      await Promise.all(deck.map((card) => this.move(card.group, { s: 1.07 }, 0.09, easeOutCubic)));
      await Promise.all(deck.map((card) => this.move(card.group, { s: 1 }, 0.12, easeInOutCubic)));
    }
    // A magic spin of the whole deck.
    whoosh(1);
    const spinFrom = deck.map((card) => card.group.rotation.z);
    await this.tweens.add(this.d(0.7), (p) => deck.forEach((card, i) => (card.group.rotation.z = spinFrom[i] + p * TURN)), easeInOutCubic);
    deck.forEach((card, i) => (card.group.rotation.z = spinFrom[i]));
    // Dealt into a fan.
    await Promise.all(
      deck.map((card, i) => {
        card.fan = this.fanPose(i, n);
        return this.wait(this.d(i * 0.06)).then(() => {
          tick(0.5, 1700);
          return this.move(card.group, { x: card.fan.x, y: card.fan.y, z: 0.012 * i, rz: card.fan.rz, ry: Math.PI }, this.d(0.45), easeOutBack, { z: 0.25 });
        });
      }),
    );
    // Keep the drawing order matching the fan, left to right.
    deck.forEach((card, i) => (this.cards[i] = card));
    this.circleTarget = 0.22;
    this.phase = 'pick';
    this.events.phase('pick');
  }

  private async choose(card: Card): Promise<void> {
    this.phase = 'picked';
    this.chosen = card;
    this.hovered = null;
    this.flipWanted = false;
    this.canvas.style.cursor = '';
    wakeAudio();
    buzz(15);
    whoosh(1);
    this.events.phase('busy');
    this.events.go();
    // Pulled up out of the fan…
    const a = card.fan.angle;
    await this.move(card.group, { x: card.fan.x + Math.sin(a) * 0.55, y: card.fan.y + Math.cos(a) * 0.55, z: 0.35 }, this.d(0.25), easeOutCubic);
    // …the rest of the deck gathers at the bottom…
    this.cards
      .filter((other) => other !== card)
      .forEach((other, k) => {
        this.dim(other, true);
        void this.move(other.group, { x: 0, y: TRAY_Y, z: -0.3 + k * 0.01, rz: (Math.random() - 0.5) * 0.12, ry: Math.PI, s: 0.6 }, this.d(0.6));
      });
    // …and hers comes up to her with a twirl, back still towards her.
    await this.move(card.group, { x: STAGE.x, y: STAGE.y, z: STAGE.z, s: STAGE.s, rz: 0, rx: 0, ry: Math.PI + TURN }, this.d(0.75), easeOutCubic, { z: 0.3 });
    card.group.rotation.y = Math.PI;
    this.phase = 'charge';
    this.chargeAt = this.time;
    this.circleTarget = 0.45;
    shimmer();
    this.events.phase('open');
    this.maybeFlip();
  }

  /** Flips once she has tapped (or waited long enough) and the server's pick is in. */
  private maybeFlip(): void {
    if (this.phase === 'charge' && this.pending && this.flipWanted) void this.flip();
  }

  private async flip(): Promise<void> {
    const card = this.chosen;
    const pending = this.pending;
    if (!card || !pending) return;
    this.phase = 'flipping';
    this.events.phase('busy');
    buzz([20, 40, 20]);
    whoosh(1);
    // Wind up…
    await this.move(card.group, { z: STAGE.z - 0.25, s: STAGE.s * 0.92, rx: 0, rz: 0 }, 0.18, easeOutCubic);
    // …and one and a half turns over, the gift going on as its back comes round for the last time.
    const from = card.group.rotation.y;
    const to = Math.ceil((from + TURN) / TURN) * TURN;
    let shown = false;
    await this.tweens.add(this.d(1.0), (p) => {
      card.group.rotation.y = from + (to - from) * p;
      card.group.position.z = STAGE.z - 0.25 + 0.4 * p + Math.sin(Math.PI * p) * 0.35;
      card.group.scale.setScalar(STAGE.s * (0.92 + 0.2 * p));
      if (!shown && to - card.group.rotation.y < Math.PI) {
        shown = true;
        this.setFace(card, card.face);
      }
    }, easeOutCubic);
    if (!shown) this.setFace(card, card.face);
    card.group.rotation.y = 0;
    // The moment.
    this.flash.material.opacity = 0.55;
    this.raysTarget = 0.55;
    this.rays.material.opacity = 1;
    this.circleTarget = 0.3;
    chime();
    buzz(70);
    const at = new Vector3(STAGE.x, STAGE.y, STAGE.z + 0.2);
    this.sparkles.burst(at, 140, 2.8);
    void this.wait(0.25).then(() => this.sparkles.burst(at, 80, 1.6));
    await this.move(card.group, { s: STAGE.s, z: STAGE.z }, 0.45, easeOutBack);
    this.phase = 'revealed';
    // The rest turn over along the bottom, so she sees what else was in there.
    const others = this.cards.filter((other) => other !== card);
    others.forEach((other, k) => {
      const pose = this.trayPose(k, others.length);
      void this.wait(0.3 + k * 0.08).then(() => {
        tick(0.3, 1400);
        return this.move(other.group, { x: pose.x, y: TRAY_Y, z: pose.z, rz: pose.rz, ry: 0, s: 0.55 }, this.d(0.45), easeOutCubic, { z: 0.15 });
      });
    });
    this.pending = null;
    pending.done();
  }

  // ---------- Layout ----------

  /** A centred grid of face-up cards; a short last row sits in the middle. */
  private grid(n: number): Vector3[] {
    const rows = n <= 4 ? 1 : n <= 8 ? 2 : 3;
    const cols = Math.ceil(n / rows);
    const gapX = CARD.width + 0.12;
    const gapY = CARD.height + 0.14;
    const slots: Vector3[] = [];
    for (let r = 0; r < rows; r++) {
      const inRow = Math.min(cols, n - r * cols);
      for (let c = 0; c < inRow; c++) slots.push(new Vector3((c - (inRow - 1) / 2) * gapX, ((rows - 1) / 2 - r) * gapY, 0));
    }
    return slots;
  }

  private fanPose(i: number, n: number): Card['fan'] {
    const step = Math.min(0.19, 0.95 / Math.max(1, n - 1));
    const angle = (i - (n - 1) / 2) * step;
    return { x: FAN.cx + Math.sin(angle) * FAN.radius, y: FAN.cy + Math.cos(angle) * FAN.radius, rz: -angle, angle };
  }

  private trayPose(k: number, count: number): { x: number; z: number; rz: number } {
    const spacing = Math.min(0.42, 2.9 / Math.max(1, count));
    const offset = k - (count - 1) / 2;
    return { x: offset * spacing, z: -0.2 + k * 0.006, rz: -offset * 0.05 };
  }

  // ---------- Helpers ----------

  private cardAt(ndc: Vector2): Card | null {
    const object = this.hit(ndc, this.cards.map((card) => card.group));
    if (!object) return null;
    return this.cards.find((card) => isInside(object, card.group)) ?? null;
  }

  private setFace(card: Card, gift: number): void {
    card.face = gift;
    card.front.map = this.art.texture('face', gift);
    card.front.needsUpdate = true;
  }

  private dim(card: Card, on: boolean): void {
    const from = card.front.color.clone();
    const to = on ? DIM : WHITE;
    void this.tweens.add(0.4, (p) => {
      card.front.color.copy(from).lerp(to, p);
      card.back.color.copy(from).lerp(to, p);
      card.sheens.forEach((material) => (material.opacity = 0.2 * (1 - (on ? p : 1 - p) * 0.8)));
    });
  }

  private resetCards(): void {
    this.tweens.clear();
    this.chosen = null;
    this.pending = null;
    this.raysTarget = 0;
    this.circleTarget = 0.16;
    this.cards.forEach((card, i) => {
      this.setFace(card, i);
      card.front.color.copy(WHITE);
      card.back.color.copy(WHITE);
      card.sheens.forEach((material) => (material.opacity = 0.2));
    });
    // Put them back in gift order on the grid.
    this.cards.sort((a, b) => a.face - b.face);
    this.cards.forEach((card) => {
      card.group.position.copy(card.slot);
      card.group.rotation.set(0, 0, 0);
      card.group.scale.setScalar(1);
    });
    this.phase = 'show';
  }

  private buildDust(count: number): { points: Points<BufferGeometry, PointsMaterial>; speed: Float32Array } {
    const positions = new Float32Array(count * 3);
    const speed = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions.set([(Math.random() - 0.5) * 4.4, (Math.random() - 0.5) * 3.4, -1 + Math.random() * 1.6], i * 3);
      speed[i] = 0.04 + Math.random() * 0.12;
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const ctx = canvas.getContext('2d')!;
    const gradient = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
    gradient.addColorStop(0, 'rgba(255,240,200,1)');
    gradient.addColorStop(1, 'rgba(255,200,150,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 32, 32);
    const points = new Points(
      geometry,
      new PointsMaterial({ map: new CanvasTexture(canvas), size: 0.045, transparent: true, opacity: 0.7, depthWrite: false, blending: AdditiveBlending }),
    );
    this.scene.add(points);
    return { points, speed };
  }

  private updateDust(dt: number): void {
    const position = this.dust.geometry.getAttribute('position') as BufferAttribute;
    const array = position.array as Float32Array;
    const boost = this.phase === 'shuffle' || this.phase === 'charge' ? 3 : 1;
    for (let i = 0; i < this.dustSpeed.length; i++) {
      array[i * 3 + 1] += this.dustSpeed[i] * boost * dt;
      array[i * 3] += Math.sin(this.time * 0.6 + i) * 0.02 * dt;
      if (array[i * 3 + 1] > 1.7) array[i * 3 + 1] = -1.7;
    }
    position.needsUpdate = true;
  }
}

function isInside(object: Object3D, parent: Object3D): boolean {
  for (let o: Object3D | null = object; o; o = o.parent) if (o === parent) return true;
  return false;
}
