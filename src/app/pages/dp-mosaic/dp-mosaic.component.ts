import { AsyncPipe } from '@angular/common';
import { Component, ElementRef, EventEmitter, NgZone, OnDestroy, Output, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { map, tap } from 'rxjs';
import { ConfigService } from '../../services/config.service';
import { DpEra, parseDpEras } from '../../utils/dp-eras';
import { loadStickers } from '../../utils/dp-images';
import { MosaicView } from './mosaic';

/** A giant "25" built from her DPs; zoom in to see every tile is one of them. */
@Component({
  selector: 'app-dp-mosaic',
  standalone: true,
  imports: [AsyncPipe],
  templateUrl: './dp-mosaic.component.html',
  styleUrl: './dp-mosaic.component.scss',
})
export class DpMosaicComponent implements OnDestroy {
  private readonly zone = inject(NgZone);
  private readonly router = inject(Router);
  private readonly canvasRef = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private view: MosaicView | null = null;
  private eras: DpEra[] = [];
  private builtFor = '';

  /** Inside the DP museum page: fired by the continue button instead of navigating. */
  @Output() readonly done = new EventEmitter<void>();

  readonly assembled = signal(false);
  readonly zoomedIn = signal(false);
  readonly picked = signal<DpEra | null>(null);

  readonly viewModel$ = inject(ConfigService)
    .getConfigs()
    .pipe(
      map((configs) => ({ configs, eras: parseDpEras(configs.get('dp-eras')) })),
      tap(({ configs, eras }) => setTimeout(() => this.build(eras, configs.get('dp-mosaic-text') || '25'))),
    );

  resetZoom(): void {
    this.view?.resetZoom();
    this.picked.set(null);
  }

  continue(): void {
    if (this.done.observed) return this.done.emit();
    this.router.navigate(['/thank-you']);
  }

  ngOnDestroy(): void {
    this.view?.dispose();
  }

  private async build(eras: DpEra[], text: string): Promise<void> {
    const canvas = this.canvasRef()?.nativeElement;
    const key = eras.map((era) => era.image).join('\n') + '|' + text;
    if (!canvas || !eras.length || key === this.builtFor) return;
    this.builtFor = key;
    this.eras = eras;
    const sprites = await loadStickers(eras.map((era) => era.image), [64, 256], 'rounded');
    if (!sprites.length) return;
    this.view?.dispose();
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.zone.runOutsideAngular(() => {
      this.view = new MosaicView(canvas, sprites, text, {
        assembled: () => this.zone.run(() => this.assembled.set(true)),
        zoomed: (zoomed) => this.zone.run(() => {
          this.zoomedIn.set(zoomed);
          if (!zoomed) this.picked.set(null);
        }),
        tapTile: (dp) => this.zone.run(() => this.picked.set(dp == null ? null : this.eras[dp] ?? null)),
      }, reduced);
    });
  }
}
