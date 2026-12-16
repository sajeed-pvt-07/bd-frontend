import { AsyncPipe } from '@angular/common';
import { Component, ElementRef, HostListener, ViewChild, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import confetti from 'canvas-confetti';
import { LucideAngularModule } from 'lucide-angular';
import {
  BehaviorSubject,
  catchError,
  combineLatest,
  map,
  of,
  shareReplay,
  switchMap,
  take,
  timer,
} from 'rxjs';
import { Greeting } from '../../models/Greeting';
import { User } from '../../models/User';
import { LoadingIndicatorComponent } from '../../components/loading-indicator/loading-indicator.component';
import { GreetingService } from '../../services/greeting.service';
import { UserService } from '../../services/user.service';
import { AnalyticsService } from '../../services/analytics.service';
import { ConfigService } from '../../services/config.service';
import { toSignal } from '@angular/core/rxjs-interop';

@Component({
  selector: 'app-greeting',
  imports: [AsyncPipe, LucideAngularModule, LoadingIndicatorComponent],
  templateUrl: './greeting.component.html',
  styleUrl: './greeting.component.scss',
})
export class GreetingComponent {
  private readonly activatedRoute = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly greetingService = inject(GreetingService);
  private readonly userService = inject(UserService);
  private readonly analyticsService = inject(AnalyticsService);
  private readonly configService = inject(ConfigService);
  private readonly configs = toSignal(this.configService.getConfigs(), { initialValue: new Map<string, string>() });
  private readonly navigationUserId = this.router.getCurrentNavigation()?.extras
    .state?.['userId'] as string | undefined;
  public greetingMessage: string = '';

  readonly hasError$ = new BehaviorSubject(false);
  readonly reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /** Handwritten letter (photos): the envelope is opened. Starts open for reduced motion. */
  readonly envelopeOpen = signal(this.reducedMotion);
  /** The letter page shown full screen, and whether it's zoomed in. */
  readonly zoomedPage = signal<number | null>(null);
  readonly zoomedIn = signal(false);
  /** Letter photos: show the handwritten pages, or the same letter typed (in case the writing is hard to read). */
  readonly letterView = signal<'handwritten' | 'typed'>('handwritten');
  readonly usersLoading$ = this.userService.getLoading();

  @ViewChild('greetingCard')
  set greetingCard(card: ElementRef<HTMLElement> | undefined) {
    if (!card) {
      return;
    }

    setTimeout(() => {
      card.nativeElement.focus({ preventScroll: true });
      card.nativeElement.scrollIntoView({ block: 'center', inline: 'nearest' });
    });
  }

  readonly username$ = this.activatedRoute.paramMap.pipe(
    map((params) => params.get('username') ?? ''),
  );

  readonly selectedUser$ = combineLatest([
    this.username$,
    this.userService.getUsers(),
  ]).pipe(
    map(
      ([username, users]) =>
        users.find((user) => user.name === username) ?? null,
    ),
    shareReplay(1),
  );

  readonly greeting$ = this.selectedUser$.pipe(
    switchMap((user) => {
      const userId = this.navigationUserId ?? user?.id ?? '';

      if (!userId) {
        this.hasError$.next(true);
        return of(null);
      }

      return this.greetingService
        .getGreetingByUserId(userId)
        .pipe(
          catchError(() => {
            this.hasError$.next(true);
            return of(this.getFallbackGreeting(user));
          }),
        )
    }),
    shareReplay(1),
  );

  readonly typedGreeting$ = this.greeting$.pipe(
    switchMap((greeting) => {
      if (!greeting) {
        return of({ text: '', isTyping: false });
      }

      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        return of({ text: greeting.message, isTyping: false });
      }

      return timer(0, 24).pipe(
        take(greeting.message.length + 1),
        map((characterCount) => ({
          text: greeting.message.slice(0, characterCount),
          isTyping: characterCount < greeting.message.length,
        })),
      );
    }),
    shareReplay(1),
  );

  /** The flap lifting and the letter sliding up, just before the pages appear. */
  readonly envelopeOpening = signal(false);

  openEnvelope(): void {
    if (this.envelopeOpen() || this.envelopeOpening()) return;
    this.analyticsService.track('LETTER_OPEN');
    this.envelopeOpening.set(true);
    setTimeout(() => {
      this.envelopeOpen.set(true);
      this.scrollToLetter();
    }, 950);
  }

  showLetter(view: 'handwritten' | 'typed'): void {
    this.letterView.set(view);
    this.scrollToLetter();
  }

  /**
   * Brings the letter to the top of the screen (the view switch first), so on a phone she
   * sees the letter straight away; the Continue button stays pinned at the bottom.
   */
  private scrollToLetter(): void {
    setTimeout(() => {
      const target = document.querySelector('.letter-view-switch, .letter-pages');
      target?.scrollIntoView({ block: 'start', behavior: this.reducedMotion ? 'auto' : 'smooth' });
    }, 60);
  }

  openPage(index: number): void {
    this.zoomedPage.set(index);
    this.zoomedIn.set(false);
  }

  closePage(): void {
    this.zoomedPage.set(null);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closePage();
  }

  /** "Page {n}" style labels from configs. */
  pageText(key: string, n: number, name = ''): string {
    return this.text(key, name).replace('{n}', String(n));
  }

  continueToTimeline(user: User | null) {
    if (!user) {
      this.router.navigate(['/user-selection']);
      return;
    }

    this.analyticsService.track('GREETING_CONTINUE');
    const continueToTimeline = () => {
      this.router.navigate(['/timeline', user.name], {
        state: { userId: user.id, greeted: true },
      });
    };

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      continueToTimeline();
      return;
    }

    this.launchConfetti();
    setTimeout(continueToTimeline, 700);
  }

  /** Page text from configs; {name} becomes the profile name. */
  text(key: string, name = ''): string {
    return (this.configs().get(key) ?? '').replace('{name}', name);
  }

  private getFallbackGreeting(user: User | null): Greeting {
    const name = user?.name ?? '';

    return {
      id: '',
      userId: user?.id ?? '',
      title: this.text('greeting-heading', name),
      message: this.text('greeting-fallback-message'),
      signature: this.text('greeting-signature'),
    };
  }

  private launchConfetti() {
    confetti({
      particleCount: 120,
      spread: 72,
      origin: { y: 0.72 },
      colors: ['#A6E3E9', '#3282B8', '#0F4C75', '#DBE2EF'],
    });
  }
}
