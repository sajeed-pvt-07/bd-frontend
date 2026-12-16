/**
 * A snow globe with her DPs floating inside. Shake the phone (or tap "shake", or stir with a
 * finger) and the figures tumble and the snow swirls, then everything slowly settles. Tilting
 * the phone moves which way "down" is. Plain 2D canvas physics.
 */
interface Figure { sprite: HTMLCanvasElement; x: number; y: number; vx: number; vy: number; r: number; angle: number; spin: number }
interface Flake { x: number; y: number; vx: number; vy: number; size: number; front: boolean; resting: boolean }

export interface GlobeOptions {
  baseText: string;
  reducedMotion: boolean;
  gravity: () => { x: number; y: number } | null;
}

export class SnowGlobe {
  private figures: Figure[] = [];
  private flakes: Flake[] = [];
  private frame = 0;
  private last = 0;
  private width = 0;
  private height = 0;
  private cx = 0;
  private cy = 0;
  private R = 0;
  private readonly resizeObserver: ResizeObserver;
  private readonly cleanup: (() => void)[] = [];
  private stir: { x: number; y: number; t: number } | null = null;
  private sleepAfter = 0;

  constructor(private readonly canvas: HTMLCanvasElement, private readonly sprites: HTMLCanvasElement[], private readonly options: GlobeOptions) {
    this.resizeObserver = new ResizeObserver(() => this.layout());
    this.resizeObserver.observe(canvas);
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void) => {
      canvas.addEventListener(type, fn as EventListener);
      this.cleanup.push(() => canvas.removeEventListener(type, fn as EventListener));
    };
    on('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); this.stir = { x: e.offsetX, y: e.offsetY, t: performance.now() }; this.wake(); });
    on('pointermove', (e) => this.onStir(e));
    on('pointerup', () => (this.stir = null));
    on('pointercancel', () => (this.stir = null));
    this.layout();
    this.populate();
    // A gentle swirl on arrival, so it's obviously alive.
    setTimeout(() => this.shake(options.reducedMotion ? 0.25 : 0.7), 350);
  }

  shake(strength = 1): void {
    const s = this.R / 150;
    for (const f of this.figures) {
      const a = Math.random() * Math.PI * 2;
      const power = (420 + Math.random() * 420) * strength * s;
      f.vx += Math.cos(a) * power;
      f.vy += Math.sin(a) * power - 200 * strength * s;
      f.spin += (Math.random() - 0.5) * 8 * strength;
    }
    for (const flake of this.flakes) {
      const a = Math.random() * Math.PI * 2;
      const power = (120 + Math.random() * 420) * strength * s;
      flake.vx += Math.cos(a) * power;
      flake.vy += Math.sin(a) * power - 160 * strength * s;
      flake.resting = false;
    }
    this.wake();
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.cleanup.forEach((fn) => fn());
  }

  private layout(): void {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const oldR = this.R;
    const oldCx = this.cx;
    const oldCy = this.cy;
    this.width = rect.width;
    this.height = rect.height;
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    this.R = Math.min(rect.width * 0.44, rect.height * 0.38);
    this.cx = rect.width / 2;
    this.cy = this.R + Math.max(8, (rect.height - this.R * 2.55) / 2);
    if (oldR) {
      const k = this.R / oldR;
      for (const p of [...this.figures, ...this.flakes]) {
        p.x = this.cx + (p.x - oldCx) * k;
        p.y = this.cy + (p.y - oldCy) * k;
      }
      for (const f of this.figures) f.r *= k;
    }
    this.wake();
  }

