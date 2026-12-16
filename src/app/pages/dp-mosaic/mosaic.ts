/**
 * The "25" mosaic: hundreds of DP tiles fly in and settle into the shape of a word (25),
 * then she can pinch / scroll to zoom in and see every tile is one of her DPs.
 * Plain 2D canvas, drawn only while something moves.
 */
export interface MosaicTile {
  /** Grid position (world units: one tile = 1). */
  x: number;
  y: number;
  /** Which DP. */
  dp: number;
  fromX: number;
  fromY: number;
  fromAngle: number;
  delay: number;
}

const DURATION = 1150;
const GAP = 0.12;

/** Grid cells inside the text's shape, about `target` of them. */
export function buildTiles(text: string, target: number, dpCount: number, random = Math.random): { tiles: MosaicTile[]; cols: number; rows: number } {
  const mask = document.createElement('canvas');
  mask.width = 600;
  mask.height = 360;
  const ctx = mask.getContext('2d', { willReadFrequently: true })!;
  let size = 330;
  ctx.font = `900 ${size}px Inter, Arial, sans-serif`;
  while (ctx.measureText(text).width > 570 && size > 40) {
    size -= 10;
    ctx.font = `900 ${size}px Inter, Arial, sans-serif`;
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 300, 190);
  const data = ctx.getImageData(0, 0, 600, 360).data;
  let filled = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] > 128) filled++;
  const cell = Math.max(4, Math.sqrt(filled / target));
  const inside = (x: number, y: number) => {
    const px = Math.round(x);
    const py = Math.round(y);
    return px >= 0 && py >= 0 && px < 600 && py < 360 && data[(py * 600 + px) * 4 + 3] > 128;
  };
  const cells: { c: number; r: number }[] = [];
  for (let r = 0; r * cell < 360; r++) {
    for (let c = 0; c * cell < 600; c++) {
      const cx = c * cell + cell / 2;
      const cy = r * cell + cell / 2;
      // Count the cell if most of it is inside the letters.
      const hits = [[0, 0], [-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]].filter(([dx, dy]) => inside(cx + dx * cell, cy + dy * cell)).length;
      if (hits >= 3) cells.push({ c, r });
    }
  }
  const minC = Math.min(...cells.map((t) => t.c));
  const minR = Math.min(...cells.map((t) => t.r));
  const cols = Math.max(...cells.map((t) => t.c)) - minC + 1;
  const rows = Math.max(...cells.map((t) => t.r)) - minR + 1;
  const tiles = cells.map(({ c, r }) => {
    const x = c - minC;
    const y = r - minR;
    // Neighbours get different DPs.
    const dp = dpCount ? (x * 3 + y * 7 + ((x * y) % 5)) % dpCount : 0;
    const angle = random() * Math.PI * 2;
    const far = Math.max(cols, rows) * (0.9 + random() * 0.8);
    return {
      x,
      y,
      dp,
      fromX: cols / 2 + Math.cos(angle) * far,
      fromY: rows / 2 + Math.sin(angle) * far,
      fromAngle: (random() - 0.5) * Math.PI * 3,
      // Settles roughly left to right, with some scatter.
      delay: (x / cols) * 700 + random() * 650,
    };
  });
  return { tiles, cols, rows };
}

