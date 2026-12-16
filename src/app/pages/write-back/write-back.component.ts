import { AsyncPipe } from '@angular/common';
import { Component, OnDestroy, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { combineLatest, map } from 'rxjs';
import { AnalyticsService } from '../../services/analytics.service';
import { ConfigService } from '../../services/config.service';
import { ReplyService } from '../../services/reply.service';
import { SeasonService } from '../../services/season.service';
import { displayName } from '../../utils/fill-template';
import { parseReactionOptions } from '../../utils/reaction-options';

/** Longest message the server accepts; the box stops there too. */
export const MAX_MESSAGE_LENGTH = 2000;
/** Holding an emoji this long on a touch screen shows what it means, without picking it. */
const HOLD_MS = 450;
/** How long a label stays up after the finger lifts (or after a tap picks the emoji). */
const PEEK_MS = 1600;
/** Labels keep at least this far from the screen edges. */
const TIP_EDGE_MARGIN = 8;
/** At most this many emojis per row; more wrap into evenly filled rows. */
const MAX_REACTIONS_PER_ROW = 6;

type WriteBackState = 'writing' | 'sending' | 'sent';

/**
 * After the thank-you ring: her turn. She can react with an emoji, pick a favourite season,
 * write a message (any one is enough), or skip straight to the surprise (the lucky draw).
 */
@Component({
  selector: 'app-write-back',
  standalone: true,
  imports: [AsyncPipe, RouterLink],
  templateUrl: './write-back.component.html',
  styleUrl: './write-back.component.scss',
})
export class WriteBackComponent implements OnDestroy {
  private readonly configService = inject(ConfigService);
  private readonly seasonService = inject(SeasonService);
  private readonly replyService = inject(ReplyService);
  private readonly analytics = inject(AnalyticsService);
  private readonly router = inject(Router);

  readonly maxLength = MAX_MESSAGE_LENGTH;
  readonly displayName = displayName;

  readonly viewModel$ = combineLatest([this.configService.getConfigs(), this.seasonService.seasons$]).pipe(
    map(([configs, seasons]) => ({
      configs,
      reactions: parseReactionOptions(configs.get('write-back-reaction-options')),
      seasons,
    })),
  );

  readonly state = signal<WriteBackState>('writing');
  readonly failed = signal(false);
  readonly reaction = signal<string | null>(null);
  readonly seasonUserId = signal<string | null>(null);
  readonly message = signal('');
  /** The emoji whose label is showing because of a touch (hover is handled in CSS). */
  readonly peeked = signal<string | null>(null);

  private holdTimer?: ReturnType<typeof setTimeout>;
  private peekTimer?: ReturnType<typeof setTimeout>;
  /** Set when a hold showed the label, so the click some phones fire on release doesn't pick. */
  private heldReaction: string | null = null;
  private lastPointerType = '';

  ngOnDestroy(): void {
    clearTimeout(this.holdTimer);
    clearTimeout(this.peekTimer);
  }

  hasSomething(): boolean {
    return !!this.reaction() || !!this.seasonUserId() || !!this.message().trim();
  }

  /** Tapping the chosen emoji or season again un-picks it. */
  pickReaction(reaction: string): void {
    this.reaction.update((current) => (current === reaction ? null : reaction));
  }

  /**
   * Columns for the emoji grid: rows as even as possible, never wider than six.
   * 12 → 6 + 6, 8 → 4 + 4, 7 → 4 + 3, 4 → one row of 4.
   */
  reactionColumns(count: number): number {
    const rows = Math.ceil(count / MAX_REACTIONS_PER_ROW);
    return Math.max(1, Math.ceil(count / Math.max(rows, 1)));
  }

  onReactionPress(event: PointerEvent, emoji: string, slot: HTMLElement): void {
    this.lastPointerType = event.pointerType;
    this.heldReaction = null;
    clearTimeout(this.holdTimer);
    if (event.pointerType === 'mouse') return; // A mouse gets the label on hover instead.
    this.alignTip(slot);
    this.holdTimer = setTimeout(() => {
      this.heldReaction = emoji;
      this.peek(emoji);
    }, HOLD_MS);
  }

  /** Finger lifted, slid off, or turned into a scroll: stop waiting, and let a showing label fade. */
  onReactionRelease(): void {
    clearTimeout(this.holdTimer);
    if (this.peeked()) this.hidePeekLater();
  }

  onReactionClick(event: MouseEvent, emoji: string, slot: HTMLElement): void {
    const fromTouch = this.lastPointerType === 'touch' || this.lastPointerType === 'pen';
    const wasHeld = this.heldReaction === emoji;
    this.lastPointerType = '';
    this.heldReaction = null;
    // A hold only shows the label. (detail 0 means Enter/Space, which always picks.)
    if (wasHeld && event.detail !== 0) return;
    this.pickReaction(emoji);
    // On a touch screen there's no hover, so a tap that picks briefly shows what it means.
    if (fromTouch && this.reaction() === emoji) {
      this.alignTip(slot);
      this.peek(emoji);
      this.hidePeekLater();
    }
  }

  /**
   * Shifts the label sideways when centring it over its emoji would push it off screen
   * (first and last emoji on a phone); its little arrow stays pointing at the emoji.
   */
  alignTip(slot: HTMLElement): void {
    const tip = slot.querySelector<HTMLElement>('.reaction-tip');
    if (!tip) return;
    const slotBox = slot.getBoundingClientRect();
    const width = tip.offsetWidth;
    const centredLeft = slotBox.left + slotBox.width / 2 - width / 2;
    // The page's visible width (no desktop scrollbar), not window.innerWidth.
    const maxLeft = document.documentElement.clientWidth - TIP_EDGE_MARGIN - width;
    const left = Math.min(Math.max(centredLeft, TIP_EDGE_MARGIN), Math.max(maxLeft, TIP_EDGE_MARGIN));
    tip.style.setProperty('--tip-shift', `${(left - centredLeft).toFixed(1)}px`);
  }

  private peek(emoji: string): void {
    clearTimeout(this.peekTimer);
    this.peeked.set(emoji);
  }

  private hidePeekLater(): void {
    clearTimeout(this.peekTimer);
    this.peekTimer = setTimeout(() => this.peeked.set(null), PEEK_MS);
  }

  pickSeason(userId: string | undefined): void {
    if (!userId) return;
    this.seasonUserId.update((current) => (current === userId ? null : userId));
  }

  onMessageInput(event: Event): void {
    this.message.set((event.target as HTMLTextAreaElement).value);
  }

  send(): void {
    if (!this.hasSomething() || this.state() !== 'writing') return;
    this.state.set('sending');
    this.failed.set(false);
    this.replyService
      .send({
        reaction: this.reaction(),
        seasonUserId: this.seasonUserId(),
        message: this.message().trim() || null,
      })
      .subscribe({
        next: () => {
          this.analytics.track('WRITE_BACK_SEND');
          this.state.set('sent');
        },
        error: () => {
          // Keep everything she wrote so she can simply try again.
          this.failed.set(true);
          this.state.set('writing');
        },
      });
  }

  skip(): void {
    this.analytics.track('WRITE_BACK_SKIP');
    this.router.navigate(['/lucky-draw']);
  }
}
