/** One slice of the lucky-draw wheel. */
export interface Gift {
  emoji: string;
  name: string;
  weight: number;
  image: string | null;
  /** Why this gift (shown on the result card). */
  why: string;
  /** Options she picks from or types (e.g. which store for a gift card); empty = none. */
  choices: string[];
}

/**
 * Reads the lucky-draw-gifts config the same way the server does: one gift per line as
 * "emoji | gift | weight | image URL | why | choices" (all but the gift optional; choices are
 * comma-separated; weight blank or invalid = 1;
 * 0 or less = left out). The order must match the server's, which returns the winner's index.
 */
export function parseGifts(raw: string | undefined): Gift[] {
  const gifts: Gift[] = [];
  for (const line of (raw ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('|');
    const [emoji = '', name = '', weightText = '', image = '', why = '', choicesText = ''] = parts.map((part) => part.trim());
    if (!name) continue;
    const parsed = weightText ? Number(weightText) : 1;
    const weight = Number.isNaN(parsed) ? 1 : parsed;
    if (!(weight > 0) || !Number.isFinite(weight)) continue;
    const choices = choicesText.split(',').map((choice) => choice.trim()).filter(Boolean);
    gifts.push({ emoji, name, weight, image: image || null, why, choices });
  }
  return gifts;
}

/**
 * The wheel's final rotation (degrees, clockwise) so the pointer at the top lands inside slice
 * `index`. Slices are equal on screen (the weights only change the odds, on the server). `jitter`
 * in [0, 1) places the stop somewhere inside the slice, away from its edges. `from` is the current
 * rotation; the wheel always moves forward by `turns` full turns plus the remainder.
 */
export function stopRotation(index: number, count: number, jitter: number, from = 0, turns = 6): number {
  const slice = 360 / count;
  // Slice i spans [i·slice, (i+1)·slice) measured clockwise from the top; to bring a point at
  // angle a under the pointer, the wheel turns to −a (mod 360).
  const angle = index * slice + slice * (0.15 + 0.7 * jitter);
  const target = (360 - angle) % 360;
  const current = ((from % 360) + 360) % 360;
  let delta = target - current;
  if (delta < 0) delta += 360;
  return from + turns * 360 + delta;
}

/** Which slice is under the pointer at this rotation. */
export function sliceAt(rotation: number, count: number): number {
  const angle = (((360 - rotation) % 360) + 360) % 360;
  return Math.min(count - 1, Math.floor(angle / (360 / count)));
}

/** SVG path for slice i of n on a circle of radius r centred at (r, r). */
export function slicePath(index: number, count: number, r: number): string {
  if (count === 1) return `M ${r} 0 A ${r} ${r} 0 1 1 ${r - 0.01} 0 Z`;
  const start = ((index * 360) / count - 90) * (Math.PI / 180);
  const end = (((index + 1) * 360) / count - 90) * (Math.PI / 180);
  const x1 = r + r * Math.cos(start);
  const y1 = r + r * Math.sin(start);
  const x2 = r + r * Math.cos(end);
  const y2 = r + r * Math.sin(end);
  const large = 360 / count > 180 ? 1 : 0;
  return `M ${r} ${r} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
}
