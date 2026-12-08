import { MediaItem } from '../models/TimelineItem';

/** How a timeline media item is shown inside its card. */
export type MediaKind = 'instagram' | 'youtube' | 'drive' | 'image' | 'video' | 'audio' | 'link';

export interface ResolvedMedia {
  kind: MediaKind;
  /** The original link, always kept so she can open it outside the site. */
  url: string;
  /** For instagram/youtube/drive: the player address, built only from the extracted id. */
  embedUrl?: string;
  /** Width / height of the player box, e.g. 16 / 9; undefined means "size from content". */
  aspectRatio?: number;
  /** Short site label for link cards, e.g. "instagram.com". */
  host: string;
}

// Ids are checked against these before they go into a player address, so a pasted link can
// never point an embed at anything other than the three fixed hosts below.
const SAFE_ID = /^[A-Za-z0-9_-]+$/;

const IMAGE_EXT = /\.(avif|gif|jpe?g|png|webp)$/i;
const VIDEO_EXT = /\.(m4v|mov|mp4|webm)$/i;
const AUDIO_EXT = /\.(aac|m4a|mp3|oga|ogg|opus|wav)$/i;

/**
 * Works out how to show a media link: Instagram, YouTube and Google Drive play in an embed,
 * direct files (e.g. Cloudflare R2) use the browser's own image/video/audio player,
 * and anything else stays a link card.
 */
export function resolveMedia(media: MediaItem): ResolvedMedia {
  const url = (media.url ?? '').trim();
  const parsed = parseUrl(url);
  const host = parsed ? parsed.hostname.replace(/^www\./, '') : url;
  const fallback: ResolvedMedia = { kind: 'link', url, host };
  if (!parsed) return fallback;

  const path = parsed.pathname;
  const segments = path.split('/').filter(Boolean);

  if (host === 'instagram.com' || host.endsWith('.instagram.com')) {
    const [kind, code] = segments;
    if (['p', 'reel', 'reels', 'tv'].includes(kind) && SAFE_ID.test(code ?? '')) {
      const embedKind = kind === 'p' ? 'p' : 'reel';
      return { kind: 'instagram', url, host, embedUrl: `https://www.instagram.com/${embedKind}/${code}/embed/` };
    }
    return fallback;
  }

  const youtubeId = youtubeVideoId(host, segments, parsed.searchParams);
  if (youtubeId) {
    const isShort = segments[0] === 'shorts';
    return {
      kind: 'youtube',
      url,
      host,
      embedUrl: `https://www.youtube-nocookie.com/embed/${youtubeId}?rel=0&playsinline=1`,
      aspectRatio: isShort ? 9 / 16 : 16 / 9,
    };
  }

  if (host === 'drive.google.com') {
    const fileId = segments[0] === 'file' && segments[1] === 'd' ? segments[2] : parsed.searchParams.get('id');
    if (fileId && SAFE_ID.test(fileId)) {
      return { kind: 'drive', url, host, embedUrl: `https://drive.google.com/file/d/${fileId}/preview`, aspectRatio: 16 / 9 };
    }
    return fallback;
  }

  // Direct files: trust the type chosen in admin, otherwise go by the file extension.
  if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
    if (media.type === 'IMAGE' || IMAGE_EXT.test(path)) return { kind: 'image', url, host };
    if (media.type === 'VIDEO' || VIDEO_EXT.test(path)) return { kind: 'video', url, host };
    if (media.type === 'AUDIO' || AUDIO_EXT.test(path)) return { kind: 'audio', url, host };
  }

  return fallback;
}

function youtubeVideoId(host: string, segments: string[], params: URLSearchParams): string | null {
  let id: string | null = null;
  if (host === 'youtu.be') {
    id = segments[0] ?? null;
  } else if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com') {
    if (segments[0] === 'watch') id = params.get('v');
    else if (['shorts', 'embed', 'live'].includes(segments[0])) id = segments[1] ?? null;
  }
  return id && SAFE_ID.test(id) ? id : null;
}

function parseUrl(value: string): URL | null {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed : null;
  } catch {
    return null;
  }
}
