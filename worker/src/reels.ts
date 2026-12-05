import type { Env } from './env';
import { HttpError } from './errors';
import { checkPlatformUrl, checkPublicUrl, egressFetch, fetchHtmlText, fetchJson, followRedirects } from './egress';
import type { Platform, ResolveResponse } from '../../src/model/importSchema';
import { canonicalPlatformUrl, canonicalWebsiteUrl, needsExpansion, platformOfHost, shimTarget, urlHash } from '../../src/model/reelUrl';
import { hasCommentCue } from './jsonld';

// Link resolution and oEmbed (PLAN.md §13ב). Platform videos are never downloaded here.

/** Cleans a pasted/shared link: shims unwrapped, short links expanded (allowlist on each hop). */
export async function resolveLink(raw: string, env: Env, fetchFn: typeof fetch): Promise<ResolveResponse> {
  let current = raw.trim();
  for (let depth = 0; depth < 3; depth++) {
    const u = checkPublicUrl(current);
    const inner = shimTarget(u);
    if (inner) {
      current = inner;
      continue;
    }
    if (!platformOfHost(u.hostname)) {
      const url = canonicalWebsiteUrl(u);
      return { url, urlHash: await urlHash(url), platform: null, contentType: 'website' };
    }
    let target = u;
    if (needsExpansion(u)) {
      const { url } = await followRedirects(u, checkPlatformUrl, egressFetch(env, fetchFn), { method: 'GET', headers: { Accept: 'text/html' } }).then(async (r) => {
        await r.res.body?.cancel();
        return r;
      });
      target = url;
      const again = shimTarget(target);
      if (again) {
        current = again;
        continue;
      }
    }
    const p = canonicalPlatformUrl(target);
    if (!p) throw new HttpError(400, 'unsupported_url', 'This link is not a post, reel or video');
    return { url: p.url, urlHash: await urlHash(p.url), platform: p.platform, contentType: p.contentType };
  }
  throw new HttpError(400, 'unsupported_url', 'Too many nested links');
}

/**
 * Public oEmbed endpoints. Meta's are used without an access token (public posts only), as
 * announced for June 2026; TikTok and YouTube have always been public. All still to be checked
 * live (OPEN_QUESTIONS.md).
 */
export const OEMBED: Record<Platform, (url: string) => string> = {
  instagram: (u) => `https://graph.facebook.com/v23.0/instagram_oembed?omitscript=true&url=${encodeURIComponent(u)}`,
  facebook: (u) => `https://graph.facebook.com/v23.0/oembed_video?omitscript=true&url=${encodeURIComponent(u)}`,
  threads: (u) => `https://graph.threads.net/v1.0/oembed?url=${encodeURIComponent(u)}`,
  tiktok: (u) => `https://www.tiktok.com/oembed?url=${encodeURIComponent(u)}`,
  youtube: (u) => `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(u)}`,
};

