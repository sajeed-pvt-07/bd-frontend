/**
 * Before an image is uploaded, the browser shrinks it: at most MAX_SIDE pixels on its long side,
 * saved as JPEG. Phone photos (often 5–10 MB) become a few hundred KB and load fast on the site.
 */
export const MAX_SIDE = 2000;
export const JPEG_QUALITY = 0.85;

/** The size to draw at: the long side capped at maxSide, never enlarged. */
export function fitWithin(width: number, height: number, maxSide = MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** "IMG 2041.HEIC" → "IMG 2041.jpg". */
export function jpegName(fileName: string): string {
  const base = fileName.replace(/\.[^.]*$/, '').trim() || 'image';
  return `${base}.jpg`;
}

/** The shrunk JPEG; throws when the browser can't open the file as an image. */
export async function prepareImage(file: File, maxSide = MAX_SIDE): Promise<File> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch((error: unknown) => {
    // The browser's own reason (e.g. NotReadableError when the phone lost access to the file) helps tell causes apart.
    const reason = error instanceof DOMException || error instanceof Error ? ` [${error.name}]` : '';
    throw new Error(`This file couldn't be opened as an image. Try a JPG or PNG.${reason}`);
  });
  let canvas: HTMLCanvasElement | null = null;
  try {
    const size = fitWithin(bitmap.width, bitmap.height, maxSide);
    const target = document.createElement('canvas');
    canvas = target;
    target.width = size.width;
    target.height = size.height;
    const context = target.getContext('2d');
    if (!context) throw new Error("This browser can't resize images.");
    // White behind transparent PNGs (JPEG has no transparency).
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, size.width, size.height);
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    const blob = await new Promise<Blob | null>((resolve) => target.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
    if (!blob) throw new Error("This image couldn't be converted.");
    return new File([blob], jpegName(file.name), { type: 'image/jpeg' });
  } finally {
    // Free the memory straight away: phones run out after a few big photos otherwise.
    bitmap.close();
    if (canvas) canvas.width = canvas.height = 0;
  }
}
