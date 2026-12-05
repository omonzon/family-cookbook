import type { Platform } from './importSchema';

// Reel and video links (PLAN.md §13ב), pure and shared by the Worker and the client.
// The Worker is the one that follows short links; this file only parses and canonicalises.

export type ContentType = 'reel' | 'post' | 'video' | 'short' | 'website';

const PLATFORM_ROOTS: Record<Platform, readonly string[]> = {
  instagram: ['instagram.com'],
  facebook: ['facebook.com', 'fb.watch', 'fb.com'],
  tiktok: ['tiktok.com'],
  youtube: ['youtube.com', 'youtu.be'],
  threads: ['threads.net', 'threads.com'],
};

const onRoot = (host: string, root: string) => host === root || host.endsWith(`.${root}`);

/** The platform a host belongs to (exact host or a subdomain of an allowed root), else null. */
export function platformOfHost(host: string): Platform | null {
  const h = host.toLowerCase();
  for (const [p, roots] of Object.entries(PLATFORM_ROOTS) as [Platform, readonly string[]][]) {
    if (roots.some((r) => onRoot(h, r))) return p;
  }
  return null;
}

/** Link shims that carry the real target in a query parameter (no request needed). */
export function shimTarget(u: URL): string | null {
  const h = u.hostname.toLowerCase();
  if (h === 'l.instagram.com' || h === 'l.facebook.com' || h === 'lm.facebook.com' || h === 'l.threads.net' || h === 'l.threads.com') {
    return u.searchParams.get('u');
  }
  return null;
}

/** Short links that only a request can expand (each hop is re-checked by the Worker). */
export function needsExpansion(u: URL): boolean {
  const h = u.hostname.toLowerCase();
  if (h === 'vm.tiktok.com' || h === 'vt.tiktok.com' || onRoot(h, 'fb.watch')) return true;
  if (onRoot(h, 'tiktok.com') && /^\/t\/[A-Za-z0-9]+\/?$/.test(u.pathname)) return true;
  if (onRoot(h, 'facebook.com') && /^\/share\/(?:r|v|p)\/[A-Za-z0-9]+\/?$/.test(u.pathname)) return true;
  return false;
}

export interface PlatformUrl {
  url: string;
  platform: Platform;
  contentType: Exclude<ContentType, 'website'>;
}

const CODE = '([A-Za-z0-9_-]{5,64})';
const NUM = '(\\d{5,25})';
const USER = '(@[A-Za-z0-9._-]{1,64})';

/**
 * Canonical form of a platform link: https, www host, no tracking parameters, no fragment.
 * Returns null for a platform page that isn't a post/reel/video (a profile, the home page...).
 */
export function canonicalPlatformUrl(u: URL): PlatformUrl | null {
  const platform = platformOfHost(u.hostname);
  if (!platform) return null;
  const path = u.pathname.replace(/\/+$/, '');
  const h = u.hostname.toLowerCase();
  let m: RegExpExecArray | null;
  switch (platform) {
    case 'youtube': {
      if (h === 'youtu.be' && (m = new RegExp(`^/${CODE}$`).exec(path))) return { platform, url: `https://www.youtube.com/watch?v=${m[1]}`, contentType: 'video' };
      if ((m = new RegExp(`^/shorts/${CODE}$`).exec(path))) return { platform, url: `https://www.youtube.com/shorts/${m[1]}`, contentType: 'short' };
      if ((m = new RegExp(`^/(?:live|embed)/${CODE}$`).exec(path))) return { platform, url: `https://www.youtube.com/watch?v=${m[1]}`, contentType: 'video' };
      const v = u.searchParams.get('v');
      if (path === '/watch' && v && /^[A-Za-z0-9_-]{5,64}$/.test(v)) return { platform, url: `https://www.youtube.com/watch?v=${v}`, contentType: 'video' };
      return null;
    }
    case 'instagram': {
      if ((m = new RegExp(`^(?:/[A-Za-z0-9._]{1,64})?/(reels?|p|tv)/${CODE}$`).exec(path))) {
        const kind = m[1] === 'p' ? 'p' : m[1] === 'tv' ? 'tv' : 'reel';
        return { platform, url: `https://www.instagram.com/${kind}/${m[2]}/`, contentType: kind === 'p' ? 'post' : kind === 'tv' ? 'video' : 'reel' };
      }
      return null;
    }
    case 'tiktok': {
      if ((m = new RegExp(`^/${USER}/(video|photo)/${NUM}$`).exec(path))) {
        return { platform, url: `https://www.tiktok.com/${m[1]}/${m[2]}/${m[3]}`, contentType: m[2] === 'photo' ? 'post' : 'reel' };
      }
      return null;
    }
    case 'facebook': {
      if ((m = new RegExp(`^/reels?/${NUM}$`).exec(path))) return { platform, url: `https://www.facebook.com/reel/${m[1]}`, contentType: 'reel' };
      const v = u.searchParams.get('v');
      if ((path === '/watch' || path === '/video.php') && v && /^\d{5,25}$/.test(v)) return { platform, url: `https://www.facebook.com/watch/?v=${v}`, contentType: 'video' };
      if ((m = new RegExp(`^/([A-Za-z0-9.-]{1,80})/videos/(?:[A-Za-z0-9.-]{1,80}/)?${NUM}$`).exec(path))) {
        return { platform, url: `https://www.facebook.com/${m[1]}/videos/${m[2]}`, contentType: 'video' };
      }
      if ((m = new RegExp(`^/([A-Za-z0-9.-]{1,80})/posts/([A-Za-z0-9]{5,80})$`).exec(path))) {
        return { platform, url: `https://www.facebook.com/${m[1]}/posts/${m[2]}`, contentType: 'post' };
      }
      return null;
    }
    case 'threads': {
      if ((m = new RegExp(`^/${USER}/post/${CODE}$`).exec(path))) return { platform, url: `https://www.threads.net/${m[1]}/post/${m[2]}`, contentType: 'post' };
      return null;
    }
  }
}

