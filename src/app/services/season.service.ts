import { formatDate } from '@angular/common';
import { Injectable, inject } from '@angular/core';
import { BehaviorSubject, Observable, combineLatest, map, shareReplay } from 'rxjs';
import { User } from '../models/User';
import { fillTemplate, parseLocalDate } from '../utils/fill-template';
import { ConfigService } from './config.service';
import { UserService } from './user.service';

/** One profile, presented as a season of the story. */
export interface Season {
  user: User;
  /** 1-based season number; null for a profile without dated memories (a "mini season"). */
  number: number | null;
  /** e.g. "Season 2" or "Mini season", from configs. */
  label: string;
  /** e.g. "Dec 2022 – Jan 2025"; empty when the profile has no dated memories. */
  range: string;
  /** True for the profile with the most recent memory. */
  isCurrent: boolean;
  watched: boolean;
}

export interface StoryStats {
  seasons: number;
  years: number;
  memories: number;
  start: string | null;
  end: string | null;
}

const WATCHED_KEY = 'watched_seasons';

@Injectable({ providedIn: 'root' })
export class SeasonService {
  private readonly userService = inject(UserService);
  private readonly configService = inject(ConfigService);
  private readonly watched$ = new BehaviorSubject<Set<string>>(readWatched());

  readonly seasons$: Observable<Season[]> = combineLatest([
    this.userService.getUsers(),
    this.configService.getConfigs(),
    this.watched$,
  ]).pipe(
    map(([users, configs, watched]) => buildSeasons(users, configs, watched)),
    shareReplay({ bufferSize: 1, refCount: true }),
  );

  readonly stats$: Observable<StoryStats> = this.userService.getUsers().pipe(map(buildStats));

  markWatched(userId: string | undefined): void {
    if (!userId || this.watched$.value.has(userId)) return;
    const next = new Set(this.watched$.value).add(userId);
    this.watched$.next(next);
    try {
      localStorage.setItem(WATCHED_KEY, JSON.stringify([...next]));
    } catch {
      // Storage can be unavailable (private mode); progress then lasts for this visit only.
    }
  }

  /** The next season she hasn't finished: first after the current one, then from the start. */
  nextUnwatched(seasons: Season[], currentUserId: string | undefined): Season | null {
    const index = seasons.findIndex((season) => season.user.id === currentUserId);
    const ordered = [...seasons.slice(index + 1), ...seasons.slice(0, Math.max(index, 0))];
    return ordered.find((season) => !season.watched && season.user.id !== currentUserId) ?? null;
  }
}

function readWatched(): Set<string> {
  try {
    const raw = localStorage.getItem(WATCHED_KEY);
    const ids = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

function buildSeasons(users: User[], configs: Map<string, string>, watched: Set<string>): Season[] {
  const latest = users.reduce<string | null>(
    (max, user) => (user.lastDate && (!max || user.lastDate > max) ? user.lastDate : max),
    null,
  );
  let counter = 0;

  return users.map((user) => {
    const dated = !!user.firstDate && !!user.lastDate;
    const number = dated ? ++counter : null;
    const isCurrent = dated && user.lastDate === latest;
    return {
      user,
      number,
      label: dated
        ? fillTemplate(configs.get('profiles-season-label'), { n: number! })
        : configs.get('profiles-mini-season-label') ?? '',
      range: dated ? formatRange(user.firstDate!, user.lastDate!, isCurrent, configs.get('profiles-present-label') ?? '') : '',
      isCurrent,
      watched: !!user.id && watched.has(user.id),
    };
  });
}

function formatRange(first: string, last: string, isCurrent: boolean, presentLabel: string): string {
  const start = parseLocalDate(first);
  const end = parseLocalDate(last);
  const monthYear = (date: Date) => formatDate(date, 'MMM y', 'en-US');

  if (isCurrent) return `${monthYear(start)} – ${presentLabel}`;
  if (start.getFullYear() === end.getFullYear() && start.getMonth() === end.getMonth()) return monthYear(start);
  if (start.getFullYear() === end.getFullYear()) return `${formatDate(start, 'MMM', 'en-US')} – ${monthYear(end)}`;
  return `${monthYear(start)} – ${monthYear(end)}`;
}

function buildStats(users: User[]): StoryStats {
  const firsts = users.map((user) => user.firstDate).filter((date): date is string => !!date).sort();
  const lasts = users.map((user) => user.lastDate).filter((date): date is string => !!date).sort();
  const start = firsts[0] ?? null;
  const end = lasts[lasts.length - 1] ?? null;
  let years = 0;
  if (start && end) {
    const from = parseLocalDate(start);
    const to = parseLocalDate(end);
    const months = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
    years = Math.max(1, Math.floor(months / 12));
  }
  return {
    // Every profile she had is a season, even one without dated memories (the "Mini season").
    seasons: users.length,
    years,
    memories: users.reduce((sum, user) => sum + (user.memoryCount ?? 0), 0),
    start,
    end,
  };
}
