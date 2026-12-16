/** How long the room is listened to first, to learn its own noise (fan, AC, traffic), in seconds. */
const CALIBRATION = 0.6;
/** Below this the mic isn't sending anything real yet (a new stream starts with silence). */
const NO_SIGNAL = 0.0001;
/** The softest sound (RMS) that can count as a blow, even in a silent room. */
const MIN_LOUDNESS = 0.02;
/** A blow must be this many times louder than the room. */
const ABOVE_ROOM = 3;
/** Blowing puts more of its energy in the low frequencies than speech does. */
const BREATHY = 1.25;
/** How long a blow must last, in seconds: a short, natural "phoo". */
const HOLD = 0.25;

/**
 * Decides from the microphone's measurements when she has blown. Kept free of audio APIs so it
 * can be tested without a mic.
 */
export class BlowGate {
  private readonly samples: number[] = [];
  private floor = 0;
  private calibrating = CALIBRATION;
  private held = 0;

  /**
   * @param rms loudness of this moment.
   * @param lowRatio average low-frequency energy divided by the average over all frequencies.
   * @param dt seconds since the last measurement.
   * @returns level for the meter (0 to 1) and whether this counts as the blow.
   */
  feed(rms: number, lowRatio: number, dt: number): { level: number; blown: boolean } {
    if (rms < NO_SIGNAL) return { level: 0, blown: false };
    if (this.calibrating > 0) {
      this.calibrating -= dt;
      this.samples.push(rms);
      if (this.calibrating <= 0) {
        // The middle value is the room's usual noise, even if she blew for part of this time.
        const sorted = this.samples.sort((x, y) => x - y);
        this.floor = sorted[Math.floor(sorted.length / 2)];
      }
      return { level: 0, blown: false };
    }
    const threshold = Math.max(MIN_LOUDNESS, this.floor * ABOVE_ROOM);
    const blowing = rms > threshold && lowRatio > BREATHY;
    if (!blowing) {
      // Follow the room: quickly when it gets quieter, slowly when it gets louder.
      const rate = rms < this.floor ? 2 : 0.2;
      this.floor += (rms - this.floor) * Math.min(1, dt * rate);
    }
    this.held = blowing ? this.held + dt : Math.max(0, this.held - dt);
    return { level: Math.min(1, rms / (threshold * 2)), blown: this.held >= HOLD };
  }
}

/**
 * Listens to the microphone for a blow: a breathy, low-pitched rush of air. Nothing is recorded
 * or sent anywhere; the audio is only measured, then dropped.
 */
export class BlowDetector {
  private context: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private frame = 0;

  /**
   * Must be called from a tap (browsers only allow audio after one).
   * @returns false when there is no microphone or she said no.
   */
  async start(onLevel: (level: number) => void, onBlow: () => void): Promise<boolean> {
    if (!navigator.mediaDevices?.getUserMedia) return false;
    // Create the audio context during the tap, before awaiting anything, or iOS keeps it muted.
    this.context = new AudioContext();
    try {
      // All voice processing off: phones treat a blow as wind noise and filter it out. The page
      // pauses the music while listening, so echo cancellation isn't needed.
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch {
      this.stop();
      return false;
    }
    if (!this.context) {
      // Stopped while the permission prompt was open (e.g. she tapped the candles): mic off now.
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
      return false;
    }
    await this.context.resume();
    if (!this.context || !this.stream) return false;
    const analyser = this.context.createAnalyser();
    analyser.fftSize = 1024;
    this.context.createMediaStreamSource(this.stream).connect(analyser);

    const wave = new Float32Array(analyser.fftSize);
    const spectrum = new Uint8Array(analyser.frequencyBinCount);
    const lowBins = Math.max(2, Math.round((500 / (this.context.sampleRate / 2)) * spectrum.length));
    const gate = new BlowGate();
    let last = performance.now();

    const listen = () => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      analyser.getFloatTimeDomainData(wave);
      analyser.getByteFrequencyData(spectrum);
      let sum = 0;
      for (const sample of wave) sum += sample * sample;
      let low = 0, all = 0;
      spectrum.forEach((value, index) => {
        all += value;
        if (index < lowBins) low += value;
      });
      const lowRatio = all > 0 ? low / lowBins / (all / spectrum.length) : 0;

      const { level, blown } = gate.feed(Math.sqrt(sum / wave.length), lowRatio, dt);
      onLevel(level);
      if (blown) {
        this.stop();
        onBlow();
        return;
      }
      this.frame = requestAnimationFrame(listen);
    };
    this.frame = requestAnimationFrame(listen);
    return true;
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    void this.context?.close().catch(() => undefined);
    this.context = null;
  }
}