const TRACKING_PARAM = /^(?:utm_.*|fbclid|gclid|dclid|msclkid|mc_[a-z]+|igsh|igshid|si|_hsenc|_hsmi|ref|ref_src|mibextid|share_.*)$/i;

/** A website link without tracking parameters or fragment (the query is otherwise kept). */
export function canonicalWebsiteUrl(u: URL): string {
  const c = new URL(u.href);
  c.hash = '';
  for (const k of [...c.searchParams.keys()]) if (TRACKING_PARAM.test(k)) c.searchParams.delete(k);
  c.hostname = c.hostname.toLowerCase();
  return c.href;
}

/** SHA-256 hex of the canonical URL: the duplicate key within a family (source.urlHash). */
export async function urlHash(canonical: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Pasted or shared text → a URL to import, if it is (or contains only) a link. */
export function linkIn(text: string): URL | null {
  const t = text.trim();
  const m = /(?:https?:\/\/|(?:www\.)?(?:instagram|facebook|tiktok|youtube|threads)\.(?:com|net)\/|youtu\.be\/|fb\.watch\/)\S+/i.exec(t);
  if (!m) return null;
  // Only when the text is essentially just the link (a shared title + link is fine too).
  const rest = t.replace(m[0], '').trim();
  if (rest.length > 200) return null;
  try {
    const raw = /^https?:\/\//i.test(m[0]) ? m[0] : `https://${m[0]}`;
    const u = new URL(raw.replace(/[),.;!?]+$/, ''));
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
  } catch {
    return null;
  }
}

/** True for a link the import screen can take (platform or website). */
export function isSupportedLink(text: string): boolean {
  return linkIn(text) !== null;
}

/**
 * The official embed for the source block (click-to-load only). Built from the canonical URL
 * here, never from a third party's HTML, so the frame host is always one in the CSP frame-src.
 */
export function embedUrlFor(canonical: string): string | null {
  let u: URL;
  try {
    u = new URL(canonical);
  } catch {
    return null;
  }
  const p = canonicalPlatformUrl(u);
  if (!p) return null;
  let m: RegExpExecArray | null;
  switch (p.platform) {
    case 'youtube':
      if ((m = /[?&]v=([A-Za-z0-9_-]{5,64})/.exec(p.url)) || (m = /\/shorts\/([A-Za-z0-9_-]{5,64})/.exec(p.url))) return `https://www.youtube-nocookie.com/embed/${m[1]}`;
      return null;
    case 'instagram':
      return `${p.url}embed/`;
    case 'tiktok':
      if (p.contentType === 'reel' && (m = /\/video\/(\d{5,25})$/.exec(p.url))) return `https://www.tiktok.com/embed/v2/${m[1]}`;
      return null;
    case 'facebook':
      return p.contentType === 'post' ? null : `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(p.url)}&show_text=false`;
    case 'threads':
      return null;
  }
}
