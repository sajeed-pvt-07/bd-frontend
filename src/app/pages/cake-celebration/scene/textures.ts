import { CanvasTexture, RepeatWrapping, SRGBColorSpace, Texture } from 'three';
import { noise3, seededRandom } from './math';

/** Cake proportions shared by the model and the cut-face texture. */
export const CAKE = {
  radius: 1,
  height: 1,
  /** Thickness of the buttercream on the side and on top. */
  sideFrosting: 0.05,
  topFrosting: 0.06,
  /** Sponge / filling bands from the bottom up, as fractions of the height. */
  layers: [
    { kind: 'sponge', from: 0, to: 0.28 },
    { kind: 'filling', from: 0.28, to: 0.34 },
    { kind: 'sponge', from: 0.34, to: 0.61 },
    { kind: 'filling', from: 0.61, to: 0.67 },
    { kind: 'sponge', from: 0.67, to: 0.94 },
  ],
} as const;

/** Chocolate buttercream, as seen in the cut. Matches the frosting material in cake-model.ts. */
const FROSTING = '#7a4a34';

function canvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const element = document.createElement('canvas');
  element.width = size;
  element.height = size;
  return [element, element.getContext('2d')!];
}

function colorTexture(source: HTMLCanvasElement): CanvasTexture {
  const texture = new CanvasTexture(source);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

/**
 * The inside of the cake as seen on a cut: chocolate sponge with crumb, chocolate cream and
 * raspberry-jam fillings, and the chocolate buttercream coat. u runs from the centre (0) to the outside (1), v from the
 * bottom (0) to the top (1).
 */
export function cutFaceTextures(): { map: Texture; bump: Texture } {
  const size = 512;
  const [colorCanvas, color] = canvas(size);
  const [bumpCanvas, bump] = canvas(size);
  const random = seededRandom(25);
  const py = (v: number) => (1 - v) * size;
  const frostingStart = (1 - CAKE.sideFrosting / CAKE.radius) * size;
  const spongeTop = 1 - CAKE.topFrosting / CAKE.height;

  bump.fillStyle = '#808080';
  bump.fillRect(0, 0, size, size);

  for (const layer of CAKE.layers) {
    const top = py(layer.to), bottom = py(layer.from), height = bottom - top;
    if (layer.kind === 'sponge') {
      const gradient = color.createLinearGradient(0, top, 0, bottom);
      gradient.addColorStop(0, '#62392a');
      gradient.addColorStop(0.5, '#5a3324');
      gradient.addColorStop(1, '#4c2a1d');
      color.fillStyle = gradient;
      color.fillRect(0, top, size, height);
      // Baked edge at the bottom of each sponge layer.
      color.fillStyle = 'rgba(38, 18, 10, 0.6)';
      color.fillRect(0, bottom - 3, size, 3);
      // Air pockets: a few bigger soft holes with a lit rim, then fine crumb.
      const pocket = (count: number, minR: number, maxR: number, alpha: number) => {
        for (let i = 0; i < count; i++) {
          const x = random() * size, y = top + 4 + random() * (height - 8);
          const r = minR + Math.pow(random(), 2) * (maxR - minR);
          const stretch = 1 + random() * 0.8, tilt = (random() - 0.5) * 0.6;
          color.fillStyle = `rgba(${28 + random() * 16}, ${14 + random() * 10}, ${8 + random() * 8}, ${alpha * (0.7 + random() * 0.3)})`;
          color.beginPath();
          color.ellipse(x, y, r * stretch, r, tilt, 0, Math.PI * 2);
          color.fill();
          color.fillStyle = `rgba(150, 100, 74, ${alpha * 0.55})`;
          color.beginPath();
          color.ellipse(x, y + r * 0.45, r * stretch * 0.8, r * 0.35, tilt, 0, Math.PI);
          color.fill();
          bump.fillStyle = `rgba(25, 25, 25, ${alpha + 0.2})`;
          bump.beginPath();
          bump.ellipse(x, y, r * stretch, r, tilt, 0, Math.PI * 2);
          bump.fill();
        }
      };
      pocket(height * 1.4, 2.2, 5.5, 0.4);
      pocket(height * 9, 0.6, 1.8, 0.28);
    } else {
      // Whipped chocolate cream.
      color.fillStyle = '#8c5d44';
      color.fillRect(0, top, size, height);
      bump.fillStyle = '#9a9a9a';
      bump.fillRect(0, top, size, height);
      // Berry jam ribbon through the middle of the cream, slightly wavy.
      const middle = top + height / 2;
      color.fillStyle = '#9c1228';
      color.beginPath();
      color.moveTo(0, middle);
      for (let x = 0; x <= size; x += 8) color.lineTo(x, middle - 3 - Math.sin(x * 0.045) * 1.5 - random());
      for (let x = size; x >= 0; x -= 8) color.lineTo(x, middle + 3 + Math.sin(x * 0.05 + 1) * 1.5 + random());
      color.closePath();
      color.fill();
      // A few berry pieces.
      for (let i = 0; i < 9; i++) {
        color.fillStyle = random() < 0.5 ? '#b51a33' : '#7d0c1d';
        color.beginPath();
        color.ellipse(random() * frostingStart, middle + (random() - 0.5) * height * 0.6, 3 + random() * 5, 2 + random() * 3, random() * 3, 0, Math.PI * 2);
        color.fill();
      }
    }
  }

  // Fine grain over everything, so nothing looks flat.
  const pixels = color.getImageData(0, 0, size, size);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const p = i / 4, x = p % size, y = Math.floor(p / size);
    const grain = (noise3(x * 0.18, y * 0.18, 1) - 0.5) * 16 + (random() - 0.5) * 5;
    pixels.data[i] += grain;
    pixels.data[i + 1] += grain;
    pixels.data[i + 2] += grain * 0.8;
  }
  color.putImageData(pixels, 0, 0);

  // Buttercream coat: on the outside edge and over the top, with a soft, uneven inner edge.
  const coat = (target: CanvasRenderingContext2D, fill: string) => {
    target.fillStyle = fill;
    target.beginPath();
    target.moveTo(size, size);
    for (let y = size; y >= py(spongeTop); y -= 6) target.lineTo(frostingStart + Math.sin(y * 0.06) * 2.5 + (noise3(y * 0.05, 3, 1) - 0.5) * 6, y);
    for (let x = frostingStart; x >= 0; x -= 6) target.lineTo(x, py(spongeTop) + Math.sin(x * 0.05) * 2 + (noise3(x * 0.05, 7, 1) - 0.5) * 5);
    target.lineTo(0, 0);
    target.lineTo(size, 0);
    target.closePath();
    target.fill();
  };
  coat(color, FROSTING);
  coat(bump, '#b0b0b0');
  // Dark ganache on top.
  color.fillStyle = '#26120b';
  color.fillRect(0, 0, size, 5);

  return { map: colorTexture(colorCanvas), bump: new CanvasTexture(bumpCanvas) };
}

