import { Component, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { catchError, from, of, switchMap } from 'rxjs';
import { AdminContentService, ImageFolder } from '../../services/admin-content.service';
import { prepareImage } from '../../utils/image-prep';

/**
 * Admin button: pick an image → it's shrunk in the browser → uploaded straight to R2
 * (images bucket, given folder) → emits the public link. Admin-only UI, so its text is here.
 */
@Component({
  selector: 'app-image-upload',
  standalone: true,
  templateUrl: './image-upload.component.html',
  styleUrl: './image-upload.component.scss',
})
export class ImageUploadComponent {
  private readonly content = inject(AdminContentService);

  @Input({ required: true }) folder!: ImageFolder;
  @Input() label = 'Upload image';
  /** Pick several at once (each is uploaded and emitted in turn). */
  @Input() multiple = false;
  @Output() readonly uploaded = new EventEmitter<string>();

  readonly progress = signal<number | null>(null);
  readonly status = signal('');
  readonly error = signal('');
  /** Files that failed in the last batch, kept so they can be retried without picking again. */
  readonly failedFiles = signal<File[]>([]);

  pick(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    return this.run(files);
  }

  retryFailed(): Promise<void> {
    return this.run(this.failedFiles());
  }

  /**
   * Uploads a batch, 3 at a time (faster, so the phone is less likely to sleep mid-way).
   * One bad file doesn't stop the rest: failures are listed at the end and can be retried.
   * Uploaded links are emitted in the order the files were picked.
   */
  private async run(files: File[]): Promise<void> {
    if (!files.length) return;
    this.error.set('');
    this.failedFiles.set([]);
    const results: (string | null)[] = new Array(files.length).fill(null);
    const problems: (string | null)[] = new Array(files.length).fill(null);
    const progress = new Array(files.length).fill(0);
    let done = 0;
    let nextToEmit = 0;
    const flush = () => {
      // Emit finished ones in order, so the list keeps the picked order.
      while (nextToEmit < files.length && (results[nextToEmit] !== null || problems[nextToEmit] !== null)) {
        const url = results[nextToEmit];
        if (url) this.uploaded.emit(url);
        nextToEmit++;
      }
    };
    const update = () => {
      this.status.set(files.length > 1 ? `${done} / ${files.length}` : '');
      this.progress.set(Math.round(progress.reduce((a, b) => a + b, 0) / files.length));
    };
    update();
    let cursor = 0;
    const worker = async () => {
      while (cursor < files.length) {
        const i = cursor++;
        const outcome = await this.uploadOne(files[i], (pct) => {
          progress[i] = pct;
          update();
        });
        progress[i] = 100;
        if ('url' in outcome) results[i] = outcome.url;
        else problems[i] = outcome.problem;
        done++;
        update();
        flush();
      }
    };
    await Promise.all(Array.from({ length: Math.min(3, files.length) }, worker));
    this.progress.set(null);
    this.status.set('');
    const failed = files.filter((_, i) => problems[i] !== null);
    this.failedFiles.set(failed);
    if (!failed.length) return;
    const reasons = files.map((file, i) => (problems[i] === null ? null : files.length > 1 ? `${file.name}: ${problems[i]}` : problems[i]!)).filter((r): r is string => !!r);
    if (files.length > 1) {
      const shown = reasons.slice(0, 5).join(' · ') + (reasons.length > 5 ? ` · …and ${reasons.length - 5} more` : '');
      this.error.set(`${failed.length} of ${files.length} failed (the others uploaded fine). ${shown}`);
    } else {
      this.error.set(reasons[0].charAt(0).toUpperCase() + reasons[0].slice(1));
    }
    console.warn('Image uploads failed:', reasons);
  }

  /** Uploads one file; resolves with its link, or the reason it failed. */
  private uploadOne(file: File, onProgress: (pct: number) => void): Promise<{ url: string } | { problem: string }> {
    return new Promise((resolve) => {
      from(prepareImage(file))
        .pipe(
          catchError((error: Error) => {
            throw { message: error.message };
          }),
          switchMap((image) =>
            this.content.requestImageUpload(image.name, image.size, this.folder).pipe(
              switchMap((ticket) =>
                this.content.uploadFile(ticket.uploadUrl, image).pipe(
                  catchError((error) => {
                    throw { fromR2: true, error };
                  }),
                  switchMap((event) => of({ event, ticket })),
                ),
              ),
            ),
          ),
        )
        .subscribe({
          next: ({ event, ticket }) => {
            if (event.type === HttpEventType.UploadProgress && event.total) {
              onProgress(Math.round((100 * event.loaded) / event.total));
            } else if (event.type === HttpEventType.Response) {
              resolve({ url: ticket.publicUrl });
            }
          },
          error: (failure) => {
            if (failure?.fromR2) {
              resolve({ problem: "the upload to R2 failed (network?). If it happens every time, check the image bucket's CORS rule allows this site." });
            } else {
              const http = failure as HttpErrorResponse;
              const message = http?.error?.message ?? failure?.message;
              const status = http?.status ? ` (HTTP ${http.status})` : '';
              resolve({ problem: (typeof message === 'string' && message ? message : 'could not start the upload') + status });
            }
          },
        });
    });
  }
}
