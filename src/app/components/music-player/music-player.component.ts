import { toSignal } from '@angular/core/rxjs-interop';
import { ConfigService } from '../../services/config.service';
import { NgClass, NgFor, NgIf } from '@angular/common';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { Subscription } from 'rxjs';
import { LucideAngularModule } from 'lucide-angular';
import { Song } from '../../models/Song';
import { SongService } from '../../services/song.service';
import { AnalyticsService } from '../../services/analytics.service';
import { MediaPlaybackService } from '../../services/media-playback.service';

/** Events that count as her tapping or typing, which lets the music make sound. */
const UNLOCK_EVENTS = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const;

@Component({
  selector: 'app-music-player',
  standalone: true,
  imports: [LucideAngularModule, NgClass, NgFor, NgIf],
  templateUrl: './music-player.component.html',
  styleUrl: './music-player.component.scss',
})
export class MusicPlayerComponent implements OnInit, OnDestroy {
  private readonly songService = inject(SongService);
  private readonly configs = toSignal(inject(ConfigService).getConfigs(), { initialValue: new Map<string, string>() });
  readonly nowPlayingLabel = () => this.configs().get('music-now-playing') ?? '';
  private readonly analyticsService = inject(AnalyticsService);
  private readonly mediaPlayback = inject(MediaPlaybackService);
  private readonly audio = new Audio();
  private mediaSubscription?: Subscription;
  /** True when the music was paused only because timeline media started playing. */
  private pausedForMedia = false;
  private mediaIsPlaying = false;
  private autoPlay = false;
  private waitingForInteraction = false;
  private readonly unlockPlayback = () => this.playAfterInteraction();
  /** She paused the music herself: nothing starts it again until she does. */
  private pausedByHer = false;
  private wishSubscription?: Subscription;

  songs: Song[] = [];
  currentIndex = 0;
  isPlaying = false;
  isLoading = true;
  hasError = false;
  currentTime = 0;
  duration = 0;
  volume = 0.5;
  isExpanded = false;
  /** The open player folds back into its icon after this long untouched, so it doesn't cover the page. */
  static readonly AUTO_CLOSE_MS = 15_000;
  private autoCloseTimer?: ReturnType<typeof setTimeout>;

  ngOnInit() {
    this.audio.preload = 'auto';
    this.audio.muted = true;
    this.audio.volume = this.volume;
    this.registerAudioEvents();
    this.mediaSubscription = this.mediaPlayback.anyPlaying$.subscribe((playing) => this.onMediaPlaying(playing));
    this.wishSubscription = this.mediaPlayback.musicWanted$.subscribe(() => this.onMusicWanted());

    this.songService.getSongs().subscribe({
      next: (songs) => {
        this.songs = songs
          .filter((song) => song.type === 'bgm')
          .sort((a, b) => a.priority - b.priority);
        this.isLoading = false;

        if (this.currentSong) {
          this.autoPlay = true;
          this.loadCurrentSong();
        }
      },
      error: () => {
        this.isLoading = false;
        this.hasError = true;
      },
    });
  }

  ngOnDestroy() {
    clearTimeout(this.autoCloseTimer);
    this.mediaSubscription?.unsubscribe();
    this.wishSubscription?.unsubscribe();
    this.removeUnlockListeners();
    this.audio.pause();
    this.audio.src = '';
  }

  get currentSong() {
    return this.songs[this.currentIndex];
  }

  toggleExpanded() {
    this.isExpanded = !this.isExpanded;
    if (this.isExpanded) {
      this.restartAutoClose();
    } else {
      clearTimeout(this.autoCloseTimer);
    }
  }

  /** Any touch, click, key, scroll or mouse move on the open player starts the 15 seconds again. */
  restartAutoClose() {
    clearTimeout(this.autoCloseTimer);
    if (!this.isExpanded) return;
    this.autoCloseTimer = setTimeout(() => this.autoClose(), MusicPlayerComponent.AUTO_CLOSE_MS);
  }

  private autoClose() {
    if (!this.isExpanded) return;
    // If she was using the keyboard inside the player, keep her focus on the icon it folds into.
    const hadFocus = !!document.activeElement?.closest('.music-player');
    this.isExpanded = false;
    if (hadFocus) {
      setTimeout(() => (document.querySelector('.music-player-toggle') as HTMLElement | null)?.focus());
    }
  }

  togglePlayback() {
    if (!this.currentSong) {
      return;
    }

    if (this.isPlaying) {
      this.pausedForMedia = false;
      this.pausedByHer = true;
      this.audio.pause();
      return;
    }

    this.playAudible();
  }

  playSong(index: number) {
    if (index === this.currentIndex) {
      this.togglePlayback();
      return;
    }

    this.currentIndex = index;
    this.loadCurrentSong();
    this.playAudible();
  }

  playPrevious() {
    if (!this.songs.length) {
      return;
    }

    this.currentIndex =
      (this.currentIndex - 1 + this.songs.length) % this.songs.length;
    this.loadCurrentSong();
    this.playAudible();
  }

