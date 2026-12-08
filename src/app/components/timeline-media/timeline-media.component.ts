import { DOCUMENT, NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, HostListener, Input, OnChanges, OnDestroy, ViewChild, inject, signal } from '@angular/core';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MediaItem } from '../../models/TimelineItem';
import { MediaPlaybackService } from '../../services/media-playback.service';
import { ResolvedMedia, resolveMedia } from '../../utils/media-resolver';

let nextId = 0;

/** Where each embed loads from; connecting early makes the player show up sooner. */
const EMBED_ORIGINS: Partial<Record<ResolvedMedia['kind'], string>> = {
  instagram: 'https://www.instagram.com',
  youtube: 'https://www.youtube-nocookie.com',
  drive: 'https://drive.google.com',
};

/**
 * Instagram's frame finishes loading before the post is drawn inside it. We wait for its
 * size message (sent once drawn), or this long after the frame loads if none arrives.
 */
const INSTAGRAM_DRAW_GRACE_MS = 1500;

/**
 * One media item inside a timeline card: an Instagram/YouTube/Drive embed, a direct
 * image/video/audio file, or a link card for anything else. A file that fails to load
 * falls back to the link card, so she can always still open the original.
 */
@Component({
  standalone: true,
  selector: 'app-timeline-media',
  imports: [NgTemplateOutlet],
  templateUrl: './timeline-media.component.html',
  styleUrl: './timeline-media.component.scss',
})
export class TimelineMediaComponent implements OnChanges, OnDestroy {
  @Input({ required: true }) media!: MediaItem;
  /** Label of the small "open the original" link under players, from configs. */
  @Input() openText = '';
  /** Line shown while an embed or photo is still loading, from configs. Empty shows the spinner only. */
  @Input() loadingText = '';

  @ViewChild('embed') private embedRef?: ElementRef<HTMLIFrameElement>;

  private readonly document = inject(DOCUMENT);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly playback = inject(MediaPlaybackService);
  private readonly sourceId = `timeline-media-${nextId++}`;
  private resolvedKey = '';
  private drawTimer?: ReturnType<typeof setTimeout>;

  resolved!: ResolvedMedia;
  embedUrl: SafeResourceUrl | null = null;
  /** Video address with a tiny start offset, so iPhones show the first frame instead of black. */
  videoUrl = '';
  readonly failed = signal(false);
  /** False until the embed or photo has something to show; the placeholder covers it until then. */
  readonly loaded = signal(false);
  /** Instagram reports its real height once drawn; until then a sensible default is used. */
  readonly embedHeight = signal<number | null>(null);

  ngOnChanges(): void {
    // Only a new link or type reloads the player; editing the caption must not restart a video.
    const key = `${this.media?.type}|${this.media?.url}`;
    if (key === this.resolvedKey) return;
    this.resolvedKey = key;
    this.resolved = resolveMedia(this.media);
    this.failed.set(false);
    this.loaded.set(false);
    this.embedHeight.set(null);
    clearTimeout(this.drawTimer);
    // Safe to trust: resolveMedia only builds embed addresses from a validated id on a fixed host.
    this.embedUrl = this.resolved.embedUrl
      ? this.sanitizer.bypassSecurityTrustResourceUrl(this.resolved.embedUrl)
      : null;
    this.videoUrl = this.resolved.url.includes('#') ? this.resolved.url : `${this.resolved.url}#t=0.1`;
    this.preconnect(EMBED_ORIGINS[this.resolved.kind]);
  }

  ngOnDestroy(): void {
    clearTimeout(this.drawTimer);
    this.playback.stopped(this.sourceId);
  }

  onPlay(): void {
    this.playback.started(this.sourceId);
  }

  onStop(): void {
    this.playback.stopped(this.sourceId);
  }

  onFailed(): void {
    this.onStop();
    this.failed.set(true);
  }

  onImageLoaded(): void {
    this.loaded.set(true);
  }

  onEmbedLoaded(event: Event): void {
    // A new iframe first "loads" an empty about:blank page before its real address; ignore that.
    // The real embed is on another site, so reading its location throws, which is how we know.
    try {
      if ((event.target as HTMLIFrameElement).contentWindow?.location.href === 'about:blank') return;
    } catch {
      // Cross-site page: the embed itself has loaded.
    }
    if (this.resolved.kind !== 'instagram') {
      this.loaded.set(true);
      return;
    }
    clearTimeout(this.drawTimer);
    this.drawTimer = setTimeout(() => this.loaded.set(true), INSTAGRAM_DRAW_GRACE_MS);
  }

  // A tap inside an embed moves focus into its iframe, which blurs this window. Embeds can't
  // report when playback ends, so the music stays paused until she plays it or leaves the page.
  @HostListener('window:blur')
  onWindowBlur(): void {
    setTimeout(() => {
      if (this.embedRef && document.activeElement === this.embedRef.nativeElement) {
        this.onPlay();
      }
    });
  }

  // Instagram's embed posts its content height once drawn; use it for the size and to end loading.
  @HostListener('window:message', ['$event'])
  onMessage(event: MessageEvent): void {
    if (this.resolved?.kind !== 'instagram' || event.origin !== 'https://www.instagram.com') return;
    if (!this.embedRef || event.source !== this.embedRef.nativeElement.contentWindow) return;
    try {
      const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
      const height = Number(data?.details?.height);
      if (data?.type === 'MEASURE' && height > 0) {
        this.embedHeight.set(Math.ceil(height));
        clearTimeout(this.drawTimer);
        this.loaded.set(true);
      }
    } catch {
      // Not a message we understand; the grace timer still ends the loading state.
    }
  }

  /** Opens the connection to an embed's site early (once per site), so it appears sooner. */
  private preconnect(origin: string | undefined): void {
    if (!origin || this.document.head.querySelector(`link[rel="preconnect"][href="${origin}"]`)) return;
    const link = this.document.createElement('link');
    link.rel = 'preconnect';
    link.href = origin;
    this.document.head.appendChild(link);
  }
}
