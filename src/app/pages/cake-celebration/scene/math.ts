/** Small, dependency-free helpers shared by the cake scene. */

/** Seeded random numbers, so the cake looks the same on every visit. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const fade = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Smooth 3D value noise in [0, 1]. */
export function noise3(x: number, y: number, z: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  const u = fade(x - xi), v = fade(y - yi), w = fade(z - zi);
  const corner = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz);
  return lerp(
    lerp(lerp(corner(0, 0, 0), corner(1, 0, 0), u), lerp(corner(0, 1, 0), corner(1, 1, 0), u), v),
    lerp(lerp(corner(0, 0, 1), corner(1, 0, 1), u), lerp(corner(0, 1, 1), corner(1, 1, 1), u), v),
    w,
  );
}

/** A few octaves of noise, centred on 0 (roughly -0.5..0.5). */
export function fbm3(x: number, y: number, z: number, octaves = 3): number {
  let sum = 0, amplitude = 0.5, frequency = 1, total = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amplitude * (noise3(x * frequency, y * frequency, z * frequency) - 0.5);
    total += amplitude;
    amplitude *= 0.5;
    frequency *= 2.03;
  }
  return sum / total;
}

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
export const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
export const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOutBack = (t: number) => {
  const c = 1.4;
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
};

/** Frame-rate independent smoothing towards a target (higher speed = snappier). */
export const damp = (current: number, target: number, speed: number, dt: number) =>
  lerp(current, target, 1 - Math.exp(-speed * dt));

interface Tween {
  start: number;
  duration: number;
  ease: (t: number) => number;
  update: (t: number) => void;
  done?: () => void;
}

/** A tiny tween runner driven by the scene clock (no timers, so it pauses with the page). */
export class Tweens {
  private items: Tween[] = [];

  add(duration: number, update: (t: number) => void, ease: (t: number) => number = easeInOutCubic): Promise<void> {
    return new Promise((resolve) => {
      this.items.push({ start: -1, duration, ease, update, done: resolve });
    });
  }

  /** Waits for the given number of seconds of scene time. */
  wait(seconds: number): Promise<void> {
    return this.add(seconds, () => undefined, (t) => t);
  }

  tick(time: number): void {
    const finished: Tween[] = [];
    for (const item of this.items) {
      if (item.start < 0) item.start = time;
      const progress = item.duration <= 0 ? 1 : clamp((time - item.start) / item.duration, 0, 1);
      item.update(item.ease(progress));
      if (progress >= 1) finished.push(item);
    }
    if (!finished.length) return;
    this.items = this.items.filter((item) => !finished.includes(item));
    finished.forEach((item) => item.done?.());
  }

  clear(): void {
    this.items = [];
  }
}
