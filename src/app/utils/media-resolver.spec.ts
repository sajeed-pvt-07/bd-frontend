import { resolveMedia } from './media-resolver';

describe('resolveMedia', () => {
  const link = (url: string) => resolveMedia({ type: 'LINK', url });

  it('embeds Instagram posts and reels, ignoring share parameters', () => {
    expect(link('https://www.instagram.com/p/AbC_1-x/?img_index=1&igsh=xyz')).toEqual(
      jasmine.objectContaining({ kind: 'instagram', embedUrl: 'https://www.instagram.com/p/AbC_1-x/embed/' }),
    );
    expect(link('https://instagram.com/reel/CuHNBfLMlZ_/?igsh=abc').embedUrl).toBe(
      'https://www.instagram.com/reel/CuHNBfLMlZ_/embed/',
    );
  });

  it('keeps Instagram profile links as link cards', () => {
    expect(link('https://www.instagram.com/someone/').kind).toBe('link');
  });

  it('embeds YouTube videos and shorts with the right shape', () => {
    expect(link('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10')).toEqual(
      jasmine.objectContaining({
        kind: 'youtube',
        embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&playsinline=1',
        aspectRatio: 16 / 9,
      }),
    );
    expect(link('https://youtu.be/dQw4w9WgXcQ').kind).toBe('youtube');
    expect(link('https://youtube.com/shorts/abc123').aspectRatio).toBe(9 / 16);
  });

  it('embeds Google Drive files from both link styles', () => {
    const preview = 'https://drive.google.com/file/d/1AbC-xyz/preview';
    expect(link('https://drive.google.com/file/d/1AbC-xyz/view?usp=sharing').embedUrl).toBe(preview);
    expect(link('https://drive.google.com/open?id=1AbC-xyz').embedUrl).toBe(preview);
  });

  it('plays direct files by admin type or by extension', () => {
    expect(resolveMedia({ type: 'VIDEO', url: 'https://d1.cloudfront.net/clip' }).kind).toBe('video');
    expect(link('https://d1.cloudfront.net/a/photo.JPG').kind).toBe('image');
    expect(link('https://d1.cloudfront.net/a/clip.mp4?v=2').kind).toBe('video');
    expect(link('https://d1.cloudfront.net/a/voice.m4a').kind).toBe('audio');
  });

  it('never builds an embed from an unsafe id', () => {
    expect(link('https://www.youtube.com/watch?v=abc"onload=x').kind).toBe('link');
    expect(link('https://drive.google.com/open?id=../../evil').kind).toBe('link');
  });

  it('falls back to a link card for anything else or anything broken', () => {
    expect(link('https://example.com/page')).toEqual({ kind: 'link', url: 'https://example.com/page', host: 'example.com' });
    expect(link('javascript:alert(1)').kind).toBe('link');
    expect(link('not a url').kind).toBe('link');
  });
});
