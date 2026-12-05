import { checkPublicUrl } from './egress';
import { decodeEntities } from './jsonld';
import { htmlTokens } from './reels';

// IMPORT_PLAN G1: the main photo of a recipe page. Nothing is fetched here: this only finds a link
// the browser may later ask the Worker for (G2, `/import/image`, which checks everything again).
// A page is untrusted, so a candidate is returned only when it is an https link on a public host,
// has no credentials and is at most 2048 characters. Anything else is dropped, never "fixed"
// (an `http:` link is not upgraded to https).

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

const MAX_URL = 2048;

/**
 * The single gate for an image link from a page or a platform: a normalised absolute https URL on a
 * public host (the same `checkPublicUrl` the page fetch uses), or null. `base` resolves a relative
 * link and a protocol-relative one; it must itself be https.
 */
export function acceptImageUrl(raw: unknown, base?: string): string | null {
  if (typeof raw !== 'string') return null;
  const text = raw.trim();
  if (!text || text.length > MAX_URL) return null;
  try {
    const u = base ? new URL(text, base) : new URL(text);
    if (u.protocol !== 'https:' || u.username || u.password || u.href.length > MAX_URL) return null;
    return checkPublicUrl(u).href;
  } catch {
    return null;
  }
}

interface Candidate {
  url: string;
  width: number;
}

/** The `image` property of a schema.org Recipe: a string, an ImageObject, or a list of either. */
function jsonLdCandidates(image: unknown, out: Candidate[], depth = 0): void {
  if (depth > 3 || out.length >= 20) return;
  if (typeof image === 'string') {
    out.push({ url: image, width: 0 });
    return;
  }
  if (Array.isArray(image)) {
    for (const i of image) jsonLdCandidates(i, out, depth + 1);
    return;
  }
  if (!isObj(image)) return;
  const url = typeof image.url === 'string' ? image.url : typeof image.contentUrl === 'string' ? image.contentUrl : null;
  if (!url) return;
  const w = typeof image.width === 'number' ? image.width : typeof image.width === 'string' ? Number(image.width) : 0;
  out.push({ url, width: Number.isFinite(w) && w > 0 ? w : 0 });
}

const attr = (attrs: string, name: string): string | null => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs);
  const v = m?.slice(1).find((x) => x !== undefined);
  return v === undefined ? null : decodeEntities(v);
};

/** The `content` of the page's og:image and twitter:image meta tags, in that order of preference (head only). */
function metaCandidates(html: string): string[] {
  const og: string[] = [];
  const secure: string[] = [];
  const tw: string[] = [];
  for (const t of htmlTokens(html)) {
    if (t.kind === 'open' && t.name === 'body') break;
    if (t.kind !== 'open' || t.name !== 'meta') continue;
    const key = (attr(t.attrs, 'property') ?? attr(t.attrs, 'name') ?? '').trim().toLowerCase();
    const content = attr(t.attrs, 'content');
    if (!content) continue;
    if (key === 'og:image:secure_url') secure.push(content);
    else if (key === 'og:image') og.push(content);
    else if (key === 'twitter:image' || key === 'twitter:image:src') tw.push(content);
  }
  return [...secure, ...og, ...tw];
}

/**
 * Order: the JSON-LD Recipe image (the largest width when several objects say one, else the first),
 * then og:image / og:image:secure_url, then twitter:image. The first candidate that passes
 * `acceptImageUrl` wins; null when none does. Never throws.
 */
export function pickImageUrl(html: string, baseUrl: string, jsonLd: unknown[]): string | null {
  try {
    for (const recipe of jsonLd) {
      if (!isObj(recipe)) continue;
      const found: Candidate[] = [];
      jsonLdCandidates(recipe.image, found);
      // A stable sort: widest first, the ones that say no width keep their order after them.
      const ranked = found.map((c, i) => ({ c, i })).sort((a, b) => b.c.width - a.c.width || a.i - b.i);
      for (const { c } of ranked) {
        const ok = acceptImageUrl(decodeEntities(c.url), baseUrl);
        if (ok) return ok;
      }
    }
    for (const raw of metaCandidates(html)) {
      const ok = acceptImageUrl(raw, baseUrl);
      if (ok) return ok;
    }
  } catch {
    // a page that breaks the scanner has no usable image
  }
  return null;
}
