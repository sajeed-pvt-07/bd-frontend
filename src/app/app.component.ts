import { AsyncPipe, NgIf } from '@angular/common';
import { Component, DestroyRef, effect, inject, untracked } from '@angular/core';
import { NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { filter } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ConfigService } from './services/config.service';
import { ThemeService } from './services/theme.service';
import { UserService } from './services/user.service';
import { TourService } from './services/tour.service';
import { Location } from '@angular/common';
import { MusicPlayerComponent } from './components/music-player/music-player.component';
import { AnalyticsService } from './services/analytics.service';
import { SiteLockService } from './services/site-lock.service';
import { LockScreenComponent } from './components/lock-screen/lock-screen.component';
import { LoadingIndicatorComponent } from './components/loading-indicator/loading-indicator.component';
import { JourneyProgressComponent } from './components/journey-progress/journey-progress.component';
import { JourneyProgressService } from './services/journey-progress.service';




@Component({
  standalone: true,
  selector: 'app-root',
  imports: [
    JourneyProgressComponent,
    AsyncPipe,
    LucideAngularModule,
    RouterOutlet,
    MusicPlayerComponent,
    NgIf,
    LockScreenComponent,
    LoadingIndicatorComponent,
  ],
  templateUrl: './app.component.html',
  styleUrl: './app.component.scss',
})
export class AppComponent {
  private readonly configService = inject(ConfigService);
  private readonly themeService = inject(ThemeService);
  private readonly userService = inject(UserService);
  private readonly tourService = inject(TourService);
  private readonly analyticsService = inject(AnalyticsService);
  private readonly destroyRef = inject(DestroyRef);
  readonly siteLock = inject(SiteLockService);
  /** Started here so it records every page from the first navigation. */
  private readonly journeyProgress = inject(JourneyProgressService);

  isAdminPage = false;
  isPartyPage = false;

  constructor(public router: Router, private location: Location) {
    this.updateAdminRouteState();
    this.router.events
      .pipe(
        filter((event): event is NavigationEnd => event instanceof NavigationEnd),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(() => this.updateAdminRouteState());

    // Analytics and the welcome tour wait until we know whether the site or the lock screen shows,
    // so a locked visit is recorded as "countdown" and the tour never opens over the lock screen.
    effect(() => {
      if (!this.siteLock.ready()) return;
      const showingLock = this.siteLock.showingLock();
      untracked(() => {
        this.analyticsService.start();
        this.analyticsService.refreshPage();
        // The home page's tour is the welcome tour; each page's tour shows once per browser.
        if (!showingLock && !this.isAdminPage) this.tourService.showTourForCurrentPage();
      });
    });
  }

  title = 'emi-ka-budday';
  isDark$ = this.themeService.isDark$;

  ngOnInit() {
    this.themeService.isDark$.subscribe((isDark) => this.analyticsService.setTheme(isDark));
    this.siteLock.start();
    this.configService.getAllConfigs().subscribe();
    this.userService.getAllUsers().subscribe();
  }

  /** The lock never applies to /admin; elsewhere the site waits for the lock status. */
  get lockScreen(): 'lock' | 'loading' | null {
    if (this.isAdminPage) return null;
    if (!this.siteLock.ready()) return 'loading';
    return this.siteLock.showingLock() ? 'lock' : null;
  }

  toggleTheme() {
    this.themeService.toggleTheme();
  }

  startTour() {
    this.tourService.startTour();
  }

  get isHomePage() {
    return this.router.url === '/home';
  }

  private updateAdminRouteState(): void {
    // Before the first navigation finishes, router.url is still "/", so read the address bar.
    const url = this.router.navigated ? this.router.url : window.location.pathname;
    const firstSegment = url.split(/[?#]/, 1)[0].split('/').filter(Boolean)[0];
    this.isAdminPage = firstSegment === 'admin';
    // The party page plays its own songs, so the background music steps out there.
    this.isPartyPage = firstSegment === 'party';
  }

  navigateBack() {
      this.location.back();
  }
}
