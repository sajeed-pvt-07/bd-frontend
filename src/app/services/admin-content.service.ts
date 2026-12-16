import { HttpClient, HttpEvent } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Injectable, inject } from '@angular/core';
import { environment } from '../../environments/environment';
import { Config } from '../models/Config';
import { Greeting } from '../models/Greeting';
import { LuckyDrawResult } from '../models/LuckyDraw';
import { Reply } from '../models/Reply';
import { Song } from '../models/Song';
import { TimelineItem } from '../models/TimelineItem';
import { User } from '../models/User';
import { AdminAuthService } from './admin-auth.service';

export type ImageFolder = 'greetings' | 'dp-eras' | 'gifts';

@Injectable({ providedIn: 'root' })
export class AdminContentService {
  private readonly http = inject(HttpClient);
  private readonly adminAuth = inject(AdminAuthService);
  private readonly endpoint = `${environment.backendUrl}v1`;
  private get options() {
    return { headers: this.adminAuth.getHeaders() };
  }

  getConfigs() {
    return this.http.get<Config[]>(`${this.endpoint}/admin/content/configs`, this.options);
  }

  saveConfig(config: Config) {
    return this.http.post<Config>(`${this.endpoint}/config`, config, this.options);
  }

  deleteConfig(key: string) {
    return this.http.delete<void>(`${this.endpoint}/config/${encodeURIComponent(key)}`, this.options);
  }

  getUsers() {
    return this.http.get<User[]>(`${this.endpoint}/admin/content/users`, this.options);
  }

  createUser(user: User) {
    return this.http.post<User>(`${this.endpoint}/user`, user, this.options);
  }

  updateUser(id: string, user: User) {
    return this.http.put<User>(`${this.endpoint}/user/${id}`, user, this.options);
  }

  /** Saves the season order: the user ids in their new order. */
  reorderUsers(ids: string[]) {
    return this.http.put<void>(`${this.endpoint}/admin/content/users/order`, ids, this.options);
  }

  /** Saves the play order: the song ids in their new order. */
  reorderSongs(ids: string[]) {
    return this.http.put<void>(`${this.endpoint}/admin/content/songs/order`, ids, this.options);
  }

  /** Whether songs can be uploaded to R2 from admin (the backend has all R2_* settings). */
  getUploadStatus() {
    return this.http.get<{ configured: boolean; maxSongBytes: number }>(`${this.endpoint}/admin/uploads/status`, this.options);
  }

  /** A one-time upload URL for this song file, and the public link it will have. */
  /** type picks the R2 folder: party songs go in party/, the rest in bgms/. */
  /** replaceSongId: overwrite that saved song's own file instead of adding a new one. */
  requestSongUpload(fileName: string, size: number, type: string, replaceSongId?: string) {
    return this.http.post<{ uploadUrl: string; publicUrl: string; key: string }>(
      `${this.endpoint}/admin/uploads/song`, { fileName, size, type, replaceSongId }, this.options);
  }

  /** A one-time upload URL for a new image (folder: greetings, dp-eras or gifts). */
  requestImageUpload(fileName: string, size: number, folder: ImageFolder) {
    return this.http.post<{ uploadUrl: string; publicUrl: string; key: string }>(
      `${this.endpoint}/admin/uploads/image`, { fileName, size, folder }, this.options);
  }

  /** The saved lucky-draw spin (null when nobody has spun yet). */
  getLuckyDraw() {
    return this.http.get<LuckyDrawResult | null>(`${this.endpoint}/admin/lucky-draw`, this.options);
  }

  resetLuckyDraw() {
    return this.http.delete<void>(`${this.endpoint}/admin/lucky-draw`, this.options);
  }

  /** Sends the file straight to R2 (not through the backend), reporting progress. */
  uploadFile(uploadUrl: string, file: File): Observable<HttpEvent<unknown>> {
    return this.http.put(uploadUrl, file, {
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      reportProgress: true,
      observe: 'events',
    });
  }

  archiveUser(id: string) {
    return this.http.delete<void>(`${this.endpoint}/user/${id}`, this.options);
  }

  getGreetings() {
    return this.http.get<Greeting[]>(`${this.endpoint}/admin/content/greetings`, this.options);
  }

  createGreeting(greeting: Greeting) {
    return this.http.post<Greeting>(`${this.endpoint}/greetings`, greeting, this.options);
  }

  updateGreeting(id: string, greeting: Greeting) {
    return this.http.put<Greeting>(`${this.endpoint}/greetings/${id}`, greeting, this.options);
  }

  archiveGreeting(id: string) {
    return this.http.delete<void>(`${this.endpoint}/greetings/${id}`, this.options);
  }

  getTimelineItems() {
    return this.http.get<TimelineItem[]>(`${this.endpoint}/admin/content/timeline-items`, this.options);
  }

  createTimelineItem(item: TimelineItem) {
    return this.http.post<TimelineItem>(`${this.endpoint}/timeline-items`, item, this.options);
  }

  updateTimelineItem(id: string, item: TimelineItem) {
    return this.http.put<TimelineItem>(`${this.endpoint}/timeline-items/${id}`, item, this.options);
  }

  archiveTimelineItem(id: string) {
    return this.http.delete<void>(`${this.endpoint}/timeline-items/${id}`, this.options);
  }

  getSongs() {
    return this.http.get<Song[]>(`${this.endpoint}/admin/content/songs`, this.options);
  }

  createSong(song: Song) {
    return this.http.post<Song>(`${this.endpoint}/songs`, song, this.options);
  }

  updateSong(id: string, song: Song) {
    return this.http.put<Song>(`${this.endpoint}/songs/${id}`, song, this.options);
  }

  archiveSong(id: string) {
    return this.http.delete<void>(`${this.endpoint}/songs/${id}`, this.options);
  }

  getReplies() {
    return this.http.get<Reply[]>(`${this.endpoint}/admin/replies`, this.options);
  }

  /** Sends one test message per channel; each value is "sent", "not configured" or "failed (…)". */
  sendTestNotification() {
    return this.http.post<{ telegram: string; email: string }>(`${this.endpoint}/admin/notifications/test`, {}, this.options);
  }

  /** Lock settings as the server sees them (state uses the server clock). */
  getSiteLock() {
    return this.http.get<AdminSiteLock>(`${this.endpoint}/admin/site-lock`, this.options);
  }

  deleteReply(id: string) {
    return this.http.delete<void>(`${this.endpoint}/admin/replies/${id}`, this.options);
  }
}

export interface AdminSiteLock {
  state: 'OPEN' | 'COUNTDOWN' | 'LOCKED';
  mode: string;
  unlockAt: string | null;
  configuredUnlockAt: string | null;
  serverTime: number;
  pinConfigured: boolean;
}
