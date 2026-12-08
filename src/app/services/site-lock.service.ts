import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../environments/environment';
import { isAdminDevice, setAdminDevice } from '../utils/admin-device';

export type SiteState = 'OPEN' | 'COUNTDOWN' | 'LOCKED';

interface SiteStatus {
  state: SiteState;
  unlockAt: string | null;
  serverTime: number;
}

export type PinResult = 'ok' | 'wrong' | 'too-many' | 'not-set' | 'error';

const RETRY_MS = 5_000;
const RECHECK_MS = 5 * 60_000;
const KEEP_AWAKE_MS = 4 * 60_000;

/**
 * Whether visitors see the site or the countdown / locked screen.
 * The server decides (with its own clock); the countdown runs on server time too, using the
 * offset measured when the status arrived, so changing the phone's clock changes nothing.
 * Admin devices (signed in to /admin, or unlocked with the PIN) always see the site;
 * `?lock-preview` in the URL shows the lock screen anyway, for checking how it looks.
 */
@Injectable({ providedIn: 'root' })
export class SiteLockService {
  private readonly http = inject(HttpClient);
  private readonly statusUrl = `${environment.backendUrl}v1/site-status`;
  private readonly healthUrl = environment.backendUrl.replace(/api\/?$/, '') + 'health';

  readonly state = signal<SiteState | null>(null);
  readonly unlockAt = signal<number | null>(null);
  private readonly bypass = signal(isAdminDevice());
  readonly preview = signal(hasPreviewFlag());
  private clockOffsetMs = 0;
  private started = false;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;

  /** True once the first status has arrived (or the visitor bypasses the lock). */
  readonly ready = computed(() => this.state() !== null || (this.bypass() && !this.preview()));
  readonly showingLock = computed(() => {
    const state = this.state();
    if (this.bypass() && !this.preview()) return false;
    if (this.preview()) return state !== null;
    return state === 'COUNTDOWN' || state === 'LOCKED';
  });

  start(): void {
    if (this.started) return;
    this.started = true;
    void this.load();
    setInterval(() => {
      if (this.showingLock()) void this.load();
    }, RECHECK_MS);
    // Render's free plan sleeps when idle; keep it awake while someone is waiting on the countdown.
    setInterval(() => {
      if (this.showingLock()) this.http.get(this.healthUrl).subscribe({ error: () => undefined });
    }, KEEP_AWAKE_MS);
  }

  /** Server time now, in ms. */
  now(): number {
    return Date.now() + this.clockOffsetMs;
  }

  async load(): Promise<void> {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    try {
      const sentAt = Date.now();
      const status = await firstValueFrom(this.http.get<SiteStatus>(this.statusUrl));
      const receivedAt = Date.now();
      this.clockOffsetMs = status.serverTime - (sentAt + receivedAt) / 2;
      this.unlockAtSet(status.unlockAt ? Date.parse(status.unlockAt) : null);
      this.state.set(status.state);
    } catch (error) {
      // A backend from before the lock existed has no such endpoint, and nothing to lock.
      if (error instanceof HttpErrorResponse && error.status === 404) {
        this.state.set('OPEN');
        return;
      }
      // Backend waking up or offline: keep the current screen and try again shortly.
      this.retryTimer = setTimeout(() => void this.load(), RETRY_MS);
    }
  }

  async checkPin(pin: string): Promise<PinResult> {
    try {
      await firstValueFrom(this.http.post(`${this.statusUrl}/pin`, { pin }));
      setAdminDevice(true);
      this.bypass.set(true);
      return 'ok';
    } catch (error) {
      const status = error instanceof HttpErrorResponse ? error.status : 0;
      if (status === 401) return 'wrong';
      if (status === 429) return 'too-many';
      if (status === 503) return 'not-set';
      return 'error';
    }
  }

  /** Re-reads whether this browser is an admin device (after signing in or the admin toggle). */
  syncDevice(): void {
    this.bypass.set(isAdminDevice());
  }

  /** Leaves preview mode (the admin's "back to the site" after checking the lock screen). */
  exitPreview(): void {
    this.preview.set(false);
  }

  private unlockAtSet(value: number | null): void {
    this.unlockAt.set(Number.isNaN(value) ? null : value);
  }
}

function hasPreviewFlag(): boolean {
  try {
    return new URLSearchParams(window.location.search).has('lock-preview');
  } catch {
    return false;
  }
}
