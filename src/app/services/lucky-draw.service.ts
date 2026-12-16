import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../environments/environment';
import { LuckyDrawResult } from '../models/LuckyDraw';
import { isAdminDevice } from '../utils/admin-device';
import { AnalyticsService } from './analytics.service';

@Injectable({ providedIn: 'root' })
export class LuckyDrawService {
  private readonly http = inject(HttpClient);
  private readonly analytics = inject(AnalyticsService);
  private readonly endpoint = `${environment.backendUrl}v1/lucky-draw`;

  /** The saved spin, or null when she hasn't spun yet. */
  current() {
    return this.http.get<LuckyDrawResult | null>(this.endpoint);
  }

  /** The server picks the gift. Her first spin is final; from an admin browser it's practice. */
  spin() {
    return this.http.post<LuckyDrawResult>(`${this.endpoint}/spin`, {
      visitorId: this.analytics.ids().visitorId,
      fromAdminDevice: isAdminDevice(),
    });
  }

  /** Her pick for a gift with choices (e.g. the gift card's store). Admin browser: practice, not saved. */
  choose(choice: string) {
    return this.http.post<LuckyDrawResult | null>(`${this.endpoint}/choice`, { choice, fromAdminDevice: isAdminDevice() });
  }
}
