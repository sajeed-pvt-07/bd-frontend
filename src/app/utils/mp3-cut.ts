/**
 * Cuts part of a decoded song, fades its edges and encodes it as an MP3, all in the browser
 * (admin → Songs → cut before upload). lamejs is loaded only when a cut is actually made.
 */
export interface CutOptions {
  start: number; // seconds
  end: number; // seconds
  fadeIn: number; // seconds, 0 = none
  fadeOut: number; // seconds, 0 = none
  kbps?: number;
}

/** One channel's samples between start and end, as 16-bit PCM, with the fades applied. */
export function cutChannel(samples: Float32Array, sampleRate: number, options: CutOptions): Int16Array {
  const from = Math.max(0, Math.floor(options.start * sampleRate));
  const to = Math.min(samples.length, Math.ceil(options.end * sampleRate));
  const length = Math.max(0, to - from);
  const fadeIn = Math.min(length, Math.round(options.fadeIn * sampleRate));
  const fadeOut = Math.min(length, Math.round(options.fadeOut * sampleRate));
  const out = new Int16Array(length);
  for (let i = 0; i < length; i++) {
    let gain = 1;
    if (i < fadeIn) gain = Math.min(gain, i / fadeIn);
    if (i >= length - fadeOut) gain = Math.min(gain, (length - 1 - i) / fadeOut);
    const value = Math.max(-1, Math.min(1, samples[from + i] * gain));
    out[i] = value < 0 ? value * 0x8000 : value * 0x7fff;
  }
  return out;
}

/** Sample rates the MP3 encoder takes as they are. */
const MP3_RATES = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000];

/**
 * Encodes the cut as an MP3 (stereo if the song is, 192 kbps by default). Yields to the
 * browser between chunks so the page stays responsive; onProgress gets 0–1.
 */
export async function encodeCut(
  buffer: AudioBuffer,
  options: CutOptions,
  onProgress: (fraction: number) => void = () => {},
): Promise<Blob> {
  if (!MP3_RATES.includes(buffer.sampleRate)) {
    throw new Error(`Unsupported sample rate ${buffer.sampleRate}`);
  }
  const { Mp3Encoder } = await import('@breezystack/lamejs');
  const channels = Math.min(2, buffer.numberOfChannels);
  const left = cutChannel(buffer.getChannelData(0), buffer.sampleRate, options);
  const right = channels === 2 ? cutChannel(buffer.getChannelData(1), buffer.sampleRate, options) : undefined;
  const encoder = new Mp3Encoder(channels, buffer.sampleRate, options.kbps ?? 192);
  const parts: Uint8Array[] = [];
  const chunk = 1152 * 40;
  let lastYield = performance.now();
  for (let i = 0; i < left.length; i += chunk) {
    const encoded = right
      ? encoder.encodeBuffer(left.subarray(i, i + chunk), right.subarray(i, i + chunk))
      : encoder.encodeBuffer(left.subarray(i, i + chunk));
    if (encoded.length) parts.push(new Uint8Array(encoded));
    if (performance.now() - lastYield > 40) {
      onProgress(i / left.length);
      await new Promise((resolve) => setTimeout(resolve));
      lastYield = performance.now();
    }
  }
  const tail = encoder.flush();
  if (tail.length) parts.push(new Uint8Array(tail));
  onProgress(1);
  return new Blob(parts as BlobPart[], { type: 'audio/mpeg' });
}

/** 83.4 → "1:23.4" */
export function formatTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const rest = (safe - minutes * 60).toFixed(1).padStart(4, '0');
  return `${minutes}:${rest}`;
}