  private populate(): void {
    const n = Math.min(10, this.sprites.length);
    const rFactor = n <= 3 ? 0.24 : n <= 5 ? 0.2 : n <= 8 ? 0.16 : 0.14;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      this.figures.push({
        sprite: this.sprites[i],
        x: this.cx + Math.cos(a) * this.R * 0.35,
        y: this.cy + this.R * 0.2 + Math.sin(a) * this.R * 0.2,
        vx: 0, vy: 0, r: this.R * rFactor, angle: (Math.random() - 0.5) * 0.4, spin: 0,
      });
    }
    const count = this.options.reducedMotion ? 120 : 260;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const d = Math.sqrt(Math.random()) * this.R * 0.9;
      this.flakes.push({ x: this.cx + Math.cos(a) * d, y: this.cy + Math.sin(a) * d, vx: 0, vy: 0, size: 0.8 + Math.random() * 2.2, front: Math.random() < 0.45, resting: false });
    }
  }

  private onStir(e: PointerEvent): void {
    if (!this.stir) return;
    const now = performance.now();
    const dt = Math.max(0.008, (now - this.stir.t) / 1000);
    const vx = (e.offsetX - this.stir.x) / dt;
    const vy = (e.offsetY - this.stir.y) / dt;
    const reach = this.R * 0.45;
    for (const p of [...this.figures, ...this.flakes]) {
      const d = Math.hypot(p.x - e.offsetX, p.y - e.offsetY);
      if (d > reach) continue;
      const k = (1 - d / reach) * 0.35;
      p.vx += vx * k;
      p.vy += vy * k;
      if ('resting' in p) p.resting = false;
    }
    this.stir = { x: e.offsetX, y: e.offsetY, t: now };
    this.wake();
  }

  private wake(): void {
    this.sleepAfter = performance.now() + 7000;
    if (!this.frame) {
      this.last = performance.now();
      this.frame = requestAnimationFrame((t) => this.tick(t));
    }
  }

  private tick(now: number): void {
    this.frame = 0;
    const dt = Math.min(0.033, (now - this.last) / 1000);
    this.last = now;
    this.step(dt);
    this.draw();
    // Keep running while things move (or the phone may be tilting); sleep when all is still.
    const moving = this.figures.some((f) => Math.hypot(f.vx, f.vy) > 4) || this.flakes.some((f) => !f.resting);
    if (moving || now < this.sleepAfter || this.options.gravity()) this.frame = requestAnimationFrame((t) => this.tick(t));
  }

  private down(): { x: number; y: number } {
    const g = this.options.gravity();
    if (!g) return { x: 0, y: 1 };
    const len = Math.hypot(g.x, g.y);
    // Flat on a table: straight down the screen.
    return len < 2 ? { x: 0, y: 1 } : { x: g.x / len, y: g.y / len };
  }

  private step(dt: number): void {
    const s = this.R / 150;
    const down = this.down();
    const G = 520 * s;
    const water = Math.exp(-2.4 * dt);
    for (const f of this.figures) {
      f.vx = f.vx * water + down.x * G * dt;
      f.vy = f.vy * water + down.y * G * dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.spin *= Math.exp(-2 * dt);
      f.angle += f.spin * dt + (f.vx / Math.max(1, f.r)) * dt * 0.15;
      // Slowly turn upright when calm.
      f.angle *= Math.exp(-0.8 * dt);
      this.keepInside(f, f.r, 0.35);
      this.keepAboveFloor(f, f.r * 0.92, 0.3);
    }
    for (let i = 0; i < this.figures.length; i++) {
      for (let j = i + 1; j < this.figures.length; j++) {
        const a = this.figures[i];
        const b = this.figures[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const min = a.r + b.r;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min || d2 === 0) continue;
        const d = Math.sqrt(d2);
        const nx = dx / d;
        const ny = dy / d;
        const push = (min - d) / 2;
        a.x -= nx * push; a.y -= ny * push;
        b.x += nx * push; b.y += ny * push;
        const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (rel < 0) {
          const imp = -rel * 0.65;
          a.vx -= nx * imp; a.vy -= ny * imp;
          b.vx += nx * imp; b.vy += ny * imp;
          a.spin -= imp * 0.004; b.spin += imp * 0.004;
        }
      }
    }
    const slow = Math.exp(-1.3 * dt);
    const sink = 30 * s;
    for (const p of this.flakes) {
      if (p.resting) continue;
      p.vx *= slow;
      p.vy *= slow;
      p.x += (p.vx + down.x * sink) * dt;
      p.y += (p.vy + down.y * sink) * dt;
      const hit = this.keepInside(p, p.size + 1, 0.1) || this.keepAboveFloor(p, p.size, 0.1);
      if (hit && Math.hypot(p.vx, p.vy) < 14 * s) {
        // Landed on the "floor" of the globe (the side gravity points to).
        const nx = (p.x - this.cx) / this.R;
        const ny = (p.y - this.cy) / this.R;
        if (nx * down.x + ny * down.y > 0.3 || p.y >= this.floorY - p.size - 0.5) p.resting = true;
      }
    }
  }

  /** The snowy floor inside the glass, just above the wooden base (nothing sinks behind it). */
  private get floorY(): number {
    return this.cy + this.R * 0.7;
  }

  /** Stops a particle at the floor; true if it touched it. */
  private keepAboveFloor(p: { y: number; vx: number; vy: number }, radius: number, bounce: number): boolean {
    const max = this.floorY - radius;
    if (p.y <= max) return false;
    p.y = max;
    if (p.vy > 0) p.vy = -p.vy * bounce;
    p.vx *= 0.96;
    return true;
  }

  /** Keeps a particle inside the glass; true if it touched it. */
  private keepInside(p: { x: number; y: number; vx: number; vy: number }, radius: number, bounce: number): boolean {
    const max = this.R * 0.94 - radius;
    const dx = p.x - this.cx;
    const dy = p.y - this.cy;
    const d = Math.hypot(dx, dy);
    if (d <= max) return false;
    const nx = dx / d;
    const ny = dy / d;
    p.x = this.cx + nx * max;
    p.y = this.cy + ny * max;
    const vn = p.vx * nx + p.vy * ny;
    if (vn > 0) {
      p.vx -= (1 + bounce) * vn * nx;
      p.vy -= (1 + bounce) * vn * ny;
    }
    return true;
  }

  private draw(): void {
    const ctx = this.canvas.getContext('2d')!;
    const dpr = this.canvas.width / this.width;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    const { cx, cy, R } = this;

    // Shadow under the globe.
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.filter = 'blur(10px)';
    ctx.beginPath();
    ctx.ellipse(cx, cy + R * 1.42, R * 0.95, R * 0.12, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Inside the glass: a deep night scene.
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.clip();
    const inside = ctx.createRadialGradient(cx, cy - R * 0.3, R * 0.1, cx, cy, R);
    inside.addColorStop(0, '#2c2550');
    inside.addColorStop(1, '#120f22');
    ctx.fillStyle = inside;
    ctx.fillRect(cx - R, cy - R, R * 2, R * 2);
    // Snow mound at the bottom of the glass.
    ctx.fillStyle = '#eef1fb';
    ctx.beginPath();
    ctx.ellipse(cx, this.floorY + R * 0.12, R * 0.98, R * 0.16, 0, 0, Math.PI * 2);
    ctx.fill();
    this.drawFlakes(ctx, false);
    for (const f of this.figures) {
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.angle);
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 4;
      ctx.drawImage(f.sprite, -f.r, -f.r, f.r * 2, f.r * 2);
      ctx.restore();
    }
    this.drawFlakes(ctx, true);
    ctx.restore();

    // The glass: rim, reflections.
    ctx.save();
    ctx.lineWidth = Math.max(2, R * 0.02);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();
    const shine = ctx.createRadialGradient(cx - R * 0.35, cy - R * 0.45, R * 0.05, cx - R * 0.2, cy - R * 0.25, R * 1.05);
    shine.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
    shine.addColorStop(0.35, 'rgba(255, 255, 255, 0.05)');
    shine.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = shine;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = Math.max(2, R * 0.035);
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.86, Math.PI * 1.08, Math.PI * 1.32);
    ctx.stroke();
    ctx.lineWidth = Math.max(1.5, R * 0.02);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.beginPath();
    ctx.arc(cx, cy, R * 0.86, Math.PI * 1.38, Math.PI * 1.45);
    ctx.stroke();
    ctx.restore();

    this.drawBase(ctx);
  }

  private drawFlakes(ctx: CanvasRenderingContext2D, front: boolean): void {
    ctx.fillStyle = front ? 'rgba(255, 255, 255, 0.95)' : 'rgba(220, 225, 255, 0.6)';
    ctx.beginPath();
    for (const p of this.flakes) {
      if (p.front !== front) continue;
      const size = front ? p.size * 1.15 : p.size * 0.8;
      ctx.moveTo(p.x + size, p.y);
      ctx.arc(p.x, p.y, size, 0, Math.PI * 2);
    }
    ctx.fill();
  }

  private drawBase(ctx: CanvasRenderingContext2D): void {
    const { cx, cy, R } = this;
    const top = cy + R * 0.8;
    const bottom = cy + R * 1.38;
    const topW = R * 0.82;
    const bottomW = R * 1.02;
    const wood = ctx.createLinearGradient(cx - bottomW, 0, cx + bottomW, 0);
    wood.addColorStop(0, '#5b2c4c');
    wood.addColorStop(0.5, '#8a4a74');
    wood.addColorStop(1, '#4a2240');
    ctx.fillStyle = wood;
    ctx.beginPath();
    ctx.moveTo(cx - topW, top);
    ctx.lineTo(cx + topW, top);
    ctx.lineTo(cx + bottomW, bottom);
    ctx.quadraticCurveTo(cx, bottom + R * 0.1, cx - bottomW, bottom);
    ctx.closePath();
    ctx.fill();
    // Gold trim.
    const gold = ctx.createLinearGradient(cx - topW, 0, cx + topW, 0);
    gold.addColorStop(0, '#b8892f');
    gold.addColorStop(0.5, '#f6d77b');
    gold.addColorStop(1, '#a87a26');
    ctx.fillStyle = gold;
    ctx.beginPath();
    ctx.ellipse(cx, top, topW, R * 0.07, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(cx - bottomW * 0.98, bottom - R * 0.05, bottomW * 1.96, R * 0.04);
    if (this.options.baseText) {
      ctx.fillStyle = '#f6d77b';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      let size = R * 0.13;
      ctx.font = `700 ${size}px "Edu NSW ACT Cursive", cursive`;
      while (ctx.measureText(this.options.baseText).width > topW * 1.6 && size > 8) {
        size -= 1;
        ctx.font = `700 ${size}px "Edu NSW ACT Cursive", cursive`;
      }
      ctx.fillText(this.options.baseText, cx, (top + bottom) / 2 + R * 0.02);
    }
  }
}
