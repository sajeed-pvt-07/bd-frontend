import { Injectable } from '@angular/core';
import { Observable, Subject } from 'rxjs';

/**
 * Tells the background music when a timeline video, audio clip or embed is playing,
 * so the two never play over each other.
 *
 * Emits true every time something starts (so music she resumed by hand still steps aside
 * for the next video) and false once nothing is playing any more.
 */
@Injectable({ providedIn: 'root' })
export class MediaPlaybackService {
  private readonly active = new Set<string>();
  private readonly playing = new Subject<boolean>();

  readonly anyPlaying$: Observable<boolean> = this.playing.asObservable();

  private readonly wanted = new Subject<void>();
  /** A page wants the background music playing now (unless she paused it herself). */
  readonly musicWanted$: Observable<void> = this.wanted.asObservable();

  wantMusic(): void {
    this.wanted.next();
  }

  started(sourceId: string): void {
    this.active.add(sourceId);
    this.playing.next(true);
  }

  stopped(sourceId: string): void {
    if (this.active.delete(sourceId) && this.active.size === 0) {
      this.playing.next(false);
    }
  }
}
