import { describe, expect, it } from 'vitest';
import { canonicalPlatformUrl, canonicalWebsiteUrl, embedUrlFor, linkIn, needsExpansion, platformOfHost, shimTarget, urlHash } from './reelUrl';

const canon = (s: string) => canonicalPlatformUrl(new URL(s));

describe('platformOfHost', () => {
  it('matches exact hosts and subdomains of the allowed roots only', () => {
    expect(platformOfHost('www.instagram.com')).toBe('instagram');
    expect(platformOfHost('vm.tiktok.com')).toBe('tiktok');
    expect(platformOfHost('m.facebook.com')).toBe('facebook');
    expect(platformOfHost('youtu.be')).toBe('youtube');
    expect(platformOfHost('www.threads.com')).toBe('threads');
    expect(platformOfHost('instagram.com.evil.example')).toBeNull();
    expect(platformOfHost('evilinstagram.com')).toBeNull();
    expect(platformOfHost('tiktok.co')).toBeNull();
  });
});

describe('canonicalPlatformUrl (real link shapes)', () => {
  it('Instagram reel with igsh, and the /reels/ and user-prefixed forms', () => {
    expect(canon('https://www.instagram.com/reel/C9xYz12AbCd/?igsh=MWQ1ZGUxMzBkMA==')).toEqual({ platform: 'instagram', url: 'https://www.instagram.com/reel/C9xYz12AbCd/', contentType: 'reel' });
    expect(canon('https://instagram.com/reels/C9xYz12AbCd')?.url).toBe('https://www.instagram.com/reel/C9xYz12AbCd/');
    expect(canon('https://www.instagram.com/savta_cooks/reel/C9xYz12AbCd/?utm_source=ig_web_copy_link')?.url).toBe('https://www.instagram.com/reel/C9xYz12AbCd/');
    expect(canon('https://www.instagram.com/p/C8aBcDeFgHi/')?.contentType).toBe('post');
    expect(canon('https://www.instagram.com/savta_cooks/')).toBeNull();
  });
  it('YouTube Shorts, watch with si/t, youtu.be and live', () => {
    expect(canon('https://youtube.com/shorts/dQw4w9WgXcQ?si=AbC123xyz')).toEqual({ platform: 'youtube', url: 'https://www.youtube.com/shorts/dQw4w9WgXcQ', contentType: 'short' });
    expect(canon('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&si=xyz')?.url).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(canon('https://youtu.be/dQw4w9WgXcQ?si=XyZ')?.url).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(canon('https://m.youtube.com/live/dQw4w9WgXcQ')?.contentType).toBe('video');
  });
  it('TikTok video and photo posts', () => {
    expect(canon('https://www.tiktok.com/@savta.cooks/video/7301234567890123456?is_from_webapp=1&sender_device=pc&_r=1')).toEqual({
      platform: 'tiktok',
      url: 'https://www.tiktok.com/@savta.cooks/video/7301234567890123456',
      contentType: 'reel',
    });
    expect(canon('https://www.tiktok.com/@savta.cooks/photo/7301234567890123456')?.contentType).toBe('post');
  });
  it('Facebook reels, watch and page videos', () => {
    expect(canon('https://www.facebook.com/reel/1234567890123456?mibextid=rS40aB7S9Ucbxw6v')?.url).toBe('https://www.facebook.com/reel/1234567890123456');
    expect(canon('https://m.facebook.com/watch/?v=1234567890123456&fbclid=x')?.url).toBe('https://www.facebook.com/watch/?v=1234567890123456');
    expect(canon('https://www.facebook.com/SavtaKitchen/videos/1234567890123456/')?.contentType).toBe('video');
  });
  it('Threads posts on both domains', () => {
    expect(canon('https://www.threads.com/@savta_cooks/post/C9xYz12AbCd?xmt=AQGz')?.url).toBe('https://www.threads.net/@savta_cooks/post/C9xYz12AbCd');
  });
});

describe('short links and shims', () => {
  it('knows which links need a request to expand', () => {
    expect(needsExpansion(new URL('https://vm.tiktok.com/ZMh4AbCdE/'))).toBe(true);
    expect(needsExpansion(new URL('https://www.tiktok.com/t/ZTRabc123/'))).toBe(true);
    expect(needsExpansion(new URL('https://fb.watch/qWeRtY12/'))).toBe(true);
    expect(needsExpansion(new URL('https://www.facebook.com/share/r/1AbCdEfGh/'))).toBe(true);
    expect(needsExpansion(new URL('https://youtu.be/dQw4w9WgXcQ'))).toBe(false);
  });
  it('reads the target out of l.instagram.com without a request', () => {
    expect(shimTarget(new URL('https://l.instagram.com/?u=https%3A%2F%2Fwww.savta-recipes.co.il%2Fcake%3Futm_source%3Dig&e=AT0x'))).toBe('https://www.savta-recipes.co.il/cake?utm_source=ig');
    expect(shimTarget(new URL('https://www.instagram.com/reel/x'))).toBeNull();
  });
});

describe('canonicalWebsiteUrl and urlHash', () => {
  it('drops tracking parameters and the fragment, keeps the rest', () => {
    expect(canonicalWebsiteUrl(new URL('https://WWW.Savta-Recipes.co.il/cake?id=12&utm_source=ig&fbclid=abc#comments'))).toBe('https://www.savta-recipes.co.il/cake?id=12');
  });
  it('hashes to 64 hex chars, stable per canonical URL', async () => {
    const a = await urlHash('https://www.instagram.com/reel/C9xYz12AbCd/');
    expect(a).toMatch(/^[a-f0-9]{64}$/);
    expect(await urlHash('https://www.instagram.com/reel/C9xYz12AbCd/')).toBe(a);
  });
});

describe('linkIn', () => {
  it('finds a link in shared text, with or without scheme', () => {
    expect(linkIn('תראו את זה! https://www.instagram.com/reel/C9xYz12AbCd/?igsh=x')?.hostname).toBe('www.instagram.com');
    expect(linkIn('instagram.com/reel/C9xYz12AbCd')?.href).toBe('https://instagram.com/reel/C9xYz12AbCd');
    expect(linkIn('https://www.savta-recipes.co.il/cake).')?.href).toBe('https://www.savta-recipes.co.il/cake');
  });
  it('returns null for plain recipe text or long text with a link inside', () => {
    expect(linkIn('2 כוסות קמח, 3 ביצים')).toBeNull();
    expect(linkIn(`${'מערבבים היטב. '.repeat(30)} https://example.com/x`)).toBeNull();
    expect(linkIn('')).toBeNull();
  });
});

describe('embedUrlFor', () => {
  it('builds official embed URLs on fixed hosts only', () => {
    expect(embedUrlFor('https://www.instagram.com/reel/C9xYz12AbCd/')).toBe('https://www.instagram.com/reel/C9xYz12AbCd/embed/');
    expect(embedUrlFor('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(embedUrlFor('https://www.tiktok.com/@savta.cooks/video/7301234567890123456')).toBe('https://www.tiktok.com/embed/v2/7301234567890123456');
    expect(embedUrlFor('https://www.facebook.com/reel/1234567890123456')).toMatch(/^https:\/\/www\.facebook\.com\/plugins\/video\.php\?href=/);
    expect(embedUrlFor('https://www.threads.net/@a/post/C9xYz12AbCd')).toBeNull();
    expect(embedUrlFor('https://www.savta-recipes.co.il/cake')).toBeNull();
    expect(embedUrlFor('javascript:alert(1)')).toBeNull();
  });
});