export interface PostInfo {
  caption: string;
  author: string | null;
  authorUrl: string | null;
  /**
   * IMPORT_PLAN G1: the post's picture as the platform gave it (oEmbed `thumbnail_url`, or the
   * Instagram embed page's main image). Not yet trusted: `acceptImageUrl` is the final gate.
   */
  imageUrl: string | null;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/**
 * The caption and creator of a public post. A private/deleted post is a friendly 404.
 * Instagram: since 2026-11 Meta's tokenless oEmbed answers without "title" (the caption) and
 * without the author, so an empty result (or a transient oEmbed failure) falls back to the public
 * embed page. If that yields nothing either, the caller sees what it saw before: an empty caption,
 * or the original oEmbed error.
 */
export async function fetchPost(platform: Platform, url: string, env: Env, fetchFn: typeof fetch): Promise<PostInfo> {
  if (platform !== 'instagram') return fetchOembed(platform, url, env, fetchFn);
  let info: PostInfo | null = null;
  let failure: unknown = null;
  try {
    info = await fetchOembed(platform, url, env, fetchFn);
  } catch (e) {
    // Private/deleted (404) and rate limits are answers in their own right; anything else may be a blip.
    if (e instanceof HttpError && (e.status === 404 || e.status === 429)) throw e;
    failure = e;
  }
  if (info && info.caption.trim()) return info;
  const embed = await fetchInstagramEmbed(url, env, fetchFn);
  if (!embed) {
    if (failure) throw failure;
    return info ?? { caption: '', author: null, authorUrl: null, imageUrl: null };
  }
  // The post's own picture (oEmbed, when it still sends one) wins; the embed page's main image is the fallback.
  const imageUrl = info?.imageUrl ?? embed.imageUrl;
  // The oEmbed creator (when it still sends one) wins; the page's username is the fallback.
  if (info?.author) return { caption: embed.caption, author: info.author, authorUrl: info.authorUrl, imageUrl };
  const handle = embed.username;
  return { caption: embed.caption, author: handle, authorUrl: handle ? `https://www.instagram.com/${handle}/` : null, imageUrl };
}

const INSTAGRAM_EMBED_MAX_BYTES = 600 * 1024;
const SHORTCODE = /^[A-Za-z0-9_-]{5,40}$/;

/** Only instagram.com itself: a redirect of the embed page to any other host is refused. */
function checkInstagramUrl(raw: string | URL): URL {
  const u = checkPlatformUrl(raw);
  if (platformOfHost(u.hostname) !== 'instagram') throw new HttpError(400, 'blocked_url', 'This link leaves Instagram');
  return u;
}

/**
 * The caption from Instagram's public embed page. The URL is built only from the validated
 * shortcode (never from the user's raw link, so no query string or path can ride along). Every
 * failure is a null: the caller falls back to "no caption", as before.
 */
async function fetchInstagramEmbed(url: string, env: Env, fetchFn: typeof fetch): Promise<{ caption: string; username: string | null; imageUrl: string | null } | null> {
  try {
    const u = new URL(url);
    if (platformOfHost(u.hostname) !== 'instagram') return null;
    const m = /^(?:\/[A-Za-z0-9._]{1,64})?\/(reels?|p|tv)\/([^/]+)\/?$/.exec(u.pathname);
    const code = m?.[2];
    if (!m || !code || !SHORTCODE.test(code)) return null;
    const kind = m[1] === 'p' || m[1] === 'tv' ? 'p' : 'reel';
    const page = await fetchHtmlText(`https://www.instagram.com/${kind}/${code}/embed/captioned/`, checkInstagramUrl, INSTAGRAM_EMBED_MAX_BYTES, env, fetchFn);
    if (!page) return null;
    const parsed = parseInstagramEmbedCaption(page);
    const imageUrl = instagramImageUrl(page);
    return parsed.caption || parsed.username ? { ...parsed, imageUrl } : null;
  } catch {
    return null;
  }
}

/** Instagram's picture hosts: only `*.cdninstagram.com` and `*.fbcdn.net` (a look-alike name never matches). */
const INSTAGRAM_IMAGE_HOST = /(?:^|\.)(?:cdninstagram\.com|fbcdn\.net)$/;

/** The URL, normalised, when it is https with no credentials and on an Instagram image host; else null. */
function instagramImageHost(raw: string): string | null {
  try {
    const u = new URL(decodeEntities(raw.trim()));
    if (u.protocol !== 'https:' || u.username || u.password || u.href.length > 2048) return null;
    return INSTAGRAM_IMAGE_HOST.test(u.hostname.toLowerCase()) ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * The main picture of an Instagram /embed/captioned/ page: the first <img> whose class holds
 * "EmbeddedMediaImage" (the profile picture and icons have other classes). Only Instagram's own
 * image hosts are accepted; anything else, and any parse trouble, is null.
 */
export function instagramImageUrl(html: string): string | null {
  try {
    for (const t of htmlTokens(html)) {
      if (t.kind !== 'open' || t.name !== 'img' || !classesOf(t.attrs).split(/\s+/).includes('EmbeddedMediaImage')) continue;
      const src = /(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(t.attrs)?.slice(1).find((x) => x !== undefined);
      return src ? instagramImageHost(src) : null;
    }
  } catch {
    // fall through
  }
  return null;
}

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'wbr', 'source', 'area', 'col', 'embed', 'base', 'param', 'track']);

export type Tok = { kind: 'open'; name: string; attrs: string; selfClosing: boolean } | { kind: 'close'; name: string } | { kind: 'text'; text: string };

/**
 * A small forgiving HTML tokenizer (one linear pass, no regex backtracking): comments, doctype and
 * the raw text of <script>/<style> are dropped; quoted attribute values may contain ">".
 */
export function* htmlTokens(html: string): Generator<Tok> {
  let i = 0;
  const n = html.length;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt < 0) {
      yield { kind: 'text', text: html.slice(i) };
      return;
    }
    if (lt > i) yield { kind: 'text', text: html.slice(i, lt) };
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    const next = html.charAt(lt + 1);
    if (next === '!' || next === '?') {
      const end = html.indexOf('>', lt + 2);
      i = end < 0 ? n : end + 1;
      continue;
    }
    const closing = next === '/';
    const nameStart = lt + (closing ? 2 : 1);
    let j = nameStart;
    while (j < n && /[A-Za-z0-9:-]/.test(html.charAt(j))) j++;
    if (j === nameStart || !/[A-Za-z]/.test(html.charAt(nameStart))) {
      yield { kind: 'text', text: '<' }; // a literal "<" (e.g. "<3")
      i = lt + 1;
      continue;
    }
    const name = html.slice(nameStart, j).toLowerCase();
    let quote = '';
    let k = j;
    for (; k < n; k++) {
      const c = html.charAt(k);
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '>') break;
    }
    const attrs = html.slice(j, k);
    i = Math.min(n, k + 1);
    if (closing) {
      yield { kind: 'close', name };
      continue;
    }
    yield { kind: 'open', name, attrs, selfClosing: attrs.trimEnd().endsWith('/') };
    if (name === 'script' || name === 'style') {
      // raw text up to the matching close tag (or the end of the document)
      let from = i;
      for (;;) {
        const c = html.indexOf('</', from);
        if (c < 0) {
          i = n;
          break;
        }
        if (html.slice(c + 2, c + 2 + name.length).toLowerCase() === name) {
          const end = html.indexOf('>', c);
          i = end < 0 ? n : end + 1;
          yield { kind: 'close', name };
          break;
        }
        from = c + 2;
      }
    }
  }
}