/** Copies a picture through a tiny canvas and back, which blurs it like an out-of-focus lens. */
function blurred(source: HTMLCanvasElement, amount: number): HTMLCanvasElement {
  if (amount <= 1) return source;
  let current = source;
  let size = source.width;
  while (size / 2 >= source.width / amount) {
    size = Math.round(size / 2);
    const [smaller, context] = canvas(size);
    context.imageSmoothingQuality = 'high';
    context.drawImage(current, 0, 0, size, size);
    current = smaller;
  }
  const [result, context] = canvas(source.width);
  context.imageSmoothingQuality = 'high';
  context.drawImage(current, 0, 0, source.width, source.width);
  return result;
}

/** A rose petal, for the ones the wind blows across the night. */
function petal(seed: number): HTMLCanvasElement {
  const size = 128, c = size / 2;
  const [element, context] = canvas(size);
  const random = seededRandom(seed);
  context.translate(c, c);
  context.rotate(random() * Math.PI);
  const gradient = context.createLinearGradient(-40, 0, 40, 0);
  gradient.addColorStop(0, '#6f0816');
  gradient.addColorStop(0.45, '#d0223a');
  gradient.addColorStop(1, '#a3132a');
  context.fillStyle = gradient;
  context.beginPath();
  context.moveTo(-44, 0);
  context.bezierCurveTo(-30, -34, 30, -30, 46, -4);
  context.bezierCurveTo(30, 26, -24, 30, -44, 0);
  context.fill();
  context.strokeStyle = 'rgba(255, 200, 210, 0.3)';
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(-30, 2);
  context.quadraticCurveTo(0, -10, 36, -4);
  context.stroke();
  return element;
}

/** One rose petal for the windy night: sharp, and slightly out of focus for the far ones. */
export function petalTextures(): [Texture, Texture] {
  const sharp = petal(9);
  return [colorTexture(sharp), colorTexture(blurred(sharp, 6))];
}

/**
 * A fine, even grain for the matte floor: like a sanded plaster or stone top, so it reads as a
 * soft surface instead of flat paint or a shiny one. Tiles seamlessly.
 */
export function matteGrainTexture(): Texture {
  const size = 256;
  const [element, context] = canvas(size);
  const image = context.createImageData(size, size);
  const random = seededRandom(23);
  for (let i = 0; i < size * size; i++) {
    const value = 246 + random() * 9;
    image.data.set([value, value - 1, value - 2, 255], i * 4);
  }
  context.putImageData(image, 0, 0);
  const texture = colorTexture(element);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

export function softSpotTexture(inner: string, outer: string, size = 128): Texture {
  const [element, context] = canvas(size);
  const gradient = context.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(1, outer);
  context.fillStyle = gradient;
  context.fillRect(0, 0, size, size);
  return colorTexture(element);
}

/** A wispy smoke puff with some texture inside it. */
export function smokeTexture(): Texture {
  const size = 128;
  const [element, context] = canvas(size);
  const random = seededRandom(11);
  for (let i = 0; i < 26; i++) {
    const x = size / 2 + (random() - 0.5) * 50, y = size / 2 + (random() - 0.5) * 50, r = 14 + random() * 26;
    const gradient = context.createRadialGradient(x, y, 0, x, y, r);
    gradient.addColorStop(0, 'rgba(225, 222, 230, 0.16)');
    gradient.addColorStop(1, 'rgba(225, 222, 230, 0)');
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);
  }
  return colorTexture(element);
}
