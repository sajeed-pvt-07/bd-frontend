import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { LucideAngularModule } from 'lucide-angular';
import { ConfigService } from '../../services/config.service';
import { PinResult, SiteLockService } from '../../services/site-lock.service';

const REOPEN_CHECK_MS = 2_000;

/** What visitors see while the site is counting down or locked (see SiteLockService). */
@Component({
  selector: 'app-lock-screen',
  standalone: true,
  imports: [FormsModule, LucideAngularModule],
  templateUrl: './lock-screen.component.html',
  styleUrl: './lock-screen.component.scss',
})
export class LockScreenComponent {
  readonly lock = inject(SiteLockService);
  private readonly configs = toSignal(inject(ConfigService).getConfigs(), { initialValue: new Map<string, string>() });

  private readonly now = signal(this.lock.now());
  readonly pinOpen = signal(false);
  readonly pin = signal('');
  readonly pinBusy = signal(false);
  readonly pinError = signal<Exclude<PinResult, 'ok'> | null>(null);

  readonly view = computed<'countdown' | 'locked'>(() => {
    const unlockAt = this.lock.unlockAt();
    if (this.lock.state() === 'COUNTDOWN' && unlockAt !== null) return 'countdown';
    if (this.lock.preview() && unlockAt !== null && unlockAt > this.now()) return 'countdown';
    return 'locked';
  });

  readonly remainingMs = computed(() => Math.max(0, (this.lock.unlockAt() ?? 0) - this.now()));
  readonly opening = computed(() => this.view() === 'countdown' && this.remainingMs() === 0);

  readonly parts = computed(() => {
    const total = Math.floor(this.remainingMs() / 1000);
    return [
      { value: Math.floor(total / 86400), unit: this.text('lock-unit-days') },
      { value: Math.floor((total % 86400) / 3600), unit: this.text('lock-unit-hours') },
      { value: Math.floor((total % 3600) / 60), unit: this.text('lock-unit-minutes') },
      { value: total % 60, unit: this.text('lock-unit-seconds') },
    ];
  });

  readonly countdownText = computed(() => {
    const unlockAt = this.lock.unlockAt();
    const date = unlockAt === null ? '' : new Intl.DateTimeFormat('en-IN', {
      day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata',
    }).format(unlockAt);
    return this.text('lock-countdown-text').replace('{date}', date);
  });

  private lastReopenCheck = 0;

  constructor() {
    const timer = setInterval(() => {
      this.now.set(this.lock.now());
      // At zero, ask the server; it opens the site once its own clock agrees.
      if (this.opening() && !this.lock.preview() && Date.now() - this.lastReopenCheck >= REOPEN_CHECK_MS) {
        this.lastReopenCheck = Date.now();
        void this.lock.load();
      }
    }, 250);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  text(key: string): string {
    return this.configs().get(key) ?? '';
  }

  pad(value: number): string {
    return value.toString().padStart(2, '0');
  }

  togglePin(): void {
    this.pinOpen.update((open) => !open);
    this.pin.set('');
    this.pinError.set(null);
  }

  async submitPin(): Promise<void> {
    if (!this.pin().trim() || this.pinBusy()) return;
    this.pinBusy.set(true);
    this.pinError.set(null);
    const result = await this.lock.checkPin(this.pin());
    this.pinBusy.set(false);
    if (result === 'ok') {
      this.lock.exitPreview();
      return;
    }
    this.pin.set('');
    this.pinError.set(result);
  }

  pinErrorText(): string {
    switch (this.pinError()) {
      case 'wrong': return this.text('lock-pin-error');
      case 'too-many': return this.text('lock-pin-too-many');
      case 'not-set': return this.text('lock-pin-not-set');
      case 'error': return this.text('write-back-error-text');
      default: return '';
    }
  }
}
