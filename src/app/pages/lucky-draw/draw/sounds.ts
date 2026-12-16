/** Tiny synthesized sounds for the lucky draw, so the page needs no audio files. */
let context: AudioContext | null = null;

/** Call from a tap, so browsers let the sounds play. */
export function wakeAudio(): AudioContext | null {
  try {
    context ??= new AudioContext();
    if (context.state === 'suspended') void context.resume();
    return context;
  } catch {
    return null;
  }
}

function ready(): AudioContext | null {
  return context && context.state === 'running' ? context : null;
}

function noise(ctx: AudioContext, seconds: number, fall = 3): AudioBufferSourceNode {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, fall);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  return source;
}

/** A short click (pegs, gears, cards landing). */
export function tick(loudness = 1, pitch = 1900): void {
  const ctx = ready();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(pitch, now);
  osc.frequency.exponentialRampToValueAtTime(pitch * 0.37, now + 0.025);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.09 * loudness, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.05);
}

/** A soft swish of air (cards flying, things moving fast). */
export function whoosh(loudness = 1): void {
  const ctx = ready();
  if (!ctx) return;
  const source = noise(ctx, 0.28, 1.5);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 1.2;
  filter.frequency.setValueAtTime(600, ctx.currentTime);
  filter.frequency.exponentialRampToValueAtTime(2600, ctx.currentTime + 0.22);
  const gain = ctx.createGain();
  gain.gain.value = 0.22 * loudness;
  source.connect(filter).connect(gain).connect(ctx.destination);
  source.start();
}

/** A low plastic thud (a capsule or box dropping). */
export function clunk(loudness = 1): void {
  const ctx = ready();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(190, now);
  osc.frequency.exponentialRampToValueAtTime(70, now + 0.12);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.35 * loudness, now);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.2);
  const source = noise(ctx, 0.05, 4);
  const g2 = ctx.createGain();
  g2.gain.value = 0.12 * loudness;
  source.connect(g2).connect(ctx.destination);
  source.start();
}

/** A pop (a capsule or lid opening). */
export function pop(): void {
  const ctx = ready();
  if (!ctx) return;
  const source = noise(ctx, 0.12, 4);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 0.8;
  filter.frequency.setValueAtTime(1800, ctx.currentTime);
  filter.frequency.exponentialRampToValueAtTime(400, ctx.currentTime + 0.1);
  const gain = ctx.createGain();
  gain.gain.value = 0.5;
  source.connect(filter).connect(gain).connect(ctx.destination);
  source.start();
}

/** A bright little arpeggio for the win. */
export function chime(): void {
  const ctx = ready();
  if (!ctx) return;
  [1047, 1319, 1568, 2093].forEach((frequency, i) => {
    const now = ctx.currentTime + i * 0.09;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = frequency;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.13, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.9);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 1);
  });
}

/** A tiny buzz on phones that can (Android); silently nothing elsewhere. */
export function buzz(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    // Not allowed here: fine.
  }
}

/** A rising shimmer while the card charges up. */
export function shimmer(): void {
  const ctx = ready();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(500, now);
  osc.frequency.exponentialRampToValueAtTime(1500, now + 1.2);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.05, now + 0.3);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.3);
  osc.connect(gain).connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 1.4);
}
