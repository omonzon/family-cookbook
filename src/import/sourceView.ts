import { PLATFORMS, type Platform } from '../model/importSchema';
import { platformOfHost } from '../model/reelUrl';

// Helpers for showing where a recipe came from (PLAN.md §13ב). Links are rendered only when safe.

export const PLATFORM_LABELS: Record<Platform, string> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  threads: 'Threads',
};

export interface SourceView {
  platform: Platform | null;
  url: string | null;
  author: string | null;
  authorUrl: string | null;
  originalText?: string | undefined;
}

/** A stored recipe.source (lenient strings) as a view: unknown platforms become null. */
export function viewOfSource(s: { platform: string | null; url: string | null; author: string | null; authorUrl: string | null; originalText?: string | undefined }): SourceView {
  const platform = (PLATFORMS as readonly string[]).includes(s.platform ?? '') ? (s.platform as Platform) : null;
  return { platform, url: s.url, author: s.author, authorUrl: s.authorUrl, originalText: s.originalText };
}

/** A link we render only when it is https and (for credit) on the same platform. */
export function safeLink(href: string | null, platform: Platform | null = null): string | null {
  if (!href) return null;
  try {
    const u = new URL(href);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    if (platform && platformOfHost(u.hostname) !== platform) return null;
    return u.href;
  } catch {
    return null;
  }
}
