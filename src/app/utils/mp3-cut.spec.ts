import { cutChannel, encodeCut, formatTime } from './mp3-cut';

describe('mp3-cut', () => {
  const rate = 1000;
  const ones = new Float32Array(rate * 10).fill(0.5);

  it('keeps only the samples between start and end', () => {
    const out = cutChannel(ones, rate, { start: 2, end: 5, fadeIn: 0, fadeOut: 0 });
    expect(out.length).toBe(3000);
    expect(out[0]).toBe(Math.floor(0.5 * 0x7fff));
  });

  it('fades in from silence and out to silence', () => {
    const out = cutChannel(ones, rate, { start: 0, end: 4, fadeIn: 1, fadeOut: 2 });
    expect(out[0]).toBe(0);
    expect(out[500]).toBeCloseTo(0.25 * 0x7fff, -1);
    expect(out[1500]).toBe(Math.floor(0.5 * 0x7fff));
    expect(out[out.length - 1]).toBe(0);
    expect(out[out.length - 1001]).toBeCloseTo(0.25 * 0x7fff, -1);
  });

  it('clamps a cut that runs past the end', () => {
    expect(cutChannel(ones, rate, { start: 9, end: 20, fadeIn: 5, fadeOut: 0 }).length).toBe(1000);
  });

  it('encodes a real MP3', async () => {
    const buffer = new AudioBuffer({ length: 44100 * 2, numberOfChannels: 2, sampleRate: 44100 });
    buffer.getChannelData(0).forEach((_, i, data) => (data[i] = Math.sin(i / 10) * 0.3));
    const blob = await encodeCut(buffer, { start: 0.5, end: 1.5, fadeIn: 0.1, fadeOut: 0.1 });
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(blob.type).toBe('audio/mpeg');
    expect(bytes.length).toBeGreaterThan(10000); // ~1 s at 192 kbps ≈ 24 KB
    expect(bytes[0]).toBe(0xff); // MP3 frame sync
    expect(bytes[1] & 0xe0).toBe(0xe0);
  });

  it('formats times', () => {
    expect(formatTime(83.44)).toBe('1:23.4');
    expect(formatTime(5)).toBe('0:05.0');
  });
});
