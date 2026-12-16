/**
 * Loads DP images and pre-draws each one as a small square or round "sticker" canvas, so the
 * mosaic and snow globe can draw hundreds of them per frame without re-cropping.
 * (2D canvases only need the pixels on screen, so no CORS is needed for these.)
 */
export type DpShape = 'round' | 'rounded';

export function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

/** A centre-cropped square of the image, size px, round or with rounded corners, optional white ring. */
export function sticker(image: HTMLImageElement, size: number, shape: DpShape, ring = 0): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const side = Math.min(image.naturalWidth, image.naturalHeight);
  const sx = (image.naturalWidth - side) / 2;
  const sy = (image.naturalHeight - side) / 2;
  const path = new Path2D();
  if (shape === 'round') {
    path.arc(size / 2, size / 2, size / 2 - 0.5, 0, Math.PI * 2);
  } else {
    path.roundRect(0, 0, size, size, size * 0.16);
  }
  if (ring > 0) {
    ctx.fillStyle = '#ffffff';
    ctx.fill(path);
    ctx.save();
    const inner = new Path2D();
    if (shape === 'round') inner.arc(size / 2, size / 2, size / 2 - ring, 0, Math.PI * 2);
    else inner.roundRect(ring, ring, size - ring * 2, size - ring * 2, size * 0.12);
    ctx.clip(inner);
    ctx.drawImage(image, sx, sy, side, side, ring, ring, size - ring * 2, size - ring * 2);
    ctx.restore();
  } else {
    ctx.save();
    ctx.clip(path);
    ctx.drawImage(image, sx, sy, side, side, 0, 0, size, size);
    ctx.restore();
  }
  return canvas;
}

/** Loads all urls (skipping ones that fail) and makes stickers at each requested size. */
export async function loadStickers(urls: string[], sizes: number[], shape: DpShape, ring = 0): Promise<HTMLCanvasElement[][]> {
  const images = (await Promise.all(urls.map(loadImage))).filter((image): image is HTMLImageElement => !!image);
  return images.map((image) => sizes.map((size) => sticker(image, size, shape, ring && Math.round((ring * size) / sizes[0]))));
}