  playNext() {
    if (!this.songs.length) {
      return;
    }

    this.currentIndex = (this.currentIndex + 1) % this.songs.length;
    this.loadCurrentSong();
    this.playAudible();
  }

  seek(event: Event) {
    const input = event.target as HTMLInputElement;
    this.audio.currentTime = Number(input.value);
  }

  setVolume(event: Event) {
    const input = event.target as HTMLInputElement;
    this.volume = Number(input.value);
    this.audio.volume = this.volume;
  }

  formatTime(value: number) {
    if (!Number.isFinite(value)) {
      return '0:00';
    }

    const minutes = Math.floor(value / 60);
    const seconds = Math.floor(value % 60)
      .toString()
      .padStart(2, '0');
    return `${minutes}:${seconds}`;
  }

  private loadCurrentSong() {
    this.hasError = false;
    this.currentTime = 0;
    this.duration = 0;
    this.audio.src = this.currentSong.r2Url;
    this.audio.load();

    // Fallback: try to play after a short delay if autoPlay is set
    if (this.autoPlay) {
      setTimeout(() => {
        if (this.autoPlay) {
          this.tryAutoplay();
        }
      }, 500);
    }
  }

  private registerAudioEvents() {
    this.audio.addEventListener('play', () => {
      this.isPlaying = true;
      if (!this.audio.muted && this.currentSong) {
        this.analyticsService.track('SONG_PLAY', { song: this.currentSong.name });
      }
    });
    this.audio.addEventListener('pause', () => {
      this.isPlaying = false;
      if (this.currentSong) {
        this.analyticsService.track('SONG_PAUSE', { song: this.currentSong.name });
      }
    });
    this.audio.addEventListener('timeupdate', () => {
      this.currentTime = this.audio.currentTime;
    });
    this.audio.addEventListener('loadedmetadata', () => {
      this.duration = this.audio.duration;
    });
    this.audio.addEventListener('canplay', () => {
      if (this.autoPlay) {
        this.tryAutoplay();
      }
    });
    this.audio.addEventListener('ended', () => {
      if (this.currentSong) {
        this.analyticsService.track('SONG_END', { song: this.currentSong.name });
      }
      this.playNext();
    });
    this.audio.addEventListener('error', () => {
      this.isPlaying = false;
      this.hasError = true;
    });
  }

  private tryAutoplay() {
    this.autoPlay = false;
    this.audio.muted = true;
    this.audio.play()
      .then(() => this.waitForInteractionToUnmute())
      .catch(() => this.waitForInteractionToPlay());
  }

  private onMediaPlaying(playing: boolean) {
    this.mediaIsPlaying = playing;
    if (playing && this.isPlaying) {
      this.pausedForMedia = true;
      this.audio.pause();
    } else if (!playing && this.pausedForMedia) {
      this.playAudible();
    }
  }

  /** A page asks for the music now (e.g. the candles are out), unless she turned it off. */
  private onMusicWanted() {
    if (!this.currentSong || this.pausedByHer || this.mediaIsPlaying) return;
    if (this.isPlaying && !this.audio.muted) return;
    this.playAudible();
  }

  private playAudible() {
    // Any explicit play (hers or the resume after media) ends the media pause.
    this.pausedForMedia = false;
    this.pausedByHer = false;
    this.removeUnlockListeners();
    this.audio.muted = false;
    this.audio.play().catch(() => {
      this.isPlaying = false;
      this.waitForInteractionToPlay();
    });
  }

  private waitForInteractionToUnmute() {
    this.waitForInteraction(() => {
      this.audio.muted = false;
      // Some phones pause a muted track when it's unmuted: start it properly instead.
      if (this.audio.paused && !this.mediaIsPlaying) {
        this.playAudible();
        return;
      }
      // Her first tap may be the play button of a timeline video: keep the music out of its way.
      if (this.mediaIsPlaying) {
        this.pausedForMedia = true;
        this.audio.pause();
      }
    });
  }

  private waitForInteractionToPlay() {
    this.waitForInteraction(() => this.playAudible());
  }

  private waitForInteraction(action: () => void) {
    if (this.waitingForInteraction) {
      return;
    }

    this.waitingForInteraction = true;
    this.unlockAction = action;
    for (const type of UNLOCK_EVENTS) window.addEventListener(type, this.unlockPlayback, { capture: true, passive: true });
  }

  private unlockAction: (() => void) | null = null;

  private playAfterInteraction() {
    // Browsers only allow sound after a real tap or key press. On phones a finger going down
    // doesn't count yet (lifting it does), so wait for an event that does.
    const activation = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation;
    if (activation && !activation.isActive) return;
    const action = this.unlockAction;
    this.removeUnlockListeners();
    action?.();
  }

  private removeUnlockListeners() {
    this.waitingForInteraction = false;
    this.unlockAction = null;
    for (const type of UNLOCK_EVENTS) window.removeEventListener(type, this.unlockPlayback, { capture: true });
  }
}
