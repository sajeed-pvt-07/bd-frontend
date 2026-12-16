import { AsyncPipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { map } from 'rxjs';
import { ConfigService } from '../../services/config.service';
import { parseDreamCards } from '../../utils/dream-cards';
import { fillTemplate } from '../../utils/fill-template';

/**
 * After the last season: a "next season" trailer of her dreams. Each square tile is an episode
 * she taps to flip over; its ⓘ says when she told him. Then on to the thank-you page.
 */
@Component({
  selector: 'app-next-season',
  standalone: true,
  imports: [AsyncPipe],
  templateUrl: './next-season.component.html',
  styleUrl: './next-season.component.scss',
})
export class NextSeasonComponent {
  private readonly configService = inject(ConfigService);
  private readonly router = inject(Router);

  readonly viewModel$ = this.configService.getConfigs().pipe(
    map((configs) => ({ configs, cards: parseDreamCards(configs.get('next-season-cards')) })),
  );

  /** Tiles turned over to show their text. */
  readonly flipped = signal<ReadonlySet<number>>(new Set());
  /** The tile whose "when did she say it" note is open. */
  readonly infoOpen = signal<number | null>(null);

  text(template: string | undefined, values: Record<string, string | number> = {}): string {
    return fillTemplate(template, values);
  }

  flip(index: number): void {
    this.flipped.update((set) => {
      const next = new Set(set);
      if (!next.delete(index)) next.add(index);
      return next;
    });
  }

  toggleInfo(index: number): void {
    this.infoOpen.update((open) => (open === index ? null : index));
  }

  continue(): void {
    // The DP eras page sends her on to thank-you by itself when it has no DPs.
    this.router.navigate(['/dp-eras']);
  }
}
