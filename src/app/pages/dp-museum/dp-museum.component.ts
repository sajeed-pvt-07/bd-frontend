import { AsyncPipe } from '@angular/common';
import { Component, ElementRef, EventEmitter, HostListener, NgZone, OnDestroy, Output, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { map, tap } from 'rxjs';
import { ConfigService } from '../../services/config.service';
import { DpEra, parseDpEras } from '../../utils/dp-eras';
import { fillTemplate } from '../../utils/fill-template';
import { MuseumScene } from './museum-scene';

/** The DP Museum: her DPs as framed exhibits in a 3D gallery, each with a funny plaque. */
@Component({
  selector: 'app-dp-museum',
  standalone: true,
  imports: [AsyncPipe],
  templateUrl: './dp-museum.component.html',
  styleUrl: './dp-museum.component.scss',
})
export class DpMuseumComponent implements OnDestroy {
  private readonly zone = inject(NgZone);
  private readonly router = inject(Router);
  private readonly canvasRef = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private scene: MuseumScene | null = null;
  private builtFor = '';
  private swipeStart: { x: number; y: number } | null = null;

  /** Inside the DP museum page: fired by continue / skip instead of navigating. */
  @Output() readonly done = new EventEmitter<void>();

  /** The exhibit the camera is standing at (null while walking). */
  readonly at = signal<number | null>(null);
  /** Where it's heading (for the arrows and counter). */
  readonly target = signal(0);
  readonly eras = signal<DpEra[]>([]);
  readonly failed = signal(false);

  readonly configs$ = inject(ConfigService)
    .getConfigs()
    .pipe(
      tap((configs) => setTimeout(() => this.build(parseDpEras(configs.get('dp-eras')).filter((era) => era.museum), configs.get('dp-museum-coming-soon') || ''))),
      map((configs) => configs),
    );

  text(template: string | undefined, values: Record<string, string | number> = {}): string {
    return fillTemplate(template, values);
  }

  get total(): number {
    return this.eras().length + 1;
  }

  go(step: number): void {
    if (!this.scene) return;
    const next = Math.max(0, Math.min(this.total - 1, this.target() + step));
    if (next === this.target()) return;
    this.target.set(next);
    this.scene.go(next);
  }

  @HostListener('document:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if (event.key === 'ArrowRight') this.go(1);
    if (event.key === 'ArrowLeft') this.go(-1);
  }

  pointerDown(event: PointerEvent): void {
    this.swipeStart = { x: event.clientX, y: event.clientY };
  }

  pointerUp(event: PointerEvent): void {
    if (!this.swipeStart) return;
    const dx = event.clientX - this.swipeStart.x;
    const dy = event.clientY - this.swipeStart.y;
    this.swipeStart = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      this.go(dx < 0 ? 1 : -1);
    } else if (Math.abs(dx) < 10 && Math.abs(dy) < 10) {
      // A tap walks on (the simplest thing to do on a phone).
      this.go(1);
    }
  }

  get embedded(): boolean {
    return this.done.observed;
  }

  continue(): void {
    if (this.done.observed) return this.done.emit();
    this.router.navigate(['/thank-you']);
  }

  ngOnDestroy(): void {
    this.scene?.dispose();
  }

  private build(eras: DpEra[], comingSoon: string): void {
    const canvas = this.canvasRef()?.nativeElement;
    const key = eras.map((era) => era.image).join('\n') + '|' + comingSoon;
    if (!canvas || !eras.length || key === this.builtFor) return;
    this.builtFor = key;
    this.eras.set(eras);
    this.scene?.dispose();
    this.target.set(0);
    this.at.set(null);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    try {
      this.zone.runOutsideAngular(() => {
        this.scene = new MuseumScene(canvas, eras.map((era) => era.image), comingSoon, {
          arrived: (index) => this.zone.run(() => this.at.set(index)),
        }, reduced);
      });
    } catch {
      // No WebGL: show the plaques as a simple list instead.
      this.failed.set(true);
    }
  }
}
