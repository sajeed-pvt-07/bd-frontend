import { AsyncPipe } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { combineLatest, filter, map, tap } from 'rxjs';
import { ConfigService } from '../../services/config.service';
import { parseDpEras } from '../../utils/dp-eras';
import { DpGlobeComponent } from '../dp-globe/dp-globe.component';
import { DpMosaicComponent } from '../dp-mosaic/dp-mosaic.component';
import { DpMuseumComponent } from '../dp-museum/dp-museum.component';

type Room = 'entrance' | 'hall' | 'shop';

/**
 * The DP Museum, in three rooms: the entrance poster (a "25" made of every DP), the 3D hall
 * (framed highlights with plaques), and the gift shop (a DP snow globe to shake). Only one
 * room runs at a time. With no DPs in the config, the page steps aside to thank-you.
 */
@Component({
  selector: 'app-dp-eras',
  standalone: true,
  imports: [AsyncPipe, DpMosaicComponent, DpMuseumComponent, DpGlobeComponent],
  templateUrl: './dp-eras.component.html',
  styleUrl: './dp-eras.component.scss',
})
export class DpErasComponent {
  private readonly router = inject(Router);

  readonly room = signal<Room>('entrance');

  private readonly configService = inject(ConfigService);

  // Wait until the configs have actually loaded: the store starts empty, and judging
  // "no DPs" from that would wrongly skip straight to thank-you when the page is opened directly.
  readonly hasDps$ = combineLatest([this.configService.getConfigs(), this.configService.getLoading()]).pipe(
    filter(([configs, loading]) => !loading || configs.size > 0),
    map(([configs]) => parseDpEras(configs.get('dp-eras')).length > 0),
    tap((has) => {
      if (!has) this.router.navigate(['/thank-you'], { replaceUrl: true });
    }),
  );

  go(room: Room): void {
    this.room.set(room);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }

  finish(): void {
    this.router.navigate(['/thank-you']);
  }
}
