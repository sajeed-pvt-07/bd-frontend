import { Component, ElementRef, EventEmitter, Input, OnDestroy, OnInit, Output, ViewChild, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import type WaveSurfer from 'wavesurfer.js';
import type { Region } from 'wavesurfer.js/dist/plugins/regions.js';
import { encodeCut, formatTime } from '../../utils/mp3-cut';

/**
 * Admin → Songs: before uploading, shows the picked song's waveform with a draggable selection.
 * Hear the selection, add fades, and make an MP3 of just that part, or upload the whole file.
 * Everything happens in the browser; the result is handed back as a File to upload.
 */
@Component({
  selector: 'app-song-cutter',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './song-cutter.component.html',
  styleUrl: './song-cutter.component.scss',
})
export class SongCutterComponent implements OnInit, OnDestroy {
  @Input({ required: true }) file!: File;
  /** The file to upload: the cut MP3, or the original when uploading it whole. */
  @Output() readonly done = new EventEmitter<File>();
  @Output() readonly cancelled = new EventEmitter<void>();
  @ViewChild('wave', { static: true }) private waveElement!: ElementRef<HTMLElement>;

  readonly fadeChoices = [0, 0.5, 1, 2, 3, 5];
  readonly time = formatTime;

  readonly loading = signal(true);
  readonly loadError = signal('');
  readonly duration = signal(0);
  readonly start = signal(0);
  readonly end = signal(0);
  readonly playing = signal(false);
  readonly position = signal(0);
  /** 0–1 while the MP3 is being made, null otherwise. */
  readonly encoding = signal<number | null>(null);
  readonly result = signal<{ file: File; url: string } | null>(null);
  fadeIn = 1;
  fadeOut = 2;
  zoom = 0;

  private wave?: WaveSurfer;
  private region?: Region;
  private objectUrl = '';

  async ngOnInit(): Promise<void> {
    try {
      const [{ default: WaveSurfer }, { default: RegionsPlugin }] = await Promise.all([
        import('wavesurfer.js'),
        import('wavesurfer.js/dist/plugins/regions.js'),
      ]);
      const regions = RegionsPlugin.create();
      this.objectUrl = URL.createObjectURL(this.file);
      this.wave = WaveSurfer.create({
        container: this.waveElement.nativeElement,
        height: 96,
        waveColor: '#9aa8bb',
        progressColor: '#4f6a8f',
        cursorColor: '#d0306f',
        cursorWidth: 2,
        normalize: true,
        // Decoded at full quality, because the cut is made from this audio.
        sampleRate: 44100,
        plugins: [regions],
      });
      this.wave.on('timeupdate', (t) => this.position.set(t));
      this.wave.on('play', () => this.playing.set(true));
      this.wave.on('pause', () => this.playing.set(false));
      this.wave.on('error', () => this.fail());
      this.wave.on('decode', (duration) => {
        this.duration.set(duration);
        this.region = regions.addRegion({ start: 0, end: duration, color: 'rgba(208, 48, 111, 0.16)', drag: true, resize: true });
        this.syncFromRegion();
        this.region.on('update-end', () => this.syncFromRegion());
        this.region.on('update', () => this.syncFromRegion());
        this.loading.set(false);
      });
      regions.on('region-out', () => this.wave?.pause());
      await this.wave.load(this.objectUrl);
    } catch {
      this.fail();
    }
  }

  ngOnDestroy(): void {
    this.wave?.destroy();
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.clearResult();
  }

  get isWholeSong(): boolean {
    return this.start() <= 0.05 && this.end() >= this.duration() - 0.05;
  }

  /** Plays the selection from its start (or pauses). */
  togglePreview(): void {
    if (!this.region || !this.wave) return;
    if (this.wave.isPlaying()) {
      this.wave.pause();
      return;
    }
    this.region.play(true);
  }

  /** Hear just the last few seconds, to check where it ends. */
  previewEnding(): void {
    if (!this.wave) return;
    this.wave.setTime(Math.max(this.start(), this.end() - 4));
    this.wave.play();
  }

  setStartHere(): void {
    this.setRange(Math.min(this.position(), this.end() - 0.5), this.end());
  }

  setEndHere(): void {
    this.setRange(this.start(), Math.max(this.position(), this.start() + 0.5));
  }

  onStartInput(value: number): void {
    if (Number.isFinite(value)) this.setRange(Math.min(Math.max(0, value), this.end() - 0.5), this.end());
  }

  onEndInput(value: number): void {
    if (Number.isFinite(value)) this.setRange(this.start(), Math.max(Math.min(this.duration(), value), this.start() + 0.5));
  }

  onZoom(): void {
    this.wave?.zoom(this.zoom);
  }

  async makeCut(): Promise<void> {
    const buffer = this.wave?.getDecodedData();
    if (!buffer) return;
    this.wave?.pause();
    this.clearResult();
    this.encoding.set(0);
    try {
      const blob = await encodeCut(
        buffer,
        { start: this.start(), end: this.end(), fadeIn: this.fadeIn, fadeOut: this.fadeOut },
        (fraction) => this.encoding.set(fraction),
      );
      const name = this.file.name.replace(/\.[^.]*$/, '') + '.mp3';
      const file = new File([blob], name, { type: 'audio/mpeg' });
      this.result.set({ file, url: URL.createObjectURL(blob) });
    } catch {
      this.loadError.set("Couldn't make the cut. Try another file, or upload it whole.");
    } finally {
      this.encoding.set(null);
    }
  }

  uploadCut(): void {
    const result = this.result();
    if (result) this.done.emit(result.file);
  }

  uploadWhole(): void {
    this.done.emit(this.file);
  }

  sizeLabel(bytes: number): string {
    return bytes > 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : Math.round(bytes / 1024) + ' KB';
  }

  private setRange(start: number, end: number): void {
    this.region?.setOptions({ start, end });
    this.syncFromRegion();
  }

  private syncFromRegion(): void {
    if (!this.region) return;
    this.start.set(Math.round(this.region.start * 10) / 10);
    this.end.set(Math.round(this.region.end * 10) / 10);
    this.clearResult();
  }

  private clearResult(): void {
    const result = this.result();
    if (result) URL.revokeObjectURL(result.url);
    this.result.set(null);
  }

  private fail(): void {
    this.loading.set(false);
    this.loadError.set("This file couldn't be opened for cutting. You can still upload it whole.");
  }
}
