import { CdkDrag, CdkDragDrop, CdkDragHandle, CdkDropList, moveItemInArray } from '@angular/cdk/drag-drop';
import { CommonModule } from '@angular/common';
import { Component, inject, OnInit } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse, HttpEventType } from '@angular/common/http';
import { catchError, forkJoin, of, switchMap } from 'rxjs';
import { AnalyticsSummary } from '../../models/Analytics';
import { Config } from '../../models/Config';
import { Greeting } from '../../models/Greeting';
import { Reply } from '../../models/Reply';
import { Song } from '../../models/Song';
import { ChatSpeaker, MediaType, TimelineItem } from '../../models/TimelineItem';
import { User } from '../../models/User';
import { AdminAnalyticsComponent } from '../admin-analytics/admin-analytics.component';
import { TimelineMediaComponent } from '../../components/timeline-media/timeline-media.component';
import { AdminAnalyticsService } from '../../services/admin-analytics.service';
import { AdminContentService, AdminSiteLock } from '../../services/admin-content.service';
import { SiteLockService } from '../../services/site-lock.service';
import { isAdminDevice, setAdminDevice } from '../../utils/admin-device';
import { CONFIG_LISTS, ListItem, ListSchema, listSchemaFor, parseList } from '../../utils/config-lists';
import { ConfigListEditorComponent } from '../../components/config-list-editor/config-list-editor.component';
import { SongCutterComponent } from '../../components/song-cutter/song-cutter.component';

type AdminTab = 'analytics' | 'lock' | 'replies' | 'configs' | 'users' | 'greetings' | 'timeline' | 'songs';

import { ImageUploadComponent } from '../../components/image-upload/image-upload.component';
import { LuckyDrawResult } from '../../models/LuckyDraw';

@Component({
  selector: 'app-admin-workspace',
  standalone: true,
  imports: [
    SongCutterComponent,
    CommonModule,
    FormsModule,
    AdminAnalyticsComponent,
    TimelineMediaComponent,
    ConfigListEditorComponent,
    ImageUploadComponent,
    CdkDropList,
    CdkDrag,
    CdkDragHandle,
  ],
  templateUrl: './admin-workspace.component.html',
  styleUrl: './admin-workspace.component.scss',
})
export class AdminWorkspaceComponent implements OnInit {
  private readonly analyticsService = inject(AdminAnalyticsService);
  private readonly contentService = inject(AdminContentService);
  private readonly siteLock = inject(SiteLockService);

  readonly tabs: { id: AdminTab; label: string }[] = [
    { id: 'analytics', label: 'Analytics' },
    { id: 'lock', label: 'Lock' },
    { id: 'replies', label: 'Replies' },
    { id: 'configs', label: 'Configs' },
    { id: 'users', label: 'Users' },
    { id: 'greetings', label: 'Greetings' },
    { id: 'timeline', label: 'Timeline' },
    { id: 'songs', label: 'Songs' },
  ];
  activeTab: AdminTab = 'analytics';
  authorized = false;
  authLoading = false;
  contentLoading = false;
  saving = false;
  error = '';
  success = '';
  configs: Config[] = [];
  users: User[] = [];
  greetings: Greeting[] = [];
  timelineItems: TimelineItem[] = [];
  songs: Song[] = [];
  /** Songs split by type, each list with its own play order (bgm player, covers, party page). */
  songGroups: { type: string; songs: Song[] }[] = [];
  replies: Reply[] = [];
  /** Her saved lucky-draw spin (null: not spun yet). */
  luckyDraw: LuckyDrawResult | null = null;
  siteLockStatus: AdminSiteLock | null = null;
  readonly lockModes = [
    { id: 'OPEN', label: 'Open', hint: 'Everyone sees the site.' },
    { id: 'COUNTDOWN', label: 'Countdown', hint: 'Countdown until the unlock time, then the site opens by itself.' },
    { id: 'LOCKED', label: 'Locked', hint: 'Nobody sees the site, even after the unlock time.' },
  ];
  /** Whether this browser is left out of analytics and notifications. */
  adminDevice = isAdminDevice();
  testingNotifications = false;
  notificationResult: { telegram: string; email: string } | null = null;

