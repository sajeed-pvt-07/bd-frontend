import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  PlaneGeometry,
  Points,
  PointsMaterial,
  RepeatWrapping,
  Scene,
  Shape,
  SRGBColorSpace,
  Vector3,
} from 'three';

export interface DrawGift {
  emoji: string;
  name: string;
  image: string | null;
}

export const GIFT_COLORS = ['#e8467c', '#f5a524', '#17b3a3', '#8b5cf6', '#3b82f6', '#ef6c4a', '#10b981', '#ec4899'];

export function giftColor(index: number, count: number): string {
  // Avoid two neighbours with the same colour where a ring of them wraps around.
  if (count % GIFT_COLORS.length === 1 && index === count - 1) return GIFT_COLORS[2];
  return GIFT_COLORS[index % GIFT_COLORS.length];
}

/** Lighter (amount > 0) or darker (< 0) version of a #rrggbb colour. */
export function shade(hex: string, amount: number): string {
  const value = parseInt(hex.slice(1), 16);
  const channel = (shift: number) => {
    const c = (value >> shift) & 255;
    return Math.round(amount > 0 ? c + (255 - c) * amount : c * (1 + amount));
  };
  return `rgb(${channel(16)},${channel(8)},${channel(0)})`;
}

const EMOJI_FONT = '"Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';

