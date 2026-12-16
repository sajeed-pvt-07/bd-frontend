import {
  AfterViewInit,
  Component,
  ElementRef,
  HostListener,
  NgZone,
  OnDestroy,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import confetti from 'canvas-confetti';
import { LoadingIndicatorComponent } from '../../components/loading-indicator/loading-indicator.component';
import { AnalyticsService } from '../../services/analytics.service';
import { ConfigService } from '../../services/config.service';
import { MediaPlaybackService } from '../../services/media-playback.service';
import { BirthdayCelebrationComponent } from '../birthday-celebration/birthday-celebration.component';
import { BlowDetector } from './blow-detector';
import { CakeScene, CakeSceneEvent } from './scene/cake-scene';

type Phase = 'loading' | 'balloons' | 'rising' | 'wish' | 'listening' | 'blown' | 'knife' | 'cutting' | 'done';

interface Copy {
  key: Phase;
  eyebrow: string;
  title: string;
  text: string;
}

/** The site's dark-theme colours: lavender, soft lilac, white and a little pink. */
const CONFETTI_COLORS = ['#c4a1ff', '#a779e6', '#e6d5ff', '#ffffff', '#ffb3d1'];
/** On <html>: the site's dark theme, and the class that hides the theme button (see styles.scss). */
const DARK_THEME = 'dark-theme';
const THEME_LOCKED = 'theme-locked';
const BALLOONS = 3;
/** How the mic shows up to the music player, which pauses while it listens. */
const MIC_SOURCE = 'cake-mic';
/**
 * From the candles going out to the knife coming in (ms): the camera rises first to show her the
 * words on top of the cake.
 */
const CUT_DELAY = 4200;

/**
 * The birthday page (/birthday-celebration): a 3D cake on a snowy night. Pop the balloons, watch
 * the cake come down, make a wish and blow the candles out (into the mic, or with a tap), then cut
 * the first slice. When the browser can't do 3D, the classic 2D page shows here instead.
 */
@Component({
  selector: 'app-cake-celebration',
  standalone: true,
  imports: [LoadingIndicatorComponent, BirthdayCelebrationComponent],
  templateUrl: './cake-celebration.component.html',
  styleUrl: './cake-celebration.component.scss',
  // Default checking (not OnPush): the classic page inside runs on timers and plain fields, and
  // would freeze halfway under an OnPush parent.
})
export class CakeCelebrationComponent implements AfterViewInit, OnDestroy {
  private readonly ngZone = inject(NgZone);
  private readonly router = inject(Router);
  private readonly analytics = inject(AnalyticsService);
  private readonly mediaPlayback = inject(MediaPlaybackService);
  private readonly configs = toSignal(inject(ConfigService).getConfigs(), { initialValue: new Map<string, string>() });
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');

  /** The words piped on top of the cake: from config, and updated when it loads. */
  private readonly topWriting = effect(() => {
    const words = this.text('cake-top-text');
    if (words) this.scene?.setTopWriting(words);
  });

  /** The browser can't do 3D (or lost it midway): the classic 2D page is shown instead. */
  readonly classic = signal(false);
  readonly phase = signal<Phase>('loading');
  readonly popped = signal(0);
  readonly spun = signal(false);
  /** She has looked down on the cake's top herself, so that part of the hint can go too. */
  readonly lookedDown = signal(false);
  /** Whether the "turn it / look from above" chip still has something to teach her. */
  readonly showSpinHint = computed(() => !this.spun() || !this.lookedDown());
  readonly micLevel = signal(0);
  readonly micUnavailable = signal(false);
  readonly balloonSlots = Array.from({ length: BALLOONS }, (_, i) => i);

  /** The headline for the current moment. Re-created on each phase so it animates in. */
  readonly copy = computed<Copy[]>(() => {
    const phase = this.phase();
    const t = (key: string) => this.text(key);
    const lines: Partial<Record<Phase, [string, string, string?]>> = {
      balloons: ['cake-eyebrow', 'cake-balloon-title', 'cake-balloon-text'],
      rising: ['cake-eyebrow', 'cake-rising-text'],
      wish: ['cake-title', 'cake-wish-text'],
      listening: ['cake-title', 'cake-blow-now'],
      blown: ['cake-title', 'cake-candles-out'],
      knife: ['cake-title', 'cake-cut-text'],
      cutting: ['cake-title', 'cake-cut-text'],
      done: ['cake-title', 'cake-done-text', 'cake-done-hint'],
    };
    const line = lines[phase];
    if (!line) return [];
    // Knife and cutting share a headline, so it shouldn't re-animate between them.
    const key = phase === 'cutting' ? 'knife' : phase;
    return [{ key, eyebrow: t(line[0]), title: t(line[1]), text: line[2] ? t(line[2]) : '' }];
  });

  /** The "eggless" note shows once the cake is on screen and stays. */
  readonly showBadge = computed(() => !['loading', 'balloons'].includes(this.phase()));

  private scene: CakeScene | null = null;
  private readonly blowDetector = new BlowDetector();
  private readonly timers: number[] = [];
  /** Whether her own theme was already dark, so leaving the page puts it back as it was. */
  private wasDark: boolean | null = null;

  text(key: string): string {
    return this.configs().get(key) ?? '';
  }

  ngAfterViewInit(): void {
    // Swapped in a moment later, not while this view is still being checked.
    const fallBack = () => void Promise.resolve().then(() => this.ngZone.run(() => this.useClassicPage()));
    if (!supportsWebGL()) {
      fallBack();
      return;
    }
    const canvas = this.canvas()?.nativeElement;
    if (!canvas) return;
    this.lockDarkTheme();
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.ngZone.runOutsideAngular(() => {
      try {
        this.scene = new CakeScene(canvas, (event) => this.ngZone.run(() => this.onSceneEvent(event)), reducedMotion);
      } catch {
        fallBack();
        return;
      }
      this.scene.setTopWriting(this.text('cake-top-text'));
      // Phones that report tilt without asking (Android) peek around the cake as she tilts.
      // iPhones would show a permission pop-up for this, so they just swipe instead.
      const orientation = window.DeviceOrientationEvent as unknown as { requestPermission?: unknown } | undefined;
      if (orientation && typeof orientation.requestPermission !== 'function') this.scene.enableTilt();
    });
  }

  ngOnDestroy(): void {
    this.timers.forEach((timer) => window.clearTimeout(timer));
    this.stopListening();
    this.scene?.dispose();
    this.scene = null;
    this.restoreTheme();
  }

  /**
   * The snowy night only works in the dark: while the 3D cake is on screen the whole site (back,
   * info and music buttons too) wears the dark theme and the theme button is hidden. Her saved
   * choice isn't touched, so the next page is in her own theme again.
   */
  private lockDarkTheme(): void {
    const root = document.documentElement;
    this.wasDark = root.classList.contains(DARK_THEME);
    root.classList.add(DARK_THEME, THEME_LOCKED);
  }

  private restoreTheme(): void {
    if (this.wasDark === null) return;
    const root = document.documentElement;
    root.classList.remove(THEME_LOCKED);
    root.classList.toggle(DARK_THEME, this.wasDark);
    this.wasDark = null;
  }

  /**
   * Any key pops the next balloon, like on the classic page. Then the arrow keys turn the cake
   * (left, right) and look at it from above or in front (up, down).
   */
  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    // The classic page has its own keys.
    if (this.classic() || event.ctrlKey || event.altKey || event.metaKey) return;
    if (this.phase() !== 'balloons') {
      if (!this.scene) return;
      const turns: Record<string, () => void> = {
        ArrowUp: () => this.scene?.lookFromTop(true),
        ArrowDown: () => this.scene?.lookFromTop(false),
        ArrowLeft: () => this.scene?.nudgeSpin(-1),
        ArrowRight: () => this.scene?.nudgeSpin(1),
      };
      const turn = turns[event.key];
      if (!turn) return;
      event.preventDefault();
      turn();
      return;
    }
    if (event.repeat || ['Tab', 'Enter', ' ', 'Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
    this.popBalloon();
  }

  popBalloon(): void {
    this.scene?.popBalloon();
  }

  /** "Wish done": now listen for the blow. Tapping the candles always works as well. */
  async listenForBlow(): Promise<void> {
    if (this.phase() !== 'wish') return;
    this.phase.set('listening');
    // The music steps aside while the mic listens, so it can't count as a blow.
    this.mediaPlayback.started(MIC_SOURCE);
    const started = await this.ngZone.runOutsideAngular(() =>
      this.blowDetector.start(
        (level) => {
          this.micLevel.set(level);
          this.scene?.setWind(level);
        },
        () => this.ngZone.run(() => this.blowOut()),
      ),
    );
    if (!started) this.stopListening();
    if (!started && this.phase() === 'listening') {
      this.micUnavailable.set(true);
      this.phase.set('wish');
    }
  }

  private stopListening(): void {
    this.blowDetector.stop();
    this.scene?.setWind(0);
    this.mediaPlayback.stopped(MIC_SOURCE);
  }

  cut(): void {
    if (this.phase() !== 'knife') return;
    this.phase.set('cutting');
    void this.scene?.cut();
  }

  continue(): void {
    this.analytics.track('BIRTHDAY_COMPLETE');
    void this.router.navigate(['/user-selection']);
  }

  private blowOut(): void {
    if (this.phase() !== 'wish' && this.phase() !== 'listening') return;
    // Mic off straight away, then the music comes on for the celebration.
    this.stopListening();
    this.mediaPlayback.wantMusic();
    this.micLevel.set(0);
    this.phase.set('blown');
    void this.scene?.blowOut();
  }

  private onSceneEvent(event: CakeSceneEvent): void {
    switch (event.type) {
      case 'ready':
        this.phase.set('balloons');
        break;
      case 'balloon-popped':
        this.popped.set(BALLOONS - event.remaining);
        this.analytics.track('BIRTHDAY_BALLOON_POP');
        break;
      case 'rising':
        this.phase.set('rising');
        break;
      case 'candles-lit':
        this.phase.set('wish');
        break;
      case 'candle-tap':
        this.blowOut();
        break;
      case 'candles-out':
        this.analytics.track('CAKE_CANDLES_OUT');
        this.celebrate(140);
        this.timers.push(window.setTimeout(() => void this.scene?.prepareCut(), CUT_DELAY));
        break;
      case 'knife-ready':
        this.phase.set('knife');
        break;
      case 'swipe-cut':
        this.cut();
        break;
      case 'cut-done':
        this.analytics.track('CAKE_CUT');
        this.phase.set('done');
        this.celebrate(70);
        break;
      case 'spun':
        this.spun.set(true);
        break;
      case 'looked-down':
        this.lookedDown.set(true);
        break;
      case 'failed':
        this.useClassicPage();
        break;
    }
  }

  private celebrate(particleCount: number): void {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    void confetti({ particleCount, spread: 80, startVelocity: 38, origin: { y: 0.55 }, colors: CONFETTI_COLORS, disableForReducedMotion: true });
  }

  /** Swaps the 3D cake for the classic page, right here, without changing the URL. */
  private useClassicPage(): void {
    if (this.classic()) return;
    this.timers.forEach((timer) => window.clearTimeout(timer));
    this.stopListening();
    this.scene?.dispose();
    this.scene = null;
    // The classic page follows her own theme, and she can switch it there.
    this.restoreTheme();
    this.classic.set(true);
  }
}

function supportsWebGL(): boolean {
  try {
    const probe = document.createElement('canvas');
    const context = probe.getContext('webgl2') ?? probe.getContext('webgl');
    context?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!context;
  } catch {
    return false;
  }
}