  configDraft: Config = { key: '', value: '' };
  editingConfig = false;
  /** The list configs, for the quick buttons above the configs list. */
  readonly configLists = CONFIG_LISTS;
  readonly listLabels: Record<string, string> = {
    'thank-you-phrases': 'Thank-you phrases',
    'open-when-notes': 'Open When notes',
    'next-season-cards': 'Dream cards (next season)',
    'write-back-reaction-options': 'Reaction emojis',
    'dp-eras': 'DP eras',
    'lucky-draw-gifts': 'Lucky-draw gifts',
  };
  /** Set while editing a list config as items (null: the plain text box). */
  listSchema: ListSchema | null = null;
  listItems: ListItem[] = [];
  /** The list editor's required fields that are still empty; saving waits for them. */
  listMissing: string[] = [];
  /** The value couldn't be read as a list, so it's shown as raw text to fix by hand. */
  listUnreadable = false;
  userDraft: User = this.emptyUser();
  greetingDraft: Greeting = this.emptyGreeting();
  timelineDraft: TimelineItem = this.emptyTimelineItem();
  songDraft: Song = this.emptySong();

  readonly mediaTypes: MediaType[] = ['IMAGE', 'VIDEO', 'AUDIO', 'LINK'];
  readonly chatSpeakers: ChatSpeaker[] = ['ME', 'YOU'];
  readonly songTypes = ['bgm', 'cover', 'party'];

  songTypeLabel(type: string): string {
    return ({ bgm: 'Background music', cover: 'Cover', party: 'Party (party page)' } as Record<string, string>)[type] ?? type;
  }
  /** Song upload to Cloudflare R2: null until known whether the backend has the R2 settings. */
  uploadConfigured: boolean | null = null;
  /** 0–100 while a file is uploading, null otherwise. */
  uploadProgress: number | null = null;
  uploadError = '';
  uploadedFileName = '';
  /** The name the next upload gets in R2 (empty: the Name field, else the file's own name). */
  r2FileName = '';
  /** A picked song waiting in the cutter (cut it, or upload it whole). */
  cutterFile: File | null = null;
  /** new: a new file in R2. replace: overwrite the edited song's own file (same link). */
  uploadMode: 'new' | 'replace' = 'new';
  /** Set after a replace, for the success message. */
  replacedFile = '';
  readonly songFileTypes = 'audio/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.flac';

  ngOnInit(): void {
    const restoredSession = this.analyticsService.restoreSession();
    if (!restoredSession) return;

    this.authLoading = true;
    restoredSession.subscribe({
      next: () => {
        this.authorized = true;
        this.authLoading = false;
        this.markAdminDevice();
        this.loadContent();
      },
      error: () => {
        this.analyticsService.logout();
        this.error = 'Your admin session has expired. Please sign in again.';
        this.authLoading = false;
      },
    });
  }

  login(username: string, password: string): void {
    this.error = '';
    this.authLoading = true;
    this.analyticsService.authenticate(username.trim(), password, 30).subscribe({
      next: (_summary: AnalyticsSummary) => {
        this.authorized = true;
        this.authLoading = false;
        this.markAdminDevice();
        this.loadContent();
      },
      error: () => {
        this.error = 'Could not sign in. Check that these are admin credentials.';
        this.authLoading = false;
      },
    });
  }

  logout(): void {
    this.analyticsService.logout();
    this.authorized = false;
    this.configs = [];
    this.users = [];
    this.greetings = [];
    this.timelineItems = [];
    this.songs = [];
    this.songGroups = [];
    this.replies = [];
    this.error = '';
    this.success = '';
  }

