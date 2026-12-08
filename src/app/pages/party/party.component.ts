import { AsyncPipe } from '@angular/common';
import { Component, OnDestroy, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import confetti from 'canvas-confetti';
import { catchError, map, of } from 'rxjs';
import { Song } from '../../models/Song';
import { AnalyticsService } from '../../services/analytics.service';
import { JourneyProgressService } from '../../services/journey-progress.service';
import { ConfigService } from '../../services/config.service';
import { SongService } from '../../services/song.service';

/**
 * The very last stop: a party. A record spins in the middle while the "party" songs play
 * (admin → Songs, type party). Tap the record to play or pause; the playlist sits below.
 * The site's own music player is hidden on this page, so the two never play together.
 */
@Component({
  selector: 'app-party',
  standalone: true,
  imports: [AsyncPipe, RouterLink],
  templateUrl: './party.component.html',
  styleUrl: './party.component.scss',
})
export class PartyComponent implements OnDestroy {
  private readonly analyticsService = inject(AnalyticsService);
  private readonly journeyProgress = inject(JourneyProgressService);
  /**
   * Two players taking turns: one plays while the other quietly loads the next song, so
   * "next" (and a song ending) starts straight away instead of waiting for a download.
   */
  private readonly players = [new Audio(), new Audio()];
  private active = 0;
  private confettiDone = false;

  readonly configs$ = inject(ConfigService).getConfigs();
  readonly songs$ = inject(SongService)
    .getSongs()
    .pipe(
      map((songs) => {
        this.songs = songs.filter((song) => song.type === 'party');
        // The first song starts loading as soon as the page opens; the second one alongside.
        this.prepare(this.audio, 0);
        this.prepareNext();
        return { songs: this.songs, failed: false };
      }),
      catchError(() => of({ songs: [] as Song[], failed: true })),
    );

  private songs: Song[] = [];
  readonly current = signal(0);
  readonly playing = signal(false);
  readonly started = signal(false);
  /** How far into the song, 0 to 1. */
  readonly progress = signal(0);

  constructor() {
    for (const player of this.players) {
      player.preload = 'auto';
      // Only the player that's on matters; the standby one is just loading.
      const isActive = () => player === this.audio;
      player.addEventListener('play', () => isActive() && this.playing.set(true));
      player.addEventListener('pause', () => isActive() && this.playing.set(false));
      player.addEventListener('timeupdate', () => {
        if (isActive()) this.progress.set(player.duration ? player.currentTime / player.duration : 0);
      });
      player.addEventListener('ended', () => {
        if (!isActive()) return;
        this.track('SONG_END');
        this.next();
      });
    }
  }

  private get audio(): HTMLAudioElement {
    return this.players[this.active];
  }

  private get standby(): HTMLAudioElement {
    return this.players[1 - this.active];
  }

  ngOnDestroy(): void {
    for (const player of this.players) {
      player.pause();
      player.removeAttribute('src');
      player.load();
    }
  }

  /** Tapping the record (or the play button): start, pause or carry on. */
  toggle(): void {
    if (!this.songs.length) return;
    if (this.playing()) {
      this.audio.pause();
      this.track('SONG_PAUSE');
      return;
    }
    this.play();
  }

  playAt(index: number): void {
    if (index === this.current()) {
      this.toggle();
      return;
    }
    this.load(index);
    this.play();
  }

  next(): void {
    if (!this.songs.length) return;
    this.playAt((this.current() + 1) % this.songs.length);
  }

  previous(): void {
    if (!this.songs.length) return;
    // Like any player: a few seconds in, "previous" restarts the song.
    if (this.audio.currentTime > 3) {
      this.audio.currentTime = 0;
      return;
    }
    this.playAt((this.current() - 1 + this.songs.length) % this.songs.length);
  }

  /** Clicking along the progress bar jumps there. */
  seek(event: MouseEvent): void {
    const bar = event.currentTarget as HTMLElement;
    if (!this.audio.duration) return;
    const ratio = (event.clientX - bar.getBoundingClientRect().left) / bar.clientWidth;
    this.audio.currentTime = Math.min(Math.max(ratio, 0), 1) * this.audio.duration;
  }

  celebrate(): void {
    const colors = ['#ff4fa3', '#ffd23f', '#3ee6c1', '#7c5cff', '#ffffff'];
    const base = { particleCount: 70, spread: 75, startVelocity: 48, colors, disableForReducedMotion: true };
    confetti({ ...base, angle: 60, origin: { x: 0, y: 0.75 } });
    confetti({ ...base, angle: 120, origin: { x: 1, y: 0.75 } });
  }

  replayJourney(): void {
    this.analyticsService.track('JOURNEY_REPLAY');
    this.journeyProgress.reset();
  }

  /** Switches to song index: the standby player if it already has it loaded, else loads it now. */
  private load(index: number): void {
    this.audio.pause();
    const url = this.songs[index].r2Url;
    if (this.standby.getAttribute('src') === url) {
      this.active = 1 - this.active;
    } else {
      this.prepare(this.audio, index);
    }
    this.audio.currentTime = 0;
    this.current.set(index);
    this.progress.set(0);
    this.prepareNext();
  }

  /** The standby player starts loading the song after the current one. */
  private prepareNext(): void {
    if (this.songs.length < 2) return;
    this.prepare(this.standby, (this.current() + 1) % this.songs.length);
  }

  private prepare(player: HTMLAudioElement, index: number): void {
    const url = this.songs[index]?.r2Url;
    if (!url || player.getAttribute('src') === url) return;
    player.src = url;
    player.load();
  }

  private play(): void {
    this.audio.play().then(
      () => {
        this.started.set(true);
        this.track('SONG_PLAY');
        if (!this.confettiDone) {
          this.confettiDone = true;
          this.celebrate();
        }
      },
      () => this.playing.set(false),
    );
  }

  private track(type: 'SONG_PLAY' | 'SONG_PAUSE' | 'SONG_END'): void {
    const song = this.songs[this.current()];
    if (song) this.analyticsService.track(type, { song: song.name });
  }
}