export const classesOf = (attrs: string): string => /(?:^|\s)class\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs)?.slice(1).find((x) => x !== undefined) ?? '';

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', lrm: '‎', rlm: '‏', laquo: '«', raquo: '»', bull: '•', middot: '·',
};

/** One pass: numeric (&#x5e6; &#1497;) and common named entities. Unknown ones stay as written. */
export function decodeEntities(s: string): string {
  return s.replace(/&(?:#([xX][0-9a-fA-F]{1,6}|[0-9]{1,7})|([A-Za-z]{2,8}));/g, (all, num: string | undefined, name: string | undefined) => {
    if (num !== undefined) {
      const cp = /^x/i.test(num) ? parseInt(num.slice(1), 16) : parseInt(num, 10);
      return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '';
    }
    return NAMED_ENTITIES[(name ?? '').toLowerCase()] ?? all;
  });
}

/** Control characters and bidi overrides/isolates (which can disguise text) never reach the caption. */
function isHiddenChar(cp: number): boolean {
  return (cp <= 0x1f && cp !== 0x09 && cp !== 0x0a) || cp === 0x7f || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069);
}

const hrefOf = (attrs: string): string | null => {
  const raw = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(attrs)?.slice(1).find((x) => x !== undefined);
  if (!raw) return null;
  try {
    const u = checkPublicUrl(decodeEntities(raw.trim()));
    const inner = shimTarget(u);
    const target = inner ? checkPublicUrl(inner) : u;
    return !platformOfHost(target.hostname) ? target.href : null;
  } catch {
    return null;
  }
};