function easeOutBack(t: number): number {
  const c1 = 1.5;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

export class MosaicView {
  private tiles: MosaicTile[] = [];
  private cols = 1;
  private rows = 1;
  private start = 0;
  private done = false;
  private frame = 0;
  private scale = 1;
  private minScale = 1;
  private tx = 0;
  private ty = 0;
  private width = 0;
  private height = 0;
  private readonly pointers = new Map<number, { x: number; y: number }>();
  private pinch: { dist: number; scale: number; wx: number; wy: number } | null = null;
  private drag: { x: number; y: number; tx: number; ty: number; moved: boolean } | null = null;
  private lastTap = 0;
  private zoomAnim: { from: [number, number, number]; to: [number, number, number]; start: number } | null = null;
  private readonly resizeObserver: ResizeObserver;
  private readonly cleanup: (() => void)[] = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly sprites: HTMLCanvasElement[][],
    private readonly text: string,
    private readonly events: { assembled: () => void; zoomed: (zoomed: boolean) => void; tapTile: (dp: number | null) => void },
    private readonly reducedMotion: boolean,
  ) {
    this.resizeObserver = new ResizeObserver(() => this.layout(false));
    this.resizeObserver.observe(canvas);
    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      canvas.addEventListener(type, fn as EventListener, opts);
      this.cleanup.push(() => canvas.removeEventListener(type, fn as EventListener));
    };
    on('pointerdown', (e) => this.onDown(e));
    on('pointermove', (e) => this.onMove(e));
    on('pointerup', (e) => this.onUp(e));
    on('pointercancel', (e) => this.onUp(e));
    on('wheel', (e) => this.onWheel(e), { passive: false });
    this.layout(true);
  }

  zoomed(): boolean {
    return this.scale > this.minScale * 1.05;
  }

  resetZoom(): void {
    this.animateTo(this.minScale, (this.width - this.cols * this.minScale) / 2, (this.height - this.rows * this.minScale) / 2);
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.cleanup.forEach((fn) => fn());
  }

  private layout(first: boolean): void {
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const dpr = Math.min(2, devicePixelRatio || 1);
    this.width = rect.width;
    this.height = rect.height;
    this.canvas.width = Math.round(rect.width * dpr);
    this.canvas.height = Math.round(rect.height * dpr);
    if (first || !this.tiles.length) {
      const target = rect.width < 600 ? 240 : 380;
      const built = buildTiles(this.text, target, this.sprites.length);
      this.tiles = built.tiles;
      this.cols = built.cols;
      this.rows = built.rows;
      this.start = performance.now() + (this.reducedMotion ? -10_000 : 250);
      this.done = false;
    }
    const wasMin = !this.zoomed();
    this.minScale = Math.min((this.width * 0.94) / this.cols, (this.height * 0.9) / this.rows);
    if (first || wasMin) {
      this.scale = this.minScale;
      this.tx = (this.width - this.cols * this.scale) / 2;
      this.ty = (this.height - this.rows * this.scale) / 2;
    }
    this.request();
  }

  private request(): void {
    if (!this.frame) this.frame = requestAnimationFrame((t) => this.draw(t));
  }

  private draw(now: number): void {
    this.frame = 0;
    const dpr = this.canvas.width / this.width;
    const ctx = this.canvas.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);
    if (this.zoomAnim) {
      const t = Math.min(1, (now - this.zoomAnim.start) / 380);
      const e = 1 - Math.pow(1 - t, 3);
      const [s0, x0, y0] = this.zoomAnim.from;
      const [s1, x1, y1] = this.zoomAnim.to;
      this.scale = s0 + (s1 - s0) * e;
      this.tx = x0 + (x1 - x0) * e;
      this.ty = y0 + (y1 - y0) * e;
      if (t >= 1) {
        this.zoomAnim = null;
        this.events.zoomed(this.zoomed());
      }
    }
    const size = this.scale * (1 - GAP);
    const pick = size > 48 ? 1 : 0;
    let animating = !!this.zoomAnim;
    let settled = 0;
    for (const tile of this.tiles) {
      const t = Math.min(1, Math.max(0, (now - this.start - tile.delay) / DURATION));
      if (t < 1) animating = true;
      else settled++;
      if (t <= 0) continue;
      const e = easeOutBack(t);
      const wx = tile.fromX + (tile.x - tile.fromX) * e;
      const wy = tile.fromY + (tile.y - tile.fromY) * e;
      const sx = this.tx + (wx + GAP / 2) * this.scale;
      const sy = this.ty + (wy + GAP / 2) * this.scale;
      if (sx > this.width || sy > this.height || sx + size < 0 || sy + size < 0) continue;
      const sprite = this.sprites[tile.dp]?.[pick];
      ctx.globalAlpha = Math.min(1, t * 3);
      if (t < 1) {
        const angle = tile.fromAngle * (1 - t);
        ctx.save();
        ctx.translate(sx + size / 2, sy + size / 2);
        ctx.rotate(angle);
        if (sprite) ctx.drawImage(sprite, -size / 2, -size / 2, size, size);
        ctx.restore();
      } else if (sprite) {
        ctx.drawImage(sprite, sx, sy, size, size);
      }
    }
    ctx.globalAlpha = 1;
    if (settled === this.tiles.length && !this.done) {
      this.done = true;
      this.events.assembled();
    }
    if (animating) this.request();
  }

  // ---- gestures ----

  private onDown(e: PointerEvent): void {
    this.canvas.setPointerCapture(e.pointerId);
    this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      this.pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale: this.scale, wx: (mx - this.tx) / this.scale, wy: (my - this.ty) / this.scale };
      this.drag = null;
    } else if (this.pointers.size === 1) {
      this.drag = { x: e.offsetX, y: e.offsetY, tx: this.tx, ty: this.ty, moved: false };
    }
  }

  private onMove(e: PointerEvent): void {
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
    if (this.pinch && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const scale = this.clampScale(this.pinch.scale * (Math.hypot(a.x - b.x, a.y - b.y) / this.pinch.dist));
      this.scale = scale;
      this.tx = mx - this.pinch.wx * scale;
      this.ty = my - this.pinch.wy * scale;
      this.clampPan();
      this.request();
    } else if (this.drag) {
      const dx = e.offsetX - this.drag.x;
      const dy = e.offsetY - this.drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 6) this.drag.moved = true;
      if (this.zoomed()) {
        this.tx = this.drag.tx + dx;
        this.ty = this.drag.ty + dy;
        this.clampPan();
        this.request();
      }
    }
  }

  private onUp(e: PointerEvent): void {
    const wasDrag = this.drag;
    this.pointers.delete(e.pointerId);
    if (this.pointers.size < 2 && this.pinch) {
      this.pinch = null;
      this.events.zoomed(this.zoomed());
      return;
    }
    if (wasDrag && !wasDrag.moved && e.type === 'pointerup') {
      const now = performance.now();
      if (now - this.lastTap < 300) {
        // Double tap: zoom in there (or back out).
        this.lastTap = 0;
        if (this.zoomed()) this.resetZoom();
        else this.zoomAt(e.offsetX, e.offsetY, this.minScale * 4);
      } else {
        this.lastTap = now;
        if (this.zoomed()) this.events.tapTile(this.tileAt(e.offsetX, e.offsetY));
      }
    }
    this.drag = null;
  }

  private onWheel(e: WheelEvent): void {
    e.preventDefault();
    const scale = this.clampScale(this.scale * Math.exp(-e.deltaY * 0.0022));
    const wx = (e.offsetX - this.tx) / this.scale;
    const wy = (e.offsetY - this.ty) / this.scale;
    this.scale = scale;
    this.tx = e.offsetX - wx * scale;
    this.ty = e.offsetY - wy * scale;
    this.clampPan();
    this.request();
    this.events.zoomed(this.zoomed());
  }

  private zoomAt(x: number, y: number, scale: number): void {
    const s = this.clampScale(scale);
    const wx = (x - this.tx) / this.scale;
    const wy = (y - this.ty) / this.scale;
    const saved = [this.scale, this.tx, this.ty] as [number, number, number];
    this.scale = s;
    this.tx = this.width / 2 - wx * s;
    this.ty = this.height / 2 - wy * s;
    this.clampPan();
    const target = [this.scale, this.tx, this.ty] as [number, number, number];
    [this.scale, this.tx, this.ty] = saved;
    this.animateTo(...target);
  }

  private animateTo(scale: number, tx: number, ty: number): void {
    this.zoomAnim = { from: [this.scale, this.tx, this.ty], to: [scale, tx, ty], start: performance.now() };
    this.request();
  }

  private tileAt(x: number, y: number): number | null {
    const wx = (x - this.tx) / this.scale;
    const wy = (y - this.ty) / this.scale;
    const tile = this.tiles.find((t) => wx >= t.x && wx < t.x + 1 && wy >= t.y && wy < t.y + 1);
    return tile ? tile.dp : null;
  }

  private clampScale(scale: number): number {
    return Math.min(this.minScale * 14, Math.max(this.minScale, scale));
  }

  private clampPan(): void {
    const w = this.cols * this.scale;
    const h = this.rows * this.scale;
    const pad = 40;
    this.tx = w + pad * 2 < this.width ? (this.width - w) / 2 : Math.min(pad, Math.max(this.width - w - pad, this.tx));
    this.ty = h + pad * 2 < this.height ? (this.height - h) / 2 : Math.min(pad, Math.max(this.height - h - pad, this.ty));
  }
}
