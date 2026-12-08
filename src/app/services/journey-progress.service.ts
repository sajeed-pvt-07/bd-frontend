import { Injectable, inject } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { filter } from 'rxjs';
import { isResumable, stageOf } from '../utils/journey';

const KEY = 'journey-resume-v1';

/**
 * Remembers the last journey page she reached, so the welcome screen can offer to continue
 * from there. Replaying the journey forgets it.
 */
@Injectable({ providedIn: 'root' })
export class JourneyProgressService {
  private readonly router = inject(Router);

  constructor() {
    this.router.events
      .pipe(filter((event): event is NavigationEnd => event instanceof NavigationEnd))
      .subscribe((event) => {
        const url = event.urlAfterRedirects;
        if (isResumable(stageOf(url))) this.write(url);
      });
  }

  /** Where to pick up, or null if there's nothing worth resuming. */
  resumeUrl(): string | null {
    try {
      const url = localStorage.getItem(KEY);
      return url && isResumable(stageOf(url)) ? url : null;
    } catch {
      return null;
    }
  }

  reset(): void {
    try {
      localStorage.removeItem(KEY);
    } catch {
      // Storage unavailable: nothing was saved either.
    }
  }

  private write(url: string): void {
    try {
      localStorage.setItem(KEY, url);
    } catch {
      // Private mode etc.: no resume, the journey still works.
    }
  }
}
