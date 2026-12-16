import { Injectable, NgZone, inject } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { Driver, PopoverDOM, driver } from 'driver.js';
import { filter, firstValueFrom } from 'rxjs';
import { TOUR_LAYOUTS, TourName } from '../config/tour-config';
import { buildTourSteps, TourStep } from '../utils/tour-steps';
import { AnalyticsService } from './analytics.service';
import { ConfigService } from './config.service';
import { SiteLockService } from './site-lock.service';

const READY_POLL_MS = 500;
const READY_TRIES = 60;

/** Page → tour, plus the element that must be on screen before the automatic tour may start. */
const PAGE_TOURS: { match: (url: string) => boolean; ready: string; tour: () => TourName }[] = [
  { match: (url) => url === '/' || url.startsWith('/home'), ready: 'body', tour: () => 'welcome' },
  {
    // The 3D cake, or the classic page standing in for it when the browser can't do 3D.
    match: (url) => url.startsWith('/birthday-celebration'),
    ready: '.cake-stage.is-ready, .balloon-field',
    tour: () => (document.querySelector('.balloon-field') ? 'birthday-celebration' : 'cake'),
  },
  { match: (url) => url.startsWith('/user-selection'), ready: '.users', tour: () => 'user-selection' },
  { match: (url) => url.startsWith('/greeting'), ready: '.continue-button', tour: () => 'greeting' },
  { match: (url) => url.startsWith('/timeline'), ready: '.timeline-page', tour: () => 'timeline' },
  { match: (url) => url.startsWith('/next-season'), ready: '.season-header', tour: () => 'next-season' },
  {
    match: (url) => url.startsWith('/thank-you'),
    ready: '.thank-you-page',
    tour: () => (document.querySelector('.thank-you-wheel') ? 'thank-you' : 'thank-you-fallback'),
  },
  { match: (url) => url.startsWith('/dp-eras'), ready: '.dp-strip', tour: () => 'dp-eras' },
  { match: (url) => url.startsWith('/lucky-draw'), ready: '.wheel-area, .lucky-empty', tour: () => 'lucky-draw' },
  { match: (url) => url.startsWith('/write-back'), ready: '.write-back-card', tour: () => 'write-back' },
  {
    match: (url) => url.startsWith('/open-when'),
    ready: '.notes-header',
    tour: () => (document.querySelector('.note-card') ? 'open-when' : 'open-when-empty'),
  },
  // Waits for the songs, so the tour can point at the record.
  { match: (url) => url.startsWith('/party'), ready: '.party-turntable, .party-empty', tour: () => 'party' },
];

/**
 * Guided tours (driver.js). Each page's tour runs once on its first visit; the ⓘ button
 * reruns the current page's tour. All wording comes from configs (see tour-config.ts).
 */
@Injectable({ providedIn: 'root' })
export class TourService {
  private readonly ngZone = inject(NgZone);
  private readonly router = inject(Router);
  private readonly analyticsService = inject(AnalyticsService);
  private readonly configService = inject(ConfigService);
  private readonly siteLock = inject(SiteLockService);

  private driverInstance: Driver | null = null;
  private waitingFor: (typeof PAGE_TOURS)[number] | null = null;
  /** Tours already shown in this browser, so each page explains itself once, not on every visit. */
  private readonly seen = loadSeenTours();