  selectTab(tab: AdminTab): void {
    this.activeTab = tab;
    this.error = '';
    this.success = '';
  }

  newConfig(): void {
    this.configDraft = { key: '', value: '' };
    this.editingConfig = false;
    this.closeListEditor();
  }

  editConfig(config: Config): void {
    this.configDraft = { ...config };
    this.editingConfig = true;
    this.openListEditor();
  }

  /** Opens a list config from the quick buttons (creates it if it doesn't exist yet). */
  editList(key: string): void {
    const existing = this.configs.find((config) => config.key === key);
    if (existing) {
      this.editConfig(existing);
    } else {
      this.configDraft = { key, value: '' };
      this.editingConfig = false;
      this.openListEditor();
    }
    setTimeout(() => document.getElementById('config-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  listSchemaOf(key: string): ListSchema | undefined {
    return listSchemaFor(key);
  }

  listCount(config: Config): number | null {
    const schema = listSchemaFor(config.key);
    return schema ? parseList(schema, config.value)?.length ?? null : null;
  }

  /** Switches between the list editor and the plain text box for the same config. */
  toggleRawText(): void {
    if (this.listSchema) {
      this.closeListEditor();
    } else {
      this.openListEditor();
    }
  }

  private openListEditor(): void {
    const schema = listSchemaFor(this.configDraft.key) ?? null;
    const items = schema ? parseList(schema, this.configDraft.value) : null;
    this.listUnreadable = !!schema && items === null;
    this.listSchema = items ? schema : null;
    this.listItems = items ?? [];
    this.listMissing = [];
  }

  private closeListEditor(): void {
    this.listSchema = null;
    this.listItems = [];
    this.listMissing = [];
    this.listUnreadable = false;
  }

  saveConfig(): void {
    this.runMutation(
      this.contentService.saveConfig(this.configDraft),
      'Config saved.',
      () => {
        // A list stays open after saving, for more edits.
        if (this.listSchema) {
          this.editingConfig = true;
        } else {
          this.newConfig();
        }
        this.loadContent();
      },
    );
  }

  deleteConfig(config: Config): void {
    if (!window.confirm(`Permanently delete config "${config.key}"?`)) return;
    this.runMutation(
      this.contentService.deleteConfig(config.key),
      'Config deleted.',
      () => {
        if (this.configDraft.key === config.key) this.newConfig();
        this.loadContent();
      },
    );
  }

  newUser(): void {
    this.userDraft = this.emptyUser();
  }

  editUser(user: User): void {
    this.userDraft = { ...user };
  }

  saveUser(): void {
    // Dates and counts are computed from the timeline, so they are never sent back.
    const { firstDate, lastDate, memoryCount, memoryDates, ...draft } = this.userDraft;
    // A new profile goes to the end; drag it to move it.
    if (!draft.id) draft.precedence = Math.max(0, ...this.users.map((user) => user.precedence ?? 0)) + 1;
    const request = draft.id
      ? this.contentService.updateUser(draft.id, draft)
      : this.contentService.createUser(draft);
    this.runMutation(request, 'User saved.', () => {
      this.newUser();
      this.loadContent();
    });
  }

  toggleUserArchive(user: User): void {
    if (user.active === false) {
      this.runMutation(
        this.contentService.updateUser(user.id!, { ...user, active: true }),
        'User and associated content restored.',
        () => this.loadContent(),
      );
      return;
    }
    if (!window.confirm(`Archive ${user.name} and hide their greetings and timeline items from the public app?`)) return;
    this.runMutation(
      this.contentService.archiveUser(user.id!),
      'User and associated content archived.',
      () => {
        if (this.userDraft.id === user.id) this.newUser();
        this.loadContent();
      },
    );
  }

  newGreeting(): void {
    this.greetingDraft = this.emptyGreeting();
  }

  editGreeting(greeting: Greeting): void {
    this.greetingDraft = { ...greeting, letterImages: [...(greeting.letterImages ?? [])] };
  }

  addLetterPage(url: string): void {
    this.greetingDraft.letterImages = [...(this.greetingDraft.letterImages ?? []), url];
  }

  moveLetterPage(index: number, by: number): void {
    const pages = [...(this.greetingDraft.letterImages ?? [])];
    const to = index + by;
    if (to < 0 || to >= pages.length) return;
    [pages[index], pages[to]] = [pages[to], pages[index]];
    this.greetingDraft.letterImages = pages;
  }

  /** Taken off the draft; the photo itself is deleted from R2 when the greeting is saved. */
  removeLetterPage(index: number): void {
    if (!window.confirm(`Remove page ${index + 1}? It's deleted from R2 when you save the greeting.`)) return;
    this.greetingDraft.letterImages = (this.greetingDraft.letterImages ?? []).filter((_, i) => i !== index);
  }

  resetLuckyDraw(): void {
    if (!window.confirm(`Reset the lucky draw? "${this.luckyDraw?.gift}" is forgotten and she can spin again.`)) return;
    this.runMutation(this.contentService.resetLuckyDraw(), 'Lucky draw reset: she can spin again.', () => {
      this.luckyDraw = null;
    });
  }

  saveGreeting(): void {
    const draft = { ...this.greetingDraft };
    const request = draft.id
      ? this.contentService.updateGreeting(draft.id, draft)
      : this.contentService.createGreeting(draft);
    this.runMutation(request, 'Greeting saved.', () => {
      this.newGreeting();
      this.loadContent();
    });
  }

  toggleGreetingArchive(greeting: Greeting): void {
    if (greeting.active === false) {
      this.runMutation(
        this.contentService.updateGreeting(greeting.id!, { ...greeting, active: true }),
        'Greeting restored.',
        () => this.loadContent(),
      );
      return;
    }
    if (!window.confirm('Archive this greeting?')) return;
    this.runMutation(
      this.contentService.archiveGreeting(greeting.id!),
      'Greeting archived.',
      () => this.loadContent(),
    );
  }

  newTimelineItem(): void {
    this.timelineDraft = this.emptyTimelineItem();
  }

  editTimelineItem(item: TimelineItem): void {
    this.timelineDraft = {
      ...item,
      eventDate: item.eventDate?.slice(0, 10),
      media: item.media?.map((media) => ({ ...media })) ?? [],
      chats: item.chats?.map((chat) => ({ ...chat })) ?? [],
    };
  }

  addMedia(): void {
    this.timelineDraft.media = [
      ...(this.timelineDraft.media ?? []),
      { type: 'LINK', url: '', caption: '' },
    ];
  }

  removeMedia(index: number): void {
    this.timelineDraft.media = (this.timelineDraft.media ?? []).filter((_, i) => i !== index);
  }

  addChat(): void {
    this.timelineDraft.chats = [
      ...(this.timelineDraft.chats ?? []),
      { speaker: 'ME', message: '' },
    ];
  }

  removeChat(index: number): void {
    this.timelineDraft.chats = (this.timelineDraft.chats ?? []).filter((_, i) => i !== index);
  }

  saveTimelineItem(): void {
    const draft = {
      ...this.timelineDraft,
      eventDate: this.timelineDraft.eventDate || undefined,
      media: this.timelineDraft.media?.filter((item) => item.url.trim()),
      chats: this.timelineDraft.chats?.filter((chat) => chat.message.trim()),
    };
    const request = draft.id
      ? this.contentService.updateTimelineItem(draft.id, draft)
      : this.contentService.createTimelineItem(draft);
    this.runMutation(request, 'Timeline item saved.', () => {
      this.newTimelineItem();
      this.loadContent();
    });
  }

  toggleTimelineArchive(item: TimelineItem): void {
    if (item.active === false) {
      this.runMutation(
        this.contentService.updateTimelineItem(item.id!, { ...item, active: true }),
        'Timeline item restored.',
        () => this.loadContent(),
      );
      return;
    }
    if (!window.confirm(`Archive "${item.title}"?`)) return;
    this.runMutation(
      this.contentService.archiveTimelineItem(item.id!),
      'Timeline item archived.',
      () => this.loadContent(),
    );
  }

  newSong(): void {
    this.songDraft = this.emptySong();
    this.uploadError = '';
    this.uploadedFileName = '';
    this.r2FileName = '';
    this.cutterFile = null;
    this.replacedFile = '';
  }

  editSong(song: Song): void {
    this.songDraft = { ...song };
  }

  /** Same rule as the backend's slug: "Kala Chashma!" → kala-chashma. */
  private slug(text: string): string {
    const slug = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
    return slug || 'song';
  }

  /** What the upload will be called in R2, minus the extension (it keeps the file's own). */
  private r2BaseName(file?: File): string {
    return this.r2FileName.trim() || this.songDraft.name.trim() || (file ? file.name.replace(/\.[^.]*$/, '') : '');
  }

  /** The R2 path shown before uploading, e.g. party/kala-chashma.<ext>. */
  r2KeyPreview(): string {
    const base = this.r2BaseName();
    return (this.songDraft.type === 'party' ? 'party/' : 'bgms/') + (base ? this.slug(base) : '<file name>') + '.<ext>';
  }

  /**
   * Picking a file uploads it straight to R2, then fills in the Audio URL. It's named after the
   * "File name in R2" field, else the Name field, else the file's own name (extension kept).
   */
  /** Picking a file opens it in the cutter first. */
  pickSongFile(event: Event, mode: 'new' | 'replace' = 'new'): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    this.uploadError = '';
    this.uploadedFileName = '';
    this.replacedFile = '';
    this.uploadMode = mode;
    this.cutterFile = file;
  }

  /** The R2 file of the song being edited ("party/x.mp3"), or '' when it isn't one of ours. */
  currentFileKey(): string {
    const saved = this.songs.find((song) => song.id === this.songDraft.id);
    if (!saved?.r2Url) return '';
    try {
      const key = decodeURIComponent(new URL(saved.r2Url).pathname.slice(1));
      return /^(bgms|party)\/./.test(key) ? key : '';
    } catch {
      return '';
    }
  }

  /** From the cutter: the cut MP3, or the original file. */
  uploadSongFile(file: File): void {
    const replacing = this.uploadMode === 'replace' && !!this.songDraft.id;
    if (replacing && !window.confirm(`Replace the audio of "${this.songDraft.name}" in R2 (${this.currentFileKey()})? The old audio can't be brought back.`)) {
      return; // the cutter stays open
    }
    this.cutterFile = null;
    this.uploadError = '';
    this.uploadedFileName = '';
    this.replacedFile = '';
    this.uploadProgress = 0;
    const extension = file.name.includes('.') ? file.name.slice(file.name.lastIndexOf('.')) : '';
    this.contentService
      .requestSongUpload(
        replacing ? file.name : this.r2BaseName(file) + extension,
        file.size,
        this.songDraft.type,
        replacing ? this.songDraft.id : undefined,
      )
      .pipe(
        switchMap((ticket) =>
          this.contentService.uploadFile(ticket.uploadUrl, file).pipe(
            catchError((error) => {
              throw { fromR2: true, error };
            }),
            switchMap((progress) => of({ progress, ticket })),
          ),
        ),
      )
      .subscribe({
        next: ({ progress, ticket }) => {
          if (progress.type === HttpEventType.UploadProgress && progress.total) {
            this.uploadProgress = Math.round((100 * progress.loaded) / progress.total);
          } else if (progress.type === HttpEventType.Response) {
            this.uploadProgress = null;
            if (replacing) {
              // Same file name, so a version tag makes browsers fetch the new audio, not a cached copy.
              this.replacedFile = ticket.key;
              this.songDraft.r2Url = `${ticket.publicUrl}?v=${Date.now()}`;
            } else {
              this.uploadedFileName = ticket.key;
              this.songDraft.r2Url = ticket.publicUrl;
            }
          }
        },
        error: (failure) => {
          this.uploadProgress = null;
          if (failure?.fromR2) {
            this.uploadError = 'The upload to R2 failed. If it happens every time, check the bucket\'s CORS rule allows this site.';
          } else {
            const message = (failure as HttpErrorResponse)?.error?.message;
            this.uploadError = typeof message === 'string' && message ? message : 'Could not start the upload.';
          }
        },
      });
  }

  saveSong(): void {
    const draft = { ...this.songDraft };
    // A new song (or one moved to another type) plays last in its type's list; drag it to move it.
    const before = this.songs.find((song) => song.id === draft.id);
    if (!draft.id || before?.type !== draft.type) {
      const sameType = this.songs.filter((song) => song.type === draft.type && song.id !== draft.id);
      draft.priority = Math.max(0, ...sameType.map((song) => song.priority ?? 0)) + 1;
    }
    const request = draft.id
      ? this.contentService.updateSong(draft.id, draft)
      : this.contentService.createSong(draft);
    this.runMutation(request, 'Song saved.', () => {
      this.newSong();
      this.loadContent();
    });
  }

  toggleSongArchive(song: Song): void {
    if (song.active === false) {
      this.runMutation(
        this.contentService.updateSong(song.id!, { ...song, active: true }),
        'Song restored.',
        () => this.loadContent(),
      );
      return;
    }
    if (!window.confirm(`Archive "${song.name}"?`)) return;
    this.runMutation(
      this.contentService.archiveSong(song.id!),
      'Song archived.',
      () => this.loadContent(),
    );
  }

  /** Drag-and-drop on the Users list: saves the new season order right away. */
  dropUser(event: CdkDragDrop<User[]>): void {
    if (event.previousIndex === event.currentIndex) return;
    moveItemInArray(this.users, event.previousIndex, event.currentIndex);
    this.runMutation(
      this.contentService.reorderUsers(this.users.map((user) => user.id!)),
      'Season order saved.',
      () => this.loadContent(),
    );
  }

  /** Drag-and-drop on the Songs list: saves the new play order right away. */
  /** One list per type (the known types first, in the dropdown's order), even when empty. */
  private groupSongs(songs: Song[]): { type: string; songs: Song[] }[] {
    const types = [...this.songTypes, ...songs.map((song) => song.type).filter((type) => !this.songTypes.includes(type))];
    return [...new Set(types)].map((type) => ({ type, songs: songs.filter((song) => song.type === type) }));
  }

  /** Reorders one type's list; only that list's songs are renumbered. */
  dropSong(event: CdkDragDrop<Song[]>, group: Song[]): void {
    if (event.previousIndex === event.currentIndex) return;
    moveItemInArray(group, event.previousIndex, event.currentIndex);
    this.runMutation(
      this.contentService.reorderSongs(group.map((song) => song.id!)),
      'Play order saved.',
      () => this.loadContent(),
    );
  }

  /** The ↑ / ↓ buttons: the same as dragging one step. */
  nudgeUser(index: number, by: number): void {
    const to = index + by;
    if (to < 0 || to >= this.users.length) return;
    this.dropUser({ previousIndex: index, currentIndex: to } as CdkDragDrop<User[]>);
  }

  nudgeSong(group: Song[], index: number, by: number): void {
    const to = index + by;
    if (to < 0 || to >= group.length) return;
    this.dropSong({ previousIndex: index, currentIndex: to } as CdkDragDrop<Song[]>, group);
  }

  isActive(value: boolean | undefined): boolean {
    return value !== false;
  }

  /** Signing in marks this browser as the admin's, so testing the site doesn't ping or count. */
  private markAdminDevice(): void {
    setAdminDevice(true);
    this.adminDevice = true;
    this.siteLock.syncDevice();
  }

  toggleAdminDevice(): void {
    this.adminDevice = !this.adminDevice;
    setAdminDevice(this.adminDevice);
    this.siteLock.syncDevice();
  }

  setLockMode(mode: string): void {
    if (this.siteLockStatus?.mode === mode) return;
    this.runMutation(
      this.contentService.saveConfig({ key: 'site-lock-mode', value: mode }),
      `Lock set to ${mode.toLowerCase()}.`,
      () => {
        this.loadContent();
        void this.siteLock.load();
      },
    );
  }

  lockStateLabel(state: string | undefined): string {
    switch (state) {
      case 'OPEN': return 'the site';
      case 'COUNTDOWN': return 'the countdown';
      case 'LOCKED': return 'the locked screen';
      default: return '…';
    }
  }

  sendTestNotification(): void {
    this.testingNotifications = true;
    this.notificationResult = null;
    this.error = '';
    this.contentService.sendTestNotification().subscribe({
      next: (result) => {
        this.notificationResult = result;
        this.testingNotifications = false;
      },
      error: () => {
        this.error = 'Could not reach the backend to send a test notification.';
        this.testingNotifications = false;
      },
    });
  }

  deleteReply(reply: Reply): void {
    if (!window.confirm('Permanently delete this reply?')) return;
    this.runMutation(
      this.contentService.deleteReply(reply.id!),
      'Reply deleted.',
      () => this.loadContent(),
    );
  }

  userName(userId: string): string {
    return this.users.find((user) => user.id === userId)?.name ?? 'Unknown profile';
  }

  private loadContent(): void {
    this.contentLoading = true;
    this.error = '';
    forkJoin({
      configs: this.contentService.getConfigs(),
      users: this.contentService.getUsers(),
      greetings: this.contentService.getGreetings(),
      timelineItems: this.contentService.getTimelineItems(),
      songs: this.contentService.getSongs(),
      replies: this.contentService.getReplies(),
      luckyDraw: this.contentService.getLuckyDraw().pipe(catchError(() => of(null))),
      siteLock: this.contentService.getSiteLock(),
      upload: this.contentService.getUploadStatus().pipe(catchError(() => of({ configured: false, maxSongBytes: 0 }))),
    }).subscribe({
      next: (content) => {
        this.configs = content.configs;
        this.users = content.users;
        this.greetings = content.greetings;
        this.timelineItems = content.timelineItems;
        this.songs = content.songs;
        this.songGroups = this.groupSongs(content.songs);
        this.replies = content.replies;
        this.luckyDraw = content.luckyDraw;
        this.siteLockStatus = content.siteLock;
        this.uploadConfigured = content.upload.configured;
        this.contentLoading = false;
      },
      error: () => {
        this.error = 'Could not load app content. Check the admin session and try refreshing.';
        this.contentLoading = false;
      },
    });
  }

  private runMutation<T>(request: import('rxjs').Observable<T>, success: string, afterSave: () => void): void {
    this.saving = true;
    this.error = '';
    this.success = '';
    request.subscribe({
      next: () => {
        this.saving = false;
        this.success = success;
        afterSave();
      },
      error: (failure: HttpErrorResponse) => {
        this.saving = false;
        const message = failure?.error?.message;
        this.error = typeof message === 'string' && message ? message : 'The change could not be saved. Check required fields and try again.';
      },
    });
  }

  private emptyUser(): User {
    return { name: '', dp: '', background: '', precedence: 0, subtitle: '', active: true };
  }

  private emptyGreeting(): Greeting {
    return { userId: '', message: '', active: true, letterImages: [] };
  }

  private emptyTimelineItem(): TimelineItem {
    return {
      userId: '',
      title: '',
      description: '',
      takeaway: '',
      eventDate: '',
      special: false,
      active: true,
      media: [],
      chats: [],
    };
  }

  private emptySong(): Song {
    return { name: '', r2Url: '', type: 'bgm', priority: 0, active: true };
  }
}
