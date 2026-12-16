import { AsyncPipe } from '@angular/common';
import { Component, ElementRef, EventEmitter, NgZone, OnDestroy, Output, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { Subscription, map, tap } from 'rxjs';
import { ConfigService } from '../../services/config.service';
import { MotionService } from '../../services/motion.service';
import { giftShopDps, parseDpEras } from '../../utils/dp-eras';
import { loadStickers } from '../../utils/dp-images';
import { SnowGlobe } from './globe';

/** Her DPs inside a snow globe: shake / tilt the phone (or tap Shake) to stir them. */
@Component({
  selector: 'app-dp-globe',
  standalone: true,
  imports: [AsyncPipe],
  templateUrl: './dp-globe.component.html',
  styleUrl: './dp-globe.component.scss',
})
export class DpGlobeComponent implements OnDestroy {
  private readonly zone = inject(NgZone);
  private readonly router = inject(Router);
  readonly motion = inject(MotionService);
  private readonly canvasRef = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private globe: SnowGlobe | null = null;
  private builtFor = '';
  private readonly shakeSub: Subscription;

  /** Inside the DP museum page: fired by the continue button instead of navigating. */
  @Output() readonly done = new EventEmitter<void>();

  readonly ready = signal(false);

  readonly configs$ = inject(ConfigService)
    .getConfigs()
    .pipe(tap((configs) => setTimeout(() => this.build(giftShopDps(parseDpEras(configs.get('dp-eras'))).map((era) => era.image), configs.get('dp-globe-base-text') || ''))), map((configs) => configs));

  constructor() {
    this.shakeSub = this.motion.shake$.subscribe((strength) => this.globe?.shake(Math.max(0.8, strength)));
  }

  shakeButton(): void {
    this.globe?.shake(1);
    // On iPhone the first tap also asks for motion access, so real shaking works afterwards.
    if (this.motion.needsPermission()) void this.motion.requestPermission();
  }

  enableMotion(): void {
    void this.motion.requestPermission();
  }

  continue(): void {
    if (this.done.observed) return this.done.emit();
    this.router.navigate(['/thank-you']);
  }

  ngOnDestroy(): void {
    this.shakeSub.unsubscribe();
    this.globe?.dispose();
  }

  private async build(urls: string[], baseText: string): Promise<void> {
    const canvas = this.canvasRef()?.nativeElement;
    const key = urls.join('\n') + '|' + baseText;
    if (!canvas || !urls.length || key === this.builtFor) return;
    this.builtFor = key;
    const stickers = await loadStickers(urls, [160], 'round', 6);
    if (!stickers.length) return;
    this.globe?.dispose();
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.zone.runOutsideAngular(() => {
      this.globe = new SnowGlobe(canvas, stickers.map((s) => s[0]), {
        baseText,
        reducedMotion,
        gravity: () => this.motion.gravity,
      });
    });
    this.ready.set(true);
  }
}