  constructor() {
    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event) => this.showPageSpecificTour(event.urlAfterRedirects));
  }

  /** Runs the current page's automatic tour if it hasn't run yet (used when the lock screen lifts). */
  showTourForCurrentPage(): void {
    this.showPageSpecificTour(this.router.url);
  }

  /** Welcome tour, shown on the very first visit. */
  startWelcomeTour(): void {
    if (this.seen.has('welcome') || this.driverInstance || this.siteHidden()) return;
    if (this.runTour('welcome')) this.markSeen('welcome');
  }

  /** The ⓘ button: the tour for whatever page is showing. */
  startTour(): void {
    const page = PAGE_TOURS.find((entry) => entry.match(this.router.url));
    this.runTour(page ? page.tour() : 'welcome');
  }

  endTour(): void {
    this.driverInstance?.destroy();
    this.driverInstance = null;
  }

  resetTour(): void {
    this.driverInstance?.drive();
  }

  /** Lets every page tour show again automatically in this browser. */
  resetCompletedTours(): void {
    this.seen.clear();
    saveSeenTours(this.seen);
  }

  private markSeen(name: TourName): void {
    this.seen.add(name);
    saveSeenTours(this.seen);
  }

  private showPageSpecificTour(url: string): void {
    const page = PAGE_TOURS.find((entry) => entry.match(url));
    if (!page || this.waitingFor === page) return;
    this.waitingFor = page;
    void this.waitAndRun(page).finally(() => {
      if (this.waitingFor === page) this.waitingFor = null;
    });
  }

  /**
   * Waits for the tour text (configs) and for the page's key element, then runs the tour once.
   * Gives up if she leaves the page first. Pages like the greeting only show their button after
   * the note has typed out, so the tour starts once she has read it.
   */
  private async waitAndRun(page: (typeof PAGE_TOURS)[number]): Promise<void> {
    await firstValueFrom(this.configService.getLoading().pipe(filter((loading) => !loading)));
    for (let tries = 0; tries < READY_TRIES; tries++) {
      await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS));
      // Go by the page showing *now*: the first call can come while the address is still "/".
      if (PAGE_TOURS.find((entry) => entry.match(this.router.url)) !== page) return;
      // Never over the countdown / lock screen; the app calls showTourForCurrentPage() once the site shows.
      if (this.siteHidden()) return;
      if (!document.querySelector(page.ready)) continue;
      const name = page.tour();
      if (this.seen.has(name)) return;
      if (this.runTour(name)) this.markSeen(name);
      return;
    }
  }

  private siteHidden(): boolean {
    return !this.siteLock.ready() || this.siteLock.showingLock();
  }

  private text(key: string, fallback = ''): string {
    return this.configService.configsSubject.value.get(key) ?? fallback;
  }

  /** Starts a tour; false when it has no steps (no text configured, or nothing to point at). */
  private runTour(name: TourName): boolean {
    if (this.driverInstance) return false;
    const steps: TourStep[] = buildTourSteps(TOUR_LAYOUTS[name], this.text(`tour-${name}`), (selector) =>
      !!document.querySelector(selector),
    );
    if (!steps.length) return false;

    this.analyticsService.track('TOUR_START');
    const skipLabel = this.text('tour-button-skip', 'Skip');
    const labelSkip = (popover: PopoverDOM): void => {
      popover.closeButton.textContent = skipLabel;
      popover.closeButton.setAttribute('aria-label', skipLabel);
      popover.closeButton.classList.add('driver-popover-skip-button');
      popover.title.style.paddingRight = '84px';
    };

    this.ngZone.runOutsideAngular(() => {
      const driverObj = driver({
        allowClose: true,
        showButtons: ['next', 'previous', 'close'],
        onPopoverRender: labelSkip,
        overlayOpacity: 0.5,
        smoothScroll: true,
        animate: true,
        showProgress: steps.length > 1,
        progressText: '{{current}} / {{total}}',
        nextBtnText: this.text('tour-button-next', 'Next →'),
        prevBtnText: this.text('tour-button-prev', '← Back'),
        doneBtnText: this.text('tour-button-done', 'Done'),
        steps,
        onCloseClick: () => {
          this.analyticsService.track('TOUR_SKIP');
          this.endTour();
        },
        onDestroyed: () => {
          this.driverInstance = null;
        },
      });
      this.driverInstance = driverObj;
      driverObj.drive();
    });
    return true;
  }
}

const SEEN_KEY = 'tours-seen-v1';

function loadSeenTours(): Set<TourName> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
    return new Set(Array.isArray(value) ? (value as TourName[]) : []);
  } catch {
    return new Set();
  }
}

function saveSeenTours(seen: Set<TourName>): void {
  try {
    localStorage.setItem(SEEN_KEY, JSON.stringify([...seen]));
  } catch {
    // Storage blocked: tours simply show again next time.
  }
}
