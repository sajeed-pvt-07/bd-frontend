import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../environments/environment';
import { Reply } from '../models/Reply';
import { isAdminDevice } from '../utils/admin-device';
import { AnalyticsService } from './analytics.service';

@Injectable({ providedIn: 'root' })
export class ReplyService {
  private readonly http = inject(HttpClient);
  private readonly analytics = inject(AnalyticsService);
  private readonly endpoint = `${environment.backendUrl}v1/replies`;

  send(reply: Pick<Reply, 'reaction' | 'seasonUserId' | 'message'>) {
    // From an admin browser it's a test: saved (and marked) but no Telegram/email.
    return this.http.post<void>(this.endpoint, { ...reply, ...this.analytics.ids(), fromAdminDevice: isAdminDevice() });
  }
}