function pageFont(): string {
  return getComputedStyle(document.body).fontFamily || 'system-ui, sans-serif';
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

/** Draws a photo cropped to fill the box (like CSS object-fit: cover). */
function cover(ctx: CanvasRenderingContext2D, image: HTMLImageElement, x: number, y: number, w: number, h: number): void {
  const scale = Math.max(w / image.naturalWidth, h / image.naturalHeight);
  const iw = image.naturalWidth * scale;
  const ih = image.naturalHeight * scale;
  ctx.drawImage(image, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
}

/** Wraps a name into at most two lines that fit, shrinking the font if needed. */
function fitLines(ctx: CanvasRenderingContext2D, text: string, width: number, size: number, weight = 800): { lines: string[]; size: number } {
  for (let s = size; s >= size * 0.6; s -= 2) {
    ctx.font = `${weight} ${s}px ${pageFont()}`;
    const words = text.split(/\s+/);
    const lines: string[] = [];
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width <= width || !line) line = next;
      else {
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
    if (lines.length <= 2 && lines.every((l) => ctx.measureText(l).width <= width)) return { lines, size: s };
  }
  ctx.font = `${weight} ${size * 0.6}px ${pageFont()}`;
  return { lines: [text.length > 18 ? text.slice(0, 17) + '…' : text], size: size * 0.6 };
}

export type ArtKind = 'face' | 'badge' | 'label';

const SIZES: Record<ArtKind, [number, number]> = { face: [768, 1080], badge: [256, 256], label: [512, 512] };

/** The site's handwriting font, for names on the cards. */
const SCRIPT_FONT = '"Edu NSW ACT Cursive", cursive';
const GOLD_LIGHT = '#fbe7b0';
const GOLD = '#e2b862';
const GOLD_DARK = '#a8772e';

function goldGradient(ctx: CanvasRenderingContext2D, x0: number, y0: number, x1: number, y1: number): CanvasGradient {
  const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
  gradient.addColorStop(0, GOLD_DARK);
  gradient.addColorStop(0.3, GOLD_LIGHT);
  gradient.addColorStop(0.55, GOLD);
  gradient.addColorStop(0.8, GOLD_LIGHT);
  gradient.addColorStop(1, GOLD_DARK);
  return gradient;
}

/** A four-pointed twinkle. */
function twinkle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.moveTo(x, y - r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.quadraticCurveTo(x, y, x, y + r);
  ctx.quadraticCurveTo(x, y, x - r, y);
  ctx.quadraticCurveTo(x, y, x, y - r);
  ctx.fill();
}

/**
 * The pictures the scenes use for each gift, drawn on canvases: a trading-card face, a round
 * badge (inside a capsule) and a box label. Photos load in the background and the pictures are
 * redrawn as each arrives.
 */
export class GiftArt {
  private readonly photos = new Map<number, HTMLImageElement>();
  private readonly textures = new Map<string, CanvasTexture>();
  private disposed = false;

  constructor(
    private readonly gifts: DrawGift[],
    private readonly anisotropy = 4,
  ) {
    gifts.forEach((gift, i) => {
      if (!gift.image) return;
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.decoding = 'async';
      image.onload = () => {
        if (this.disposed) return;
        this.photos.set(i, image);
        for (const kind of Object.keys(SIZES) as ArtKind[]) {
          const texture = this.textures.get(`${kind}:${i}`);
          if (texture) {
            this.draw(kind, i, texture.image as HTMLCanvasElement);
            texture.needsUpdate = true;
          }
        }
      };
      image.src = gift.image;
    });
    // Names are in the handwriting font: draw again once it's ready.
    document.fonts?.load(`700 64px ${SCRIPT_FONT}`).then(() => {
      if (this.disposed) return;
      this.textures.forEach((texture, key) => {
        const [kind, i] = key.split(':');
        if (kind !== 'face') return;
        this.draw('face', Number(i), texture.image as HTMLCanvasElement);
        texture.needsUpdate = true;
      });
    }, () => undefined);
  }

  get count(): number {
    return this.gifts.length;
  }

  color(index: number): string {
    return giftColor(index, this.gifts.length);
  }

  texture(kind: ArtKind, index: number): CanvasTexture {
    const key = `${kind}:${index}`;
    let texture = this.textures.get(key);
    if (!texture) {
      const [w, h] = SIZES[kind];
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      this.draw(kind, index, canvas);
      texture = new CanvasTexture(canvas);
      texture.colorSpace = SRGBColorSpace;
      texture.anisotropy = this.anisotropy;
      this.textures.set(key, texture);
    }
    return texture;
  }

  dispose(): void {
    this.disposed = true;
    this.textures.forEach((texture) => texture.dispose());
    this.textures.clear();
  }

  private draw(kind: ArtKind, index: number, canvas: HTMLCanvasElement): void {
    const ctx = canvas.getContext('2d')!;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (kind === 'face') this.drawFace(ctx, index);
    else if (kind === 'badge') this.drawBadge(ctx, index);
    else this.drawLabel(ctx, index);
  }

  /**
   * A premium collectible: a deep-tinted card body with the gift's photo set inside a gold-framed
   * window (it never touches the card's edge), and the name in handwriting on the panel below.
   */
  private drawFace(ctx: CanvasRenderingContext2D, index: number): void {
    const gift = this.gifts[index];
    const color = this.color(index);
    const [w, h] = SIZES.face;
    const k = w / 512;

    // Card body: a deep tint of the gift's colour, lighter in the middle, with a fine weave.
    ctx.save();
    roundRect(ctx, 0, 0, w, h, 40 * k);
    ctx.clip();
    const body = ctx.createRadialGradient(w / 2, h * 0.45, 0, w / 2, h * 0.5, h * 0.75);
    body.addColorStop(0, shade(color, -0.55));
    body.addColorStop(1, shade(color, -0.86));
    ctx.fillStyle = body;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(255,230,170,0.05)';
    ctx.lineWidth = 1.2 * k;
    for (let d = -h; d < w + h; d += 14 * k) {
      ctx.beginPath();
      ctx.moveTo(d, 0);
      ctx.lineTo(d - h, h);
      ctx.moveTo(d - h, 0);
      ctx.lineTo(d, h);
      ctx.stroke();
    }
    ctx.restore();

    // Outer gold border on the body.
    const inset = 14 * k;
    ctx.strokeStyle = goldGradient(ctx, 0, 0, w, h);
    ctx.lineWidth = 3 * k;
    roundRect(ctx, inset, inset, w - inset * 2, h - inset * 2, 28 * k);
    ctx.stroke();

    // The photo window, well inside the card.
    const wx = 40 * k;
    const wy = 40 * k;
    const ww = w - wx * 2;
    const wh = h * 0.7;
    const wr = 18 * k;
    ctx.save();
    roundRect(ctx, wx, wy, ww, wh, wr);
    ctx.clip();
    const photo = this.photos.get(index);
    if (photo) {
      ctx.fillStyle = '#f4efe8';
      ctx.fillRect(wx, wy, ww, wh);
      cover(ctx, photo, wx, wy, ww, wh);
    } else {
      const field = ctx.createRadialGradient(w / 2, wy + wh / 2, 0, w / 2, wy + wh / 2, wh * 0.7);
      field.addColorStop(0, shade(color, 0.55));
      field.addColorStop(1, shade(color, -0.15));
      ctx.fillStyle = field;
      ctx.fillRect(wx, wy, ww, wh);
      ctx.font = `${190 * k}px ${EMOJI_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(gift.emoji || '🎁', w / 2, wy + wh / 2);
    }
    // Inner shadow so the photo sits behind the frame.
    const shadow = ctx.createRadialGradient(w / 2, wy + wh / 2, wh * 0.35, w / 2, wy + wh / 2, wh * 0.75);
    shadow.addColorStop(0, 'rgba(0,0,0,0)');
    shadow.addColorStop(1, 'rgba(10,4,20,0.35)');
    ctx.fillStyle = shadow;
    ctx.fillRect(wx, wy, ww, wh);
    ctx.restore();

    // Gold frame around the window: a thick bevelled band plus a fine inner line.
    ctx.strokeStyle = goldGradient(ctx, wx, wy, wx + ww, wy + wh);
    ctx.lineWidth = 7 * k;
    roundRect(ctx, wx, wy, ww, wh, wr);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(80,50,10,0.6)';
    ctx.lineWidth = 1.5 * k;
    roundRect(ctx, wx + 4.5 * k, wy + 4.5 * k, ww - 9 * k, wh - 9 * k, wr - 4 * k);
    ctx.stroke();

    // Twinkles in the card's corners (outside the window).
    ctx.fillStyle = goldGradient(ctx, 0, 0, w, h);
    for (const [x, y] of [[w - 27 * k, h - 27 * k], [27 * k, h - 27 * k]]) twinkle(ctx, x, y, 8 * k);

    // Divider with a diamond, then the name in handwriting.
    const dividerY = h * 0.8;
    ctx.strokeStyle = goldGradient(ctx, w * 0.3, 0, w * 0.7, 0);
    ctx.lineWidth = 1.5 * k;
    ctx.beginPath();
    ctx.moveTo(w * 0.3, dividerY);
    ctx.lineTo(w * 0.46, dividerY);
    ctx.moveTo(w * 0.54, dividerY);
    ctx.lineTo(w * 0.7, dividerY);
    ctx.stroke();
    ctx.fillStyle = GOLD;
    ctx.beginPath();
    ctx.moveTo(w / 2, dividerY - 8 * k);
    ctx.lineTo(w / 2 + 8 * k, dividerY);
    ctx.lineTo(w / 2, dividerY + 8 * k);
    ctx.lineTo(w / 2 - 8 * k, dividerY);
    ctx.closePath();
    ctx.fill();

    const font = (size: number) => `700 ${size}px ${SCRIPT_FONT}`;
    let size = 62 * k;
    ctx.font = font(size);
    const maxWidth = w - 110 * k;
    let lines = [gift.name];
    if (ctx.measureText(gift.name).width > maxWidth) {
      const words = gift.name.split(/\s+/);
      const split = Math.ceil(words.length / 2);
      lines = words.length > 1 ? [words.slice(0, split).join(' '), words.slice(split).join(' ')] : [gift.name];
      size = 50 * k;
      ctx.font = font(size);
      while (size > 30 * k && lines.some((line) => ctx.measureText(line).width > maxWidth)) {
        size -= 2 * k;
        ctx.font = font(size);
      }
    }
    ctx.fillStyle = '#fff8ec';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = 10 * k;
    const middle = h * 0.885;
    lines.forEach((line, i) => ctx.fillText(line, w / 2, middle + (i - (lines.length - 1) / 2) * size * 1.12));
    ctx.shadowBlur = 0;
  }

  /** A round photo with a white ring (seen through a capsule). */
  private drawBadge(ctx: CanvasRenderingContext2D, index: number): void {
    const gift = this.gifts[index];
    const s = SIZES.badge[0];
    const c = s / 2;
    ctx.beginPath();
    ctx.arc(c, c, c - 2, 0, Math.PI * 2);
    ctx.fillStyle = '#fff8ec';
    ctx.fill();
    const photo = this.photos.get(index);
    ctx.save();
    ctx.beginPath();
    ctx.arc(c, c, c - 16, 0, Math.PI * 2);
    ctx.clip();
    if (photo) cover(ctx, photo, 16, 16, s - 32, s - 32);
    else {
      ctx.fillStyle = shade(this.color(index), 0.7);
      ctx.fillRect(0, 0, s, s);
      ctx.font = `${s * 0.5}px ${EMOJI_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(gift.emoji || '🎁', c, c + 8);
    }
    ctx.restore();
  }

  /** The front of a gift box: its colour with the photo in a rounded window and the name. */
  private drawLabel(ctx: CanvasRenderingContext2D, index: number): void {
    const gift = this.gifts[index];
    const color = this.color(index);
    const s = SIZES.label[0];
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, s, s);
    const gradient = ctx.createLinearGradient(0, 0, 0, s);
    gradient.addColorStop(0, 'rgba(255,255,255,0.18)');
    gradient.addColorStop(1, 'rgba(0,0,0,0.18)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, s, s);
    const m = 56;
    roundRect(ctx, m - 10, m - 26, s - 2 * m + 20, s - 2 * m + 20, 30);
    ctx.fillStyle = '#fff8ec';
    ctx.fill();
    const photo = this.photos.get(index);
    ctx.save();
    roundRect(ctx, m, m - 16, s - 2 * m, s - 2 * m - 60, 22);
    ctx.clip();
    if (photo) cover(ctx, photo, m, m - 16, s - 2 * m, s - 2 * m - 60);
    else {
      ctx.fillStyle = shade(color, 0.7);
      ctx.fillRect(0, 0, s, s);
      ctx.font = `${s * 0.36}px ${EMOJI_FONT}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(gift.emoji || '🎁', s / 2, s / 2 - 40);
    }
    ctx.restore();
    const { lines } = fitLines(ctx, gift.name, s - 2 * m - 10, 40);
    ctx.fillStyle = '#3a1238';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(lines.length > 1 ? lines[0] + '…' : lines[0], s / 2, s - m - 12);
  }
}

/**
 * The back of every card: deep purple, gold frame, a diamond lattice and, in the middle, her DP in
 * a gold medallion (a question mark until it loads, or if there's none).
 */
export function cardBackTexture(medallion: string | null = null): CanvasTexture {
  const [w, h] = SIZES.face;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  drawCardBack(canvas.getContext('2d')!, w, h, null);
  if (medallion) {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      drawCardBack(canvas.getContext('2d')!, w, h, image);
      texture.needsUpdate = true;
    };
    image.src = medallion;
  }
  return texture;
}

function drawCardBack(ctx: CanvasRenderingContext2D, w: number, h: number, photo: HTMLImageElement | null): void {
  const k = w / 512;
  const c = { x: w / 2, y: h / 2 };
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  roundRect(ctx, 0, 0, w, h, 40 * k);
  ctx.clip();
  // Midnight plum, lighter in the middle.
  const base = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, h * 0.62);
  base.addColorStop(0, '#4a2373');
  base.addColorStop(0.55, '#26113f');
  base.addColorStop(1, '#130821');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, w, h);
  // A fine sunburst from the middle.
  ctx.strokeStyle = 'rgba(242,207,126,0.13)';
  ctx.lineWidth = 1.4 * k;
  for (let i = 0; i < 72; i++) {
    const a = (i / 72) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(c.x + Math.cos(a) * 150 * k, c.y + Math.sin(a) * 150 * k);
    ctx.lineTo(c.x + Math.cos(a) * h, c.y + Math.sin(a) * h);
    ctx.stroke();
  }
  ctx.restore();

  // Double gold border and art-deco fans in the corners.
  const inset = 18 * k;
  ctx.strokeStyle = goldGradient(ctx, 0, 0, w, h);
  ctx.lineWidth = 3 * k;
  roundRect(ctx, inset, inset, w - inset * 2, h - inset * 2, 26 * k);
  ctx.stroke();
  ctx.lineWidth = 1.2 * k;
  roundRect(ctx, inset + 9 * k, inset + 9 * k, w - (inset + 9 * k) * 2, h - (inset + 9 * k) * 2, 19 * k);
  ctx.stroke();
  const corners: [number, number, number][] = [
    [inset + 9 * k, inset + 9 * k, 0],
    [w - inset - 9 * k, inset + 9 * k, Math.PI / 2],
    [w - inset - 9 * k, h - inset - 9 * k, Math.PI],
    [inset + 9 * k, h - inset - 9 * k, (Math.PI * 3) / 2],
  ];
  for (const [x, y, turn] of corners) {
    for (const r of [34, 52, 70]) {
      ctx.beginPath();
      ctx.arc(x, y, r * k, turn, turn + Math.PI / 2);
      ctx.stroke();
    }
  }
  // Twinkles top and bottom.
  ctx.fillStyle = goldGradient(ctx, 0, 0, w, h);
  twinkle(ctx, c.x, inset + 60 * k, 16 * k);
  twinkle(ctx, c.x, h - inset - 60 * k, 16 * k);
  twinkle(ctx, c.x - 40 * k, inset + 70 * k, 7 * k);
  twinkle(ctx, c.x + 40 * k, inset + 70 * k, 7 * k);
  twinkle(ctx, c.x - 40 * k, h - inset - 70 * k, 7 * k);
  twinkle(ctx, c.x + 40 * k, h - inset - 70 * k, 7 * k);

  // The medallion: her DP in gold rings (a twinkle if there's none).
  const r = 112 * k;
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 24 * k;
  ctx.beginPath();
  ctx.arc(c.x, c.y, r + 16 * k, 0, Math.PI * 2);
  ctx.fillStyle = goldGradient(ctx, c.x - r, c.y - r, c.x + r, c.y + r);
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(c.x, c.y, r + 6 * k, 0, Math.PI * 2);
  ctx.fillStyle = '#1d0d30';
  ctx.fill();
  ctx.strokeStyle = goldGradient(ctx, c.x - r, c.y - r, c.x + r, c.y + r);
  ctx.lineWidth = 1.5 * k;
  ctx.beginPath();
  ctx.arc(c.x, c.y, r + 30 * k, 0, Math.PI * 2);
  ctx.stroke();
  ctx.save();
  ctx.beginPath();
  ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
  ctx.clip();
  if (photo) cover(ctx, photo, c.x - r, c.y - r, r * 2, r * 2);
  else {
    ctx.fillStyle = goldGradient(ctx, c.x - r, c.y - r, c.x + r, c.y + r);
    twinkle(ctx, c.x, c.y, r * 0.6);
  }
  ctx.restore();
}

function star(ctx: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const radius = i % 2 ? r * 0.42 : r;
    const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
    ctx.lineTo(x + Math.cos(a) * radius, y + Math.sin(a) * radius);
  }
  ctx.closePath();
  ctx.fill();
}

function textureOf(canvas: HTMLCanvasElement): CanvasTexture {
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** A diagonal rainbow band (mostly see-through) to sweep over cards like holo foil. */
export function sheenTexture(): CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const gradient = ctx.createLinearGradient(0, size, size, 0);
  const stops: [number, string][] = [
    [0.36, 'rgba(255,255,255,0)'],
    [0.42, 'rgba(255,140,210,0.45)'],
    [0.47, 'rgba(255,230,160,0.6)'],
    [0.5, 'rgba(255,255,255,0.7)'],
    [0.53, 'rgba(150,235,255,0.6)'],
    [0.58, 'rgba(180,150,255,0.45)'],
    [0.64, 'rgba(255,255,255,0)'],
  ];
  stops.forEach(([at, color]) => gradient.addColorStop(at, color));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, size, size);
  const texture = textureOf(canvas);
  texture.wrapS = RepeatWrapping;
  texture.repeat.set(0.5, 1);
  return texture;
}

/** Soft golden light rays for behind the revealed card. */
export function raysTexture(): CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;
  const rays = 18;
  for (let i = 0; i < rays; i++) {
    const a = (i / rays) * Math.PI * 2;
    const width = (Math.PI / rays) * (i % 2 ? 0.45 : 0.8);
    const gradient = ctx.createRadialGradient(c, c, 0, c, c, c);
    gradient.addColorStop(0, 'rgba(255,236,170,0.9)');
    gradient.addColorStop(0.5, 'rgba(255,200,120,0.35)');
    gradient.addColorStop(1, 'rgba(255,170,220,0)');
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(c, c);
    ctx.arc(c, c, c, a - width / 2, a + width / 2);
    ctx.closePath();
    ctx.fill();
  }
  const glow = ctx.createRadialGradient(c, c, 0, c, c, c * 0.45);
  glow.addColorStop(0, 'rgba(255,245,210,0.9)');
  glow.addColorStop(1, 'rgba(255,220,160,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);
  return textureOf(canvas);
}

/** A thin gold magic circle: rings, a star, tick marks and dots. */
export function magicCircleTexture(): CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;
  ctx.strokeStyle = 'rgba(242,207,126,0.9)';
  ctx.fillStyle = 'rgba(242,207,126,0.9)';
  for (const [r, width] of [[495, 4], [470, 2], [360, 3], [345, 1.5], [200, 2]] as [number, number][]) {
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Tick marks between the outer rings.
  ctx.lineWidth = 2;
  for (let i = 0; i < 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    const inner = i % 4 ? 478 : 462;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(a) * inner, c + Math.sin(a) * inner);
    ctx.lineTo(c + Math.cos(a) * 490, c + Math.sin(a) * 490);
    ctx.stroke();
  }
  // Dots and small stars around the middle ring.
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const x = c + Math.cos(a) * 412;
    const y = c + Math.sin(a) * 412;
    if (i % 3 === 0) star(ctx, x, y, 18);
    else {
      ctx.beginPath();
      ctx.arc(x, y, 6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Two overlapping triangles (a six-point star) inside.
  ctx.lineWidth = 2.5;
  for (const offset of [0, Math.PI]) {
    ctx.beginPath();
    for (let i = 0; i <= 3; i++) {
      const a = offset + (i / 3) * Math.PI * 2 - Math.PI / 2;
      const x = c + Math.cos(a) * 345;
      const y = c + Math.sin(a) * 345;
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    }
    ctx.stroke();
  }
  return textureOf(canvas);
}

export const CARD = { width: 0.62, height: 0.62 * (720 / 512), depth: 0.014 };

/**
 * A playing-card sized card with a holographic sheen: front (a gift) and back, with a gold edge.
 * Rotation y = 0 shows the front.
 */
export function buildCard(
  front: CanvasTexture,
  back: CanvasTexture,
  sheen: CanvasTexture | null = null,
): { group: Group; front: MeshBasicMaterial; back: MeshBasicMaterial; sheens: MeshBasicMaterial[] } {
  const group = new Group();
  const shape = roundedShape(CARD.width - 0.006, CARD.height - 0.006, 0.05);
  const edge = new Mesh(
    new ExtrudeGeometry(shape, { depth: CARD.depth, bevelEnabled: false, curveSegments: 6 }),
    new MeshPhysicalMaterial({ color: '#e7b453', metalness: 1, roughness: 0.25 }),
  );
  edge.position.z = -CARD.depth / 2;
  const plane = new PlaneGeometry(CARD.width, CARD.height);
  // Printed art: shown in its true colours (the foil band and gold edge bring the shine).
  const printed = { transparent: true, alphaTest: 0.5, toneMapped: false };
  const frontMaterial = new MeshBasicMaterial({ map: front, ...printed });
  const backMaterial = new MeshBasicMaterial({ map: back, ...printed });
  const frontMesh = new Mesh(plane, frontMaterial);
  frontMesh.position.z = CARD.depth / 2 + 0.001;
  const backMesh = new Mesh(plane, backMaterial);
  backMesh.position.z = -CARD.depth / 2 - 0.001;
  backMesh.rotation.y = Math.PI;
  group.add(edge, frontMesh, backMesh);
  // Holo foil: a rainbow band that sweeps across both faces (inset so it stays inside the corners).
  const sheens: MeshBasicMaterial[] = [];
  if (sheen) {
    const overlay = new PlaneGeometry(CARD.width - 0.06, CARD.height - 0.06);
    for (const side of [1, -1]) {
      const map = sheen.clone();
      map.needsUpdate = true;
      const material = new MeshBasicMaterial({ map, transparent: true, opacity: 0.2, blending: AdditiveBlending, depthWrite: false });
      const mesh = new Mesh(overlay, material);
      mesh.position.z = side * (CARD.depth / 2 + 0.003);
      if (side < 0) mesh.rotation.y = Math.PI;
      group.add(mesh);
      sheens.push(material);
    }
  }
  return { group, front: frontMaterial, back: backMaterial, sheens };
}

/** A rectangle with rounded corners, centred on the origin. */
export function roundedShape(w: number, h: number, r: number): Shape {
  const shape = new Shape();
  const x = -w / 2;
  const y = -h / 2;
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + h - r);
  shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  shape.lineTo(x + r, y + h);
  shape.quadraticCurveTo(x, y + h, x, y + h - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  return shape;
}

/** Bursts of glitter for the big moments. */
export class Sparkles {
  private readonly bursts: { points: Points; velocities: Float32Array; age: number }[] = [];
  private readonly texture: CanvasTexture;

  constructor(private readonly scene: Scene) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d')!;
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.25, 'rgba(255,236,170,0.9)');
    gradient.addColorStop(1, 'rgba(255,200,120,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
    this.texture = new CanvasTexture(canvas);
  }

  burst(at: Vector3, count = 90, speed = 2.2): void {
    const positions = new Float32Array(count * 3);
    const velocities = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      positions.set([at.x, at.y, at.z], i * 3);
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(Math.random() * 2 - 1);
      const v = speed * (0.4 + Math.random() * 0.6);
      velocities.set([Math.sin(phi) * Math.cos(theta) * v, Math.sin(phi) * Math.sin(theta) * v + 0.6, Math.cos(phi) * v * 0.6], i * 3);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    const points = new Points(
      geometry,
      new PointsMaterial({ map: this.texture, size: 0.09, transparent: true, depthWrite: false, blending: AdditiveBlending, color: '#fff1c4' }),
    );
    points.renderOrder = 10;
    this.scene.add(points);
    this.bursts.push({ points, velocities, age: 0 });
  }

  update(dt: number): void {
    for (const burst of [...this.bursts]) {
      burst.age += dt;
      const position = burst.points.geometry.getAttribute('position') as BufferAttribute;
      const array = position.array as Float32Array;
      for (let i = 0; i < array.length; i += 3) {
        burst.velocities[i + 1] -= 2.4 * dt;
        burst.velocities[i] *= 0.985;
        burst.velocities[i + 2] *= 0.985;
        array[i] += burst.velocities[i] * dt;
        array[i + 1] += burst.velocities[i + 1] * dt;
        array[i + 2] += burst.velocities[i + 2] * dt;
      }
      position.needsUpdate = true;
      const material = burst.points.material as PointsMaterial;
      material.opacity = Math.max(0, 1 - burst.age / 1.6);
      if (burst.age > 1.6) {
        this.scene.remove(burst.points);
        burst.points.geometry.dispose();
        material.dispose();
        this.bursts.splice(this.bursts.indexOf(burst), 1);
      }
    }
  }

  dispose(): void {
    this.bursts.forEach((burst) => {
      burst.points.geometry.dispose();
      (burst.points.material as PointsMaterial).dispose();
    });
    this.texture.dispose();
  }
}
