import { AsyncPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Component, ElementRef, HostListener, NgZone, OnDestroy, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import confetti from 'canvas-confetti';
import { catchError, combineLatest, map, of } from 'rxjs';
import { LuckyDrawResult } from '../../models/LuckyDraw';
import { AnalyticsService } from '../../services/analytics.service';
import { ConfigService } from '../../services/config.service';
import { LuckyDrawService } from '../../services/lucky-draw.service';
import { parseDpEras } from '../../utils/dp-eras';
import { fillTemplate } from '../../utils/fill-template';
import { Gift, parseGifts, slicePath, stopRotation } from '../../utils/lucky-draw';
import { CardsScene } from './draw/cards-scene';
import { ClawScene } from './draw/claw-scene';
import { GachaScene } from './draw/gacha-scene';
import { DrawEvents, DrawPhase, DrawScene } from './draw/stage';
import { WheelScene, sliceColor } from './wheel-scene';

/** The ways the draw can look (admin picks one in the lucky-draw-style config). */
export const DRAW_STYLES = ['cards', 'gacha', 'claw', 'wheel'] as const;
export type DrawStyle = (typeof DRAW_STYLES)[number];

const CONFETTI_COLORS = ['#e8467c', '#f5a524', '#17b3a3', '#8b5cf6', '#ffd166', '#ffffff'];
const SPIN_MS = 5200;
const SPIN_MS_REDUCED = 1200;

/**
 * The surprise: a lucky draw in 3D (mystery cards, a capsule machine, a claw machine or a wheel,
 * whichever the admin picked). She plays once; the server picks the gift (really random, weighted
 * by admin), saves it and tells the admin. Coming back, her gift is showing.
 */
@Component({
  selector: 'app-lucky-draw',
  standalone: true,
  imports: [AsyncPipe, FormsModule],
  templateUrl: './lucky-draw.component.html',
  styleUrl: './lucky-draw.component.scss',
})
export class LuckyDrawComponent implements OnDestroy {
  private readonly router = inject(Router);
  private readonly luckyDraw = inject(LuckyDrawService);
  private readonly analytics = inject(AnalyticsService);
  private readonly zone = inject(NgZone);
  private readonly canvasRef = viewChild<ElementRef<HTMLCanvasElement>>('drawCanvas');
  /** ?style=cards|gacha|claw|wheel previews a style without changing the config. */
  private readonly styleParam = inject(ActivatedRoute).snapshot.queryParamMap.get('style');
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** The 3D draw (null until built, or when WebGL isn't available: then the flat wheel shows). */
  private scene: DrawScene | null = null;
  private builtFor = '';

  readonly radius = 100;
  readonly reducedMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  readonly spinMs = this.reducedMotion ? SPIN_MS_REDUCED : SPIN_MS;

  readonly rotation = signal(0);
  readonly state = signal<'ready' | 'spinning' | 'done'>('ready');
  readonly result = signal<LuckyDrawResult | null>(null);
  readonly failed = signal(false);
  /** Which style is showing, and the scene's step (for the hint under it). */
  readonly style = signal<DrawStyle>('cards');
  readonly phase = signal<DrawPhase>('ready');
  /** The server has been asked (cards: after her pick). */
  readonly revealing = signal(false);
  /** The gift in the showcase whose "why" bubble is open (hover, focus or tap). */
  readonly openWhy = signal<number | null>(null);
  /** No WebGL: show the flat SVG wheel instead. */
  readonly flat = signal(false);
  /** Choosing (e.g. the gift card's store): the typed text, saving state, error. */
  choiceDraft = '';
  readonly choosing = signal(false);
  readonly choiceSaving = signal(false);
  readonly choiceError = signal(false);

  private gifts: Gift[] = [];
  /** What the scene is built from: set when the configs arrive. */
  private readonly sceneInput = signal<{ gifts: Gift[]; hub: string | null; style: DrawStyle } | null>(null);

  constructor() {
    // Build the scene once both the canvas and the configs are there (and again if they change).
    effect(() => {
      const canvas = this.canvasRef();
      const input = this.sceneInput();
      if (canvas && input) untracked(() => this.build(input.hub));
    });
  }

  readonly viewModel$ = combineLatest([
    inject(ConfigService).getConfigs(),
    this.luckyDraw.current().pipe(catchError(() => of(null))),
  ]).pipe(
    map(([configs, saved]) => {
      this.gifts = parseGifts(configs.get('lucky-draw-gifts'));
      const hub = parseDpEras(configs.get('dp-eras'))[0]?.image ?? null;
      if (saved && this.state() === 'ready') {
        // Already spun: the wheel rests on her gift.
        this.rotation.set(this.restingRotation(saved.giftIndex));
        this.result.set(saved);
        this.state.set('done');
      }
      const wanted = (this.styleParam || configs.get('lucky-draw-style') || 'cards').trim().toLowerCase();
      this.style.set((DRAW_STYLES as readonly string[]).includes(wanted) ? (wanted as DrawStyle) : 'cards');
      queueMicrotask(() => this.sceneInput.set({ gifts: this.gifts, hub, style: this.style() }));
      return { configs, gifts: this.gifts, hub };
    }),
  );

  text(template: string | undefined, values: Record<string, string | number> = {}): string {
    return fillTemplate(template, values);
  }

  path(index: number, count: number): string {
    return slicePath(index, count, this.radius);
  }

  color(index: number, count: number): string {
    return sliceColor(index, count);
  }

  /** Middle of slice i, in degrees clockwise from the top. */
  middle(index: number, count: number): number {
    return ((index + 0.5) * 360) / count;
  }

  shortName(name: string, count: number): string {
    const max = count > 8 ? 10 : count > 5 ? 13 : 16;
    return name.length > max ? name.slice(0, max - 1) + '…' : name;
  }

  /** The main button (or a swipe on the wheel): start the show. */
  /** A gift card in the scene that's hovered or tapped (its "why" shows above it). */
  readonly peek = signal<{ index: number; x: number; y: number } | null>(null);

  /** The bubble's sideways nudge so it stays inside the stage (which is at most 480px wide). */
  peekShift(x: number, stage: HTMLElement): number {
    const width = stage.clientWidth;
    const half = Math.min(260, window.innerWidth * 0.8) / 2;
    return Math.round(Math.min(Math.max(x, half + 6), width - half - 6) - x);
  }

  /** Sideways nudge (px) that keeps the open bubble on screen. */
  readonly whyShift = signal(0);

  showWhy(index: number, target: EventTarget | null): void {
    const element = target as HTMLElement | null;
    if (element) {
      const rect = element.getBoundingClientRect();
      const viewport = document.documentElement.clientWidth;
      const half = Math.min(260, viewport * 0.8) / 2;
      const centre = rect.left + rect.width / 2;
      const clamped = Math.min(Math.max(centre, half + 8), viewport - half - 8);
      this.whyShift.set(Math.round(clamped - centre));
    }
    this.openWhy.set(index);
  }

  /** A tap anywhere outside the showcase closes the bubble (touch has no mouseleave). */
  @HostListener('document:pointerdown', ['$event'])
  closeWhy(event: PointerEvent): void {
    if (this.openWhy() !== null && !(event.target as Element | null)?.closest?.('.lucky-showcase-item')) this.openWhy.set(null);
  }

  spin(): void {
    if (this.state() === 'spinning' || !this.gifts.length) return;
    this.failed.set(false);
    if (this.scene) {
      this.state.set('spinning');
      // The scene asks for the server's pick (events.go) when it's ready for it.
      this.zone.runOutsideAngular(() => this.scene!.begin());
      return;
    }
    this.state.set('spinning');
    this.go();
  }

  /** Asks the server for her gift, then lets the scene play it out. */
  private go(): void {
    this.state.set('spinning');
    this.revealing.set(true);
    this.analytics.track('LUCKY_DRAW_SPIN');
    const scene = this.scene;
    this.luckyDraw.spin().subscribe({
      next: (result) => {
        const count = this.gifts.length;
        const index = result.giftIndex >= 0 && result.giftIndex < count ? result.giftIndex : 0;
        if (scene) {
          this.zone.runOutsideAngular(() => scene.reveal(index).then(() => this.zone.run(() => this.finish(result))));
          return;
        }
        this.rotation.set(stopRotation(index, count, Math.random(), this.rotation(), this.reducedMotion ? 2 : 6));
        this.timer = setTimeout(() => this.finish(result), this.spinMs + 150);
      },
      error: () => {
        this.revealing.set(false);
        this.zone.runOutsideAngular(() => scene?.abort());
        this.failed.set(true);
        this.phase.set('ready');
        this.state.set(this.result() ? 'done' : 'ready');
      },
    });
  }

  /** The won gift's details from the list (why, choices), matched by position. */
  wonGift(result: LuckyDrawResult): Gift | null {
    const gift = this.gifts[result.giftIndex];
    return gift && gift.name === result.gift ? gift : (this.gifts.find((g) => g.name === result.gift) ?? null);
  }

  editChoice(current: string | null | undefined): void {
    this.choiceDraft = current ?? '';
    this.choosing.set(true);
  }

  pickChoice(choice: string): void {
    this.choiceDraft = choice;
    this.saveChoice();
  }

  saveChoice(): void {
    const choice = this.choiceDraft.trim().replace(/\s+/g, ' ').slice(0, 60);
    const current = this.result();
    if (!choice || !current || this.choiceSaving()) return;
    this.choiceSaving.set(true);
    this.choiceError.set(false);
    this.luckyDraw.choose(choice).subscribe({
      next: (saved) => {
        this.choiceSaving.set(false);
        this.choosing.set(false);
        this.result.set({ ...(saved ?? current), choice, practice: saved?.practice ?? current.practice });
      },
      error: () => {
        this.choiceSaving.set(false);
        this.choiceError.set(true);
      },
    });
  }

  continue(): void {
    this.router.navigate(['/party']);
  }

  ngOnDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
    this.scene?.dispose();
  }

  private build(hub: string | null): void {
    const canvas = this.canvasRef()?.nativeElement;
    const key = this.gifts.map((gift) => `${gift.emoji}|${gift.name}|${gift.image}`).join('\n') + '|' + hub + '|' + this.style();
    if (!canvas || !this.gifts.length || key === this.builtFor || this.flat()) return;
    this.builtFor = key;
    this.scene?.dispose();
    this.scene = null;
    try {
      this.zone.runOutsideAngular(() => {
        const events: DrawEvents = {
          go: () => this.zone.run(() => this.go()),
          peek: (peek) => this.zone.run(() => this.peek.set(peek)),
          phase: (phase) =>
            this.zone.run(() => {
              this.phase.set(phase);
              if (phase !== 'ready' && this.state() === 'ready') this.state.set('spinning');
            }),
        };
        const gifts = this.gifts.map(({ emoji, name, image }) => ({ emoji, name, image }));
        const reduced = this.reducedMotion;
        switch (this.style()) {
          case 'gacha':
            this.scene = new GachaScene(canvas, gifts, events, reduced);
            break;
          case 'claw':
            this.scene = new ClawScene(canvas, gifts, events, reduced);
            break;
          case 'wheel':
            this.scene = new WheelScene(canvas, gifts, hub, events, reduced);
            break;
          default:
            this.scene = new CardsScene(canvas, gifts, hub, events, reduced);
        }
      });
    } catch {
      this.flat.set(true);
      return;
    }
    const won = this.result();
    if (won && this.state() === 'done') {
      const index = won.giftIndex >= 0 && won.giftIndex < this.gifts.length ? won.giftIndex : -1;
      if (index >= 0) this.zone.runOutsideAngular(() => this.scene!.showWon(index));
    }
    this.syncInteractive();
  }

  /** The scene can be played until she has her gift (admin practice spins can go again). */
  private syncInteractive(): void {
    const done = this.state() === 'done' && !this.result()?.practice;
    this.scene?.setInteractive(!done);
  }

  private finish(result: LuckyDrawResult): void {
    this.timer = null;
    this.result.set(result);
    this.state.set('done');
    this.phase.set('done');
    this.revealing.set(false);
    this.syncInteractive();
    const colors = CONFETTI_COLORS;
    const base = { particleCount: 80, spread: 80, startVelocity: 50, colors, disableForReducedMotion: true };
    confetti({ ...base, angle: 60, origin: { x: 0, y: 0.7 } });
    confetti({ ...base, angle: 120, origin: { x: 1, y: 0.7 } });
    // Let her see the moment, then bring the gift card into view.
    this.timer = setTimeout(() => {
      this.timer = null;
      document.querySelector('.lucky-result')?.scrollIntoView({ behavior: this.reducedMotion ? 'auto' : 'smooth', block: 'center' });
    }, 1400);
  }

  private restingRotation(index: number): number {
    const count = this.gifts.length;
    if (!count || index < 0 || index >= count) return 0;
    return stopRotation(index, count, 0.5, 0, 0);
  }
}
