import { AsyncPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Component, inject } from '@angular/core';
import { Observable, map, of, shareReplay, switchMap, take, timer } from 'rxjs';
import { LoadingIndicatorComponent } from '../../components/loading-indicator/loading-indicator.component';
import { ConfigService } from '../../services/config.service';
import { AnalyticsService } from '../../services/analytics.service';
import { JourneyProgressService } from '../../services/journey-progress.service';
import { fillTemplate } from '../../utils/fill-template';

/** The whole ring takes about this long to fill, whatever the number of phrases. */
const RING_DURATION_MS = 36_000;
/** Each phrase stays in the centre at least this long (so many phrases still read)… */
const MIN_STEP_MS = 250;
/** …and at most this long (so a short list doesn't drag). */
const MAX_STEP_MS = 1_200;
/** Up to this many phrases the ring text keeps its full size; beyond it the text shrinks to fit. */
const FULL_SIZE_PHRASES = 100;

interface ThankYouViewModel {
  heading: string;
  phrases: string[];
  shownCount: number;
  activeIndex: number;
  progress: string;
  countText: string;
  /** 1 for up to 100 phrases, smaller for more, so neighbouring phrases don't overlap. */
  labelScale: number;
}

@Component({
  selector: 'app-thank-you',
  standalone: true,
  imports: [AsyncPipe, LoadingIndicatorComponent, RouterLink],
  templateUrl: './thank-you.component.html',
  styleUrl: './thank-you.component.scss',
})
export class ThankYouComponent {
  private readonly configService = inject(ConfigService);
  private readonly analyticsService = inject(AnalyticsService);
  private readonly journeyProgress = inject(JourneyProgressService);
  private readonly reducedMotion =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  private pinnedPhrase: string | null = null;
  private phraseCount = 0;

  readonly loading$ = this.configService.getLoading();
  readonly configs$ = this.configService.getConfigs();
  hoveredPhrase: string | null = null;

  readonly viewModel$: Observable<ThankYouViewModel> = this.configs$.pipe(
    switchMap((configs) => {
      const phrases = parsePhrases(configs.get('thank-you-phrases'));
      const count = phrases.length;
      this.phraseCount = count;
      const step = Math.min(MAX_STEP_MS, Math.max(MIN_STEP_MS, RING_DURATION_MS / Math.max(count, 1)));
      // One tick per phrase, then stop; with reduced motion the ring appears complete at once.
      const ticks$ = this.reducedMotion || count === 0 ? of(Math.max(count - 1, 0)) : timer(0, step).pipe(take(count));

      return ticks$.pipe(
        map((tick) => {
          const shownCount = Math.min(tick + 1, count);
          const activeIndex = Math.min(tick, Math.max(count - 1, 0));
          return {
            heading: fillTemplate(configs.get('thank-you-heading'), { n: count }),
            phrases,
            shownCount,
            activeIndex,
            progress: `${count ? (shownCount / count) * 360 : 0}deg`,
            countText: fillTemplate(configs.get('thank-you-count-text'), {
              n: String(activeIndex + 1).padStart(2, '0'),
            }),
            labelScale: count > FULL_SIZE_PHRASES ? Math.max(0.55, FULL_SIZE_PHRASES / count) : 1,
          };
        }),
      );
    }),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  phraseAngle(index: number): string {
    return `${this.angleOf(index)}deg`;
  }

  phraseFlips(index: number): boolean {
    const textAngle = (this.angleOf(index) - 90 + 360) % 360;
    return textAngle > 90 && textAngle < 270;
  }

  phraseTextAngle(index: number): string {
    return this.phraseFlips(index) ? '90deg' : '-90deg';
  }

  showPhraseDetails(phrase: string): void {
    this.hoveredPhrase = phrase;
  }

  hidePhraseDetails(phrase: string): void {
    if (this.pinnedPhrase !== phrase) {
      this.hoveredPhrase = null;
    }
  }

  togglePhraseDetails(phrase: string): void {
    if (window.matchMedia('(hover: none)').matches) {
      this.pinnedPhrase = this.pinnedPhrase === phrase ? null : phrase;
      this.hoveredPhrase = this.pinnedPhrase;
    }
  }

  replayJourney(): void {
    this.analyticsService.track('JOURNEY_REPLAY');
    this.journeyProgress.reset();
  }

  private angleOf(index: number): number {
    return this.phraseCount ? (index * 360) / this.phraseCount : 0;
  }
}

/** One phrase per non-empty line of the thank-you-phrases config. */
function parsePhrases(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(/\r?\n/)
    .map((phrase) => phrase.trim())
    .filter(Boolean);
}
