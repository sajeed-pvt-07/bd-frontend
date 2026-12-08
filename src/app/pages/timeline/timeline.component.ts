import { AsyncPipe, DatePipe, NgClass, NgFor, NgIf, NgTemplateOutlet } from '@angular/common';
import { AfterViewInit, Component, DestroyRef, ElementRef, ViewChild, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import {
  NgxTimelineComponent,
  NgxTimelineEvent,
  NgxTimelineEventChangeSide,
  NgxTimelineEventGroup,
  NgxTimelineItem,
} from '@frxjs/ngx-timeline';
import { BehaviorSubject, catchError, combineLatest, map, of, shareReplay, switchMap, tap } from 'rxjs';
import { TimelineItem } from '../../models/TimelineItem';
import { LoadingIndicatorComponent } from '../../components/loading-indicator/loading-indicator.component';
import { TimelineMediaComponent } from '../../components/timeline-media/timeline-media.component';
import { TimelineService } from '../../services/timeline.service';
import { UserService } from '../../services/user.service';
import { ConfigService } from '../../services/config.service';
import { Season, SeasonService } from '../../services/season.service';
import { displayName, fillTemplate } from '../../utils/fill-template';

@Component({
  selector: 'app-timeline',
  imports: [AsyncPipe, DatePipe, NgClass, NgFor, NgIf, NgTemplateOutlet, NgxTimelineComponent, LoadingIndicatorComponent, TimelineMediaComponent],
  templateUrl: './timeline.component.html',
  styleUrl: './timeline.component.scss'
})
export class TimelineComponent implements AfterViewInit {

  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly timelineService = inject(TimelineService);
  private readonly userService = inject(UserService);
  private readonly seasonService = inject(SeasonService);
  private readonly destroyRef = inject(DestroyRef);
  readonly configs$ = inject(ConfigService).getConfigs();

  @ViewChild('ending') private endingRef?: ElementRef<HTMLElement>;
  private endingObserver?: IntersectionObserver;
  readonly endingInView = signal(false);
  private currentUserId?: string;
  private readonly navigationUserId = this.router.getCurrentNavigation()?.extras.state?.['userId'] as string | undefined;

  readonly timelineGroup = NgxTimelineEventGroup.MONTH_YEAR;
  readonly timelineChangeSide = NgxTimelineEventChangeSide.ON_DIFFERENT_DAY_IN_GROUP;
  readonly hasError$ = new BehaviorSubject(false);

  readonly username$ = this.activatedRoute.paramMap.pipe(
    map(params => params.get('username') ?? '')
  );

  readonly selectedUser$ = combineLatest([this.username$, this.userService.getUsers()]).pipe(
    map(([username, users]) => users.find(user => user.name === username) ?? null),
    shareReplay(1)
  );

  readonly userId$ = this.selectedUser$.pipe(
    map(user => this.navigationUserId ?? user?.id ?? '')
  );

  readonly timelineItems$ = this.userId$.pipe(
    tap(userId => (this.currentUserId = userId)),
    switchMap(userId => this.timelineService.getTimelineItemsByUserId(userId).pipe(
      catchError(() => {
        this.hasError$.next(true);
        return of([]);
      })
    )),
    // Start watching for "reached the end" only once the memories are on screen.
    tap(() => setTimeout(() => this.observeEnding())),
    shareReplay(1)
  );

  /** This profile's season, and the next one she hasn't finished (null when all are done). */
  readonly ending$ = combineLatest([this.seasonService.seasons$, this.userId$]).pipe(
    map(([seasons, userId]) => ({
      current: seasons.find(season => season.user.id === userId) ?? null,
      next: this.seasonService.nextUnwatched(seasons, userId),
    }))
  );

  readonly specialItems$ = this.timelineItems$.pipe(
    map(items => items.filter(item => item.special && !item.eventDate))
  );

  readonly undatedItems$ = this.timelineItems$.pipe(
    map(items => items.filter(item => !item.special && !item.eventDate))
  );

  readonly timelineEvents$ = this.timelineItems$.pipe(
    map(items => items
      .filter(item => item.eventDate)
      .map(item => this.toTimelineEvent(item))
    )
  );

  readonly viewModel$ = combineLatest([
    this.specialItems$,
    this.undatedItems$,
    this.timelineEvents$,
  ]).pipe(
    map(([specialItems, undatedItems, timelineEvents]) => ({ specialItems, undatedItems, timelineEvents }))
  );

  getItem(event: NgxTimelineItem): TimelineItem | null {
    return (event.eventInfo?.id as TimelineItem) ?? null;
  }

  ngAfterViewInit(): void {
    this.destroyRef.onDestroy(() => this.endingObserver?.disconnect());
  }

  readonly displayName = displayName;

  text(template: string | undefined, values: Record<string, string | number> = {}): string {
    return fillTemplate(template, values);
  }

  goToNextSeason(next: Season): void {
    this.userService.setSelectedUser(next.user);
    this.router.navigate(['/greeting', next.user.name], {
      state: { userId: next.user.id },
    });
  }

  private observeEnding(): void {
    const ending = this.endingRef?.nativeElement;
    if (!ending || typeof IntersectionObserver === 'undefined') return;
    this.endingObserver?.disconnect();
    // Keeps watching: the scroll cue hides while the ending is visible and returns if she scrolls back up.
    this.endingObserver = new IntersectionObserver(entries => {
      const visible = entries.some(entry => entry.isIntersecting);
      this.endingInView.set(visible);
      if (visible) this.seasonService.markWatched(this.currentUserId);
    });
    this.endingObserver.observe(ending);
  }

  /** After the seasons: the next-season trailer (it leads on to the thank-you page). */
  continueToNextSeason(): void {
    this.router.navigate(['/next-season']);
  }

  scrollToEnding(): void {
    document.getElementById('timeline-ending')?.scrollIntoView({
      behavior: 'smooth',
      block: 'center',
    });
  }

  private toTimelineEvent(item: TimelineItem): NgxTimelineEvent {
    return {
      timestamp: new Date(`${item.eventDate}T00:00:00`),
      title: item.title,
      description: item.description,
      id: item,
    };
  }
}
