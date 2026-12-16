import { Injectable, NgZone, inject, signal } from '@angular/core';
import { Subject } from 'rxjs';

type PermissionCapable = { requestPermission?: () => Promise<'granted' | 'denied'> };

/**
 * Phone motion for the fun bits: "shake" events (snow globe) and the current gravity
 * direction (snow globe tilt). Android gives motion straight away; iPhones need a tap on a
 * button first (requestPermission), which the snow globe page offers.
 */
@Injectable({ providedIn: 'root' })
export class MotionService {
  private readonly zone = inject(NgZone);
  private listening = false;
  private lastPeak = 0;
  private peaks = 0;
  private lastShake = 0;

  /** Fires (outside Angular) when the phone is shaken. */
  readonly shake$ = new Subject<number>();
  /** Gravity in screen terms (x right, y down), ~±9.8; null until the phone reports motion. */
  gravity: { x: number; y: number } | null = null;
  /** True once motion events arrive (so the page can stop offering the "enable" button). */
  readonly active = signal(false);
  /** iPhone-style browsers that only give motion after a permission tap. */
  readonly needsPermission = signal(typeof DeviceMotionEvent !== 'undefined'
    && typeof (DeviceMotionEvent as unknown as PermissionCapable).requestPermission === 'function');

  /** iPhones report acceleration with the opposite sign to Android. */
  private readonly flipped = this.needsPermission()
    || (typeof navigator !== 'undefined' && /iPhone|iPad|iPod/.test(navigator.userAgent));

  constructor() {
    if (!this.needsPermission()) this.listen();
  }

  /** Call from a tap (iPhone). Resolves true when motion is allowed. */
  async requestPermission(): Promise<boolean> {
    const api = (typeof DeviceMotionEvent !== 'undefined' ? DeviceMotionEvent : null) as unknown as PermissionCapable | null;
    if (!api?.requestPermission) {
      this.listen();
      return true;
    }
    try {
      const result = await api.requestPermission();
      if (result !== 'granted') return false;
      this.needsPermission.set(false);
      this.listen();
      return true;
    } catch {
      return false;
    }
  }

  /** For testing on a laptop: pretend the phone was shaken. */
  simulateShake(strength = 1): void {
    this.shake$.next(strength);
  }

  private listen(): void {
    if (this.listening || typeof window === 'undefined') return;
    this.listening = true;
    this.zone.runOutsideAngular(() => window.addEventListener('devicemotion', (event) => this.onMotion(event)));
  }

  private onMotion(event: DeviceMotionEvent): void {
    const g = event.accelerationIncludingGravity;
    if (g && g.x != null && g.y != null) {
      if (!this.active()) this.zone.run(() => this.active.set(true));
      // Device axes → screen axes, following the screen's rotation.
      const angle = (screen.orientation?.angle ?? 0) * (Math.PI / 180);
      const sign = this.flipped ? -1 : 1;
      const dx = -g.x * sign;
      const dy = g.y * sign;
      this.gravity = {
        x: dx * Math.cos(angle) + dy * Math.sin(angle),
        y: -dx * Math.sin(angle) + dy * Math.cos(angle),
      };
    }
    // A shake: two strong jolts within 700ms (the motion without gravity, when the phone gives it).
    const a = event.acceleration;
    let strength: number;
    if (a && a.x != null && a.y != null && a.z != null) {
      strength = Math.hypot(a.x, a.y, a.z ?? 0);
    } else if (g && g.x != null && g.y != null && g.z != null) {
      strength = Math.abs(Math.hypot(g.x, g.y, g.z) - 9.81);
    } else {
      return;
    }
    const now = performance.now();
    if (strength > 14) {
      this.peaks = now - this.lastPeak < 700 ? this.peaks + 1 : 1;
      this.lastPeak = now;
      if (this.peaks >= 2 && now - this.lastShake > 1200) {
        this.lastShake = now;
        this.peaks = 0;
        this.shake$.next(Math.min(2, strength / 20));
      }
    }
  }
}
