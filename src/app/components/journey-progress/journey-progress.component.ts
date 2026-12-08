import { Component, computed, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { ConfigService } from '../../services/config.service';
import { SeasonService } from '../../services/season.service';
import { fillTemplate } from '../../utils/fill-template';
import { JOURNEY_STAGES, progressOf, stageOf } from '../../utils/journey';

/**
 * A thin bar along the top showing how far into the journey she is, with a small "3 / 8",
 * so a long journey visibly has an end. Hidden on the welcome screen.
 */
@Component({
  selector: 'app-journey-progress',
  standalone: true,
  template: `
    @if (view(); as v) {
      <div
        class="journey-progress"
        role="progressbar"
        [attr.aria-label]="v.label"
        aria-valuemin="0"
        aria-valuemax="100"
        [attr.aria-valuenow]="v.percent"
      >
        <span class="journey-fill" [style.width.%]="v.percent"></span>
      </div>
      @if (v.label) {
        <span class="journey-step" aria-hidden="true">{{ v.label }}</span>
      }
    }
  `,
  styleUrl: './journey-progress.component.scss',
})
export class JourneyProgressComponent {
  private readonly router = inject(Router);
  private readonly configs = toSignal(inject(ConfigService).getConfigs(), { initialValue: new Map<string, string>() });
  private readonly seasons = toSignal(inject(SeasonService).seasons$, { initialValue: [] });
  private readonly url = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => event.urlAfterRedirects),
      startWith(this.router.url),
    ),
    { initialValue: this.router.url },
  );

  readonly view = computed(() => {
    const stage = stageOf(this.url());
    if (!stage || stage === 'home') return null;
    const seasons = this.seasons();
    const watched = seasons.filter((season) => season.watched).length;
    const percent = Math.round(progressOf(stage, watched, seasons.length) * 100);
    const step = JOURNEY_STAGES.indexOf(stage) + 1;
    const label = fillTemplate(this.configs().get('journey-progress-label'), { step, total: JOURNEY_STAGES.length });
    return { percent, label };
  });
}
