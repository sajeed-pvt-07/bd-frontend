import { DOCUMENT } from '@angular/common';
import { Inject, Injectable } from '@angular/core';
import { BehaviorSubject } from 'rxjs';

@Injectable({
  providedIn: 'root'
})
export class ThemeService {

  private readonly storageKey = 'theme';
  private readonly darkClass = 'dark-theme';
  private readonly darkSubject = new BehaviorSubject(false);

  readonly isDark$ = this.darkSubject.asObservable();

  constructor(@Inject(DOCUMENT) private document: Document) {
    // Dark for everyone at first (the site is a night sky, and the birthday cake is a snowy night),
    // whatever the phone's own setting is. Once she picks a theme with the button, that sticks.
    const savedTheme = localStorage.getItem(this.storageKey);
    this.setDarkMode(savedTheme !== 'light');
  }

  toggleTheme() {
    this.setDarkMode(!this.darkSubject.value);
  }

  private setDarkMode(isDark: boolean) {
    this.document.documentElement.classList.toggle(this.darkClass, isDark);
    localStorage.setItem(this.storageKey, isDark ? 'dark' : 'light');
    this.darkSubject.next(isDark);
  }
}