function sanitiseEmbedText(raw: string, maxLen: number): string {
  let text = [...decodeEntities(raw.slice(0, 60_000))].filter((c) => !isHiddenChar(c.codePointAt(0) ?? 0)).join('');
  for (let pass = 0; pass < 5 && /<[A-Za-z/!?][^<>]*>/.test(text); pass++) text = text.replace(/<[A-Za-z/!?][^<>]*>/g, '');
  text = text.replace(/<(?=[A-Za-z/!?])/g, '');
  return text
    .split('\n')
    .map((line) => line.replace(/[^\S\n]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLen);
}

/**
 * Parses tokens into plain text, preserving valid external https recipe links inside `<a href>`
 * tags (since creators often write "המתכון כאן" as the link text).
 */
function renderTokensText(tokens: readonly Tok[]): string {
  let out = '';
  let skip: { name: string; depth: number } | null = null;
  let linkStack: { href: string | null; textStart: number } | null = null;
  for (const t of tokens) {
    if (skip) {
      if (t.kind === 'open' && t.name === skip.name && !t.selfClosing && !VOID_TAGS.has(t.name)) skip.depth++;
      else if (t.kind === 'close' && t.name === skip.name && --skip.depth === 0) skip = null;
      continue;
    }
    if (t.kind === 'text') {
      out += t.text;
    } else if (t.kind === 'open') {
      if (t.name === 'br') {
        out += '\n';
        continue;
      }
      if (t.name === 'script' || t.name === 'style' || /Username/.test(classesOf(t.attrs))) {
        if (!t.selfClosing && !VOID_TAGS.has(t.name)) skip = { name: t.name, depth: 1 };
        continue;
      }
      if (t.name === 'a' && !t.selfClosing && !linkStack) {
        linkStack = { href: hrefOf(t.attrs), textStart: out.length };
      } else if (t.name === 'p' || t.name === 'div' || t.name === 'li') {
        out += '\n';
      }
    } else {
      if (t.name === 'a' && linkStack) {
        const href = linkStack.href;
        const innerSlice = out.slice(linkStack.textStart);
        linkStack = null;
        if (href && !innerSlice.includes(href)) {
          out += ` ${href} `;
        }
      } else if (t.name === 'p' || t.name === 'div' || t.name === 'li') {
        out += '\n';
      }
    }
  }
  return out;
}

/**
 * Extracts author replies and first continuation comments from an Instagram embed `<div class="CaptionComments">`
 * block, ignoring random fan chatter unless written by the post creator or referenced by the caption.
 */
function extractEmbedContinuationComments(
  commentTokens: readonly Tok[],
  authorUsername: string | null,
  captionText: string,
): string[] {
  const comments: { commenter: string | null; bodyTokens: Tok[] }[] = [];
  let inCommentDepth = 0;
  let curTokens: Tok[] = [];
  let curUser: string | null = null;
  let userAnchor = false;
  let userAnchorText = '';

  const flush = () => {
    if (curTokens.length > 0 || curUser) {
      comments.push({ commenter: curUser, bodyTokens: curTokens });
    }
    curTokens = [];
    curUser = null;
    userAnchor = false;
    userAnchorText = '';
  };

  for (const t of commentTokens) {
    if (inCommentDepth === 0) {
      if (t.kind === 'open' && t.name === 'div' && !t.selfClosing && /\bComment\b/.test(classesOf(t.attrs))) {
        inCommentDepth = 1;
      }
      continue;
    }
    if (t.kind === 'open' && t.name === 'div' && !t.selfClosing) inCommentDepth++;
    else if (t.kind === 'close' && t.name === 'div' && --inCommentDepth === 0) {
      flush();
      continue;
    }
    if (t.kind === 'open' && t.name === 'a' && !userAnchor && /CommentUsername/.test(classesOf(t.attrs))) {
      userAnchor = true;
      userAnchorText = '';
      continue;
    }
    if (userAnchor) {
      if (t.kind === 'text') userAnchorText += t.text;
      else if (t.kind === 'close' && t.name === 'a') {
        const handle = userAnchorText.trim();
        if (/^[A-Za-z0-9._]{1,30}$/.test(handle)) curUser = handle;
        userAnchor = false;
      }
      continue;
    }
    curTokens.push(t);
  }
  flush();

  const cued = hasCommentCue(captionText);
  const out: string[] = [];
  for (const c of comments) {
    const text = sanitiseEmbedText(renderTokensText(c.bodyTokens), 4_000);
    if (text.length < 15) continue;
    const isAuthor = Boolean(authorUsername && c.commenter && c.commenter.toLowerCase() === authorUsername.toLowerCase());
    if (isAuthor || (cued && out.length === 0)) {
      out.push(text);
    }
    if (out.length >= 2) break;
  }
  return out;
}

/**
 * The caption and creator handle out of an Instagram /embed/captioned/ page. Takes the first
 * element with class "Caption": the leading link is the username, the rest is the text (<br> → line
 * break); author continuation comments or first comments referenced by the caption inside
 * `CaptionComments` are merged with a separator, while fan chatter is dropped.
 */
export function parseInstagramEmbedCaption(html: string): { caption: string; username: string | null } {
  const none = { caption: '', username: null };
  try {
    const inner: Tok[] = [];
    let depth = 0;
    for (const t of htmlTokens(html)) {
      if (depth === 0) {
        if (t.kind === 'open' && t.name === 'div' && !t.selfClosing && classesOf(t.attrs).split(/\s+/).includes('Caption')) depth = 1;
        continue;
      }
      if (t.kind === 'open' && t.name === 'div' && !t.selfClosing) depth++;
      else if (t.kind === 'close' && t.name === 'div' && --depth === 0) break;
      inner.push(t);
    }
    if (!inner.length) return none;

    const mainTokens: Tok[] = [];
    const commentTokens: Tok[] = [];
    let username: string | null = null;
    let lead: 'start' | 'anchor' | 'done' = 'start';
    let anchorText = '';
    let commentsDepth: number | null = null;

    for (const t of inner) {
      if (commentsDepth !== null) {
        if (t.kind === 'open' && t.name === 'div' && !t.selfClosing) commentsDepth++;
        else if (t.kind === 'close' && t.name === 'div' && --commentsDepth === 0) {
          commentsDepth = null;
          continue;
        }
        commentTokens.push(t);
        continue;
      }
      if (lead === 'start' && t.kind === 'open' && t.name === 'a') {
        lead = 'anchor';
        continue;
      }
      if (lead === 'anchor') {
        if (t.kind === 'text') anchorText += t.text;
        else if (t.kind === 'close' && t.name === 'a') {
          const handle = anchorText.trim();
          username = /^[A-Za-z0-9._]{1,30}$/.test(handle) ? handle : null;
          lead = 'done';
        }
        continue;
      }
      if (t.kind === 'text' && lead === 'start' && t.text.trim()) lead = 'done';
      if (t.kind === 'open' && t.name === 'div' && !t.selfClosing && /CaptionComments/.test(classesOf(t.attrs))) {
        commentsDepth = 1;
        continue;
      }
      mainTokens.push(t);
    }

    const mainCaption = sanitiseEmbedText(renderTokensText(mainTokens), 10_000);
    const continuationComments = commentTokens.length
      ? extractEmbedContinuationComments(commentTokens, username, mainCaption)
      : [];
    const caption = continuationComments.length
      ? `${mainCaption}\n\n--- המשך מהתגובות ---\n${continuationComments.join('\n\n')}`.trim().slice(0, 10_000)
      : mainCaption;
    return { caption, username };
  } catch {
    return none;
  }
}

async function fetchOembed(platform: Platform, url: string, env: Env, fetchFn: typeof fetch): Promise<PostInfo> {
  const { status, json, headers } = await fetchJson(OEMBED[platform](url), env, fetchFn);
  if (status === 429) {
    const sec = Math.min(3600, Math.max(1, Number(headers.get('Retry-After')) || 60));
    throw new HttpError(429, 'rate_limited', 'The platform is busy, try again soon', { 'Retry-After': String(sec) });
  }
  if (status >= 400 && status < 500) throw new HttpError(404, 'post_unavailable', 'The post is private, deleted or expired');
  if (status !== 200 || typeof json !== 'object' || json === null) throw new HttpError(502, 'upstream', 'The platform did not answer as expected');
  const o = json as Record<string, unknown>;
  // Instagram/TikTok/Threads put the caption in "title"; YouTube's title is just the video title.
  const caption = str(o.title).slice(0, 10_000);
  const author = str(o.author_name).slice(0, 100) || null;
  let authorUrl: string | null = null;
  try {
    const a = new URL(str(o.author_url));
    // Credit links must point back to the same platform, over https.
    if (a.protocol === 'https:' && !a.username && platformOfHost(a.hostname) === platform) authorUrl = a.href;
  } catch {
    authorUrl = null;
  }
  // The thumbnail is a candidate only (acceptImageUrl is the gate). Instagram's must sit on Meta's image hosts.
  const thumb = str(o.thumbnail_url).slice(0, 2048);
  const imageUrl = thumb ? (platform === 'instagram' ? instagramImageHost(thumb) : thumb) : null;
  return { caption, author, authorUrl, imageUrl };
}

/** Links in a caption that might lead to the full recipe (not back to a platform). */
export function recipeLinksIn(caption: string): string[] {
  const out: string[] = [];
  for (const m of caption.matchAll(/https?:\/\/[^\s<>"'`)\]]+/gi)) {
    const raw = m[0].replace(/[.,;:!?]+$/, '');
    try {
      const u = checkPublicUrl(raw);
      const inner = shimTarget(u);
      const target = inner ? checkPublicUrl(inner) : u;
      if (!platformOfHost(target.hostname)) out.push(target.href);
    } catch {
      // not importable (http, IP, ...): skip
    }
    if (out.length >= 2) break;
  }
  return out;
}
