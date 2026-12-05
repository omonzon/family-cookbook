import type { Env } from './env';
import { isDemoProject } from './env';
import { HttpError } from './errors';
import { platformOfHost } from '../../src/model/reelUrl';

// Every request the Worker makes to a third party (web pages, oEmbed, Gemini) goes through here.
// SSRF guard (PLAN.md §13ב): https only, no IP literals in any notation, no userinfo, standard
// port, no local/internal names, every redirect re-checked, size and time limits, content type.

export const PAGE_MAX_BYTES = 2 * 1024 * 1024;
export const FETCH_TIMEOUT_MS = 10_000;
export const MAX_REDIRECTS = 5;
const USER_AGENT = 'FamilyCookbookImport/1.0 (+recipe import for a private family cookbook)';

const BLOCKED_SUFFIXES = ['localhost', 'local', 'internal', 'intranet', 'lan', 'home', 'corp', 'arpa', 'onion', 'test', 'example', 'invalid', 'localdomain'];

const blocked = (why: string) => new HttpError(400, 'blocked_url', why);

/**
 * Parses and checks a URL the Worker is about to fetch. The WHATWG parser already turns decimal,
 * octal and hex IPv4 forms (2130706433, 0177.0.0.1, 0x7f.1) into dotted form, so one dotted-quad
 * check catches them all; IPv6 literals keep their brackets.
 */
export function checkPublicUrl(raw: string | URL): URL {
  let u: URL;
  try {
    u = new URL(typeof raw === 'string' ? raw.trim() : raw.href);
  } catch {
    throw blocked('Not a valid URL');
  }
  if (u.href.length > 2048) throw blocked('URL too long');
  if (u.protocol !== 'https:') throw blocked('Only https links can be imported');
  if (u.username || u.password) throw blocked('Links with a user name are not allowed');
  if (u.port !== '' && u.port !== '443') throw blocked('Only the standard port is allowed');
  const host = u.hostname.toLowerCase();
  if (host.startsWith('[') || host.includes(':')) throw blocked('IP addresses are not allowed');
  if (/^[\d.]+$/.test(host) || /^(?:\d+\.){3}\d+$/.test(host)) throw blocked('IP addresses are not allowed');
  if (/^0x/i.test(host) || /(?:^|\.)0x[0-9a-f]+$/i.test(host)) throw blocked('IP addresses are not allowed');
  if (host.endsWith('.')) throw blocked('Unexpected host name');
  if (!host.includes('.')) throw blocked('Unexpected host name');
  const tld = host.slice(host.lastIndexOf('.') + 1);
  if (BLOCKED_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`)) || /^\d+$/.test(tld)) throw blocked('Unexpected host name');
  if (!/^[a-z0-9.-]+$/.test(host)) throw blocked('Unexpected host name'); // punycode is ASCII already
  return u;
}

/** A platform link: the general checks plus the allowlist (instagram, facebook, tiktok...). */
export function checkPlatformUrl(raw: string | URL): URL {
  const u = checkPublicUrl(raw);
  if (!platformOfHost(u.hostname)) throw blocked('This link leaves the allowed platforms');
  return u;
}

/**
 * The transport. For demo (emulator) projects only, `EGRESS_STUB` sends every outbound request
 * to a local stub with the real target in a header, so e2e never reaches the internet. The checks
 * above always run on the real target first.
 */
export function egressFetch(env: Env, fetchFn: typeof fetch): (url: string, init?: RequestInit) => Promise<Response> {
  const stub = isDemoProject(env) ? env.EGRESS_STUB : undefined;
  if (!stub) return (url, init) => fetchFn(url, init);
  return (url, init) => {
    const headers = new Headers(init?.headers);
    headers.set('X-Egress-Url', url);
    return fetchFn(`${stub}/egress`, { ...init, headers });
  };
}

/** Reads at most `max` bytes of a body (the Content-Length header is a hint, not a promise). */
export async function readLimited(res: Response, max: number, signal?: AbortSignal): Promise<Uint8Array> {
  const declared = Number(res.headers.get('Content-Length') ?? '0');
  if (declared > max) {
    await res.body?.cancel();
    throw new HttpError(413, 'payload_too_large', 'The page is too large to import');
  }
  if (!res.body) return new Uint8Array();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  // An abort (a read that must stop, whatever the body is doing) cancels the reader, which also frees a read that is waiting.
  const onAbort = () => void reader.cancel().catch(() => {});
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (signal?.aborted) throw new HttpError(504, 'upstream_timeout', 'The body took too long to arrive');
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel();
        throw new HttpError(413, 'payload_too_large', 'The page is too large to import');
      }
      chunks.push(value);
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function charsetOf(contentType: string): string {
  const m = /charset=["']?([A-Za-z0-9_-]+)/i.exec(contentType);
  return m?.[1] ?? 'utf-8';
}

export function decode(bytes: Uint8Array, contentType: string): string {
  try {
    return new TextDecoder(charsetOf(contentType)).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

export interface FetchedPage {
  url: URL;
  html: string;
}

/**
 * GETs a page, following at most 5 redirects by hand so that every hop passes `check` again
 * (a redirect to 169.254.169.254 or to a site off the allowlist is refused).
 */
export async function followRedirects(
  start: URL,
  check: (u: string | URL) => URL,
  out: (url: string, init?: RequestInit) => Promise<Response>,
  init: RequestInit,
  maxRedirects: number = MAX_REDIRECTS,
  timeoutMs: number = FETCH_TIMEOUT_MS,
): Promise<{ url: URL; res: Response }> {
  let url = check(start);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    let res: Response;
    try {
      res = await out(url.href, { ...init, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    } catch (e) {
      if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new HttpError(504, 'upstream_timeout', 'The site took too long to answer');
      throw new HttpError(502, 'upstream', 'The site could not be reached');
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('Location');
      await res.body?.cancel();
      if (!loc) throw new HttpError(502, 'upstream', 'Redirect without a location');
      url = check(new URL(loc, url));
      continue;
    }
    return { url, res };
  }
  throw new HttpError(502, 'upstream', 'Too many redirects');
}

export async function fetchPublicPage(raw: string | URL, env: Env, fetchFn: typeof fetch): Promise<FetchedPage> {
  const out = egressFetch(env, fetchFn);
  const { url, res } = await followRedirects(checkPublicUrl(raw), checkPublicUrl, out, {
    headers: { Accept: 'text/html,application/xhtml+xml', 'User-Agent': USER_AGENT, 'Accept-Language': 'he,en;q=0.8' },
  });
  if (res.status === 404 || res.status === 410) {
    await res.body?.cancel();
    throw new HttpError(404, 'page_not_found', 'The page was not found');
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new HttpError(502, 'upstream', `The site answered ${res.status}`);
  }
  const type = res.headers.get('Content-Type') ?? '';
  if (!/^\s*(?:text\/html|application\/xhtml\+xml)\b/i.test(type)) {
    await res.body?.cancel();
    throw new HttpError(415, 'unsupported_content', 'The link is not a web page');
  }
  const bytes = await readLimited(res, PAGE_MAX_BYTES);
  return { url, html: decode(bytes, type) };
}

/** A small JSON GET (oEmbed): no redirects followed, 256 KB, 10 s. */
export async function fetchJson(url: string, env: Env, fetchFn: typeof fetch): Promise<{ status: number; json: unknown; headers: Headers }> {
  const out = egressFetch(env, fetchFn);
  let res: Response;
  try {
    res = await out(url, { headers: { Accept: 'application/json', 'User-Agent': USER_AGENT }, redirect: 'manual', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  } catch (e) {
    if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) throw new HttpError(504, 'upstream_timeout', 'The platform took too long to answer');
    throw new HttpError(502, 'upstream', 'The platform could not be reached');
  }
  if (!res.ok) {
    await res.body?.cancel();
    return { status: res.status, json: null, headers: res.headers };
  }
  const bytes = await readLimited(res, 256 * 1024);
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    json = null;
  }
  return { status: res.status, json, headers: res.headers };
}

/**
 * A small HTML GET for one fixed, already-validated third-party URL (the Instagram embed page).
 * Redirects are followed by hand and every hop must pass `check` (so it cannot leave the host);
 * `maxBytes` caps the body (the Content-Length header is only a hint) and the timeout is 10 s.
 * Returns null for any non-200 answer or a non-HTML type; throws only for transport problems.
 */
export async function fetchHtmlText(start: string, check: (u: string | URL) => URL, maxBytes: number, env: Env, fetchFn: typeof fetch): Promise<string | null> {
  const { res } = await followRedirects(new URL(start), check, egressFetch(env, fetchFn), { headers: { Accept: 'text/html', 'User-Agent': USER_AGENT, 'Accept-Language': 'he,en;q=0.8' } });
  if (res.status !== 200 || !/^\s*(?:text\/html|application\/xhtml\+xml)\b/i.test(res.headers.get('Content-Type') ?? '')) {
    await res.body?.cancel();
    return null;
  }
  return decode(await readLimited(res, maxBytes), res.headers.get('Content-Type') ?? '');
}

// ---------------------------------------------------------------------------------------------
// IMPORT_PLAN G2: one image for the import review (`POST /import/image`). The same trust level as a
// page fetch (public hosts only, every hop re-checked, a timeout), with its own limits: 8 MB read
// as a stream, image types only (never SVG or HTML), the type checked by the header AND by the
// first bytes, and errors that are fixed codes with none of the upstream's words.

export const IMAGE_MAX_BYTES = 8 * 1024 * 1024;
/** Hops followed for an image (a CDN rarely needs more than two). */
export const IMAGE_MAX_REDIRECTS = 3;
/**
 * AVIF is not here on purpose (final review L4): its size is an `ispe` box, a claim the AV1 stream need not agree with, so no
 * bound can be put on it without decoding. The request does not ask for it either, so a site serves JPEG or WebP instead.
 */
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;
export type ImageType = (typeof IMAGE_TYPES)[number];

const imageUnavailable = () => new HttpError(502, 'image_unavailable', 'The image could not be fetched');
const imageTooLarge = () => new HttpError(413, 'image_too_large', 'The image is too large (over 8 MB or 40 megapixels)');
const imageType = () => new HttpError(415, 'image_type', 'The link is not a supported image');

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));

/** The image type the first bytes say, or null (SVG, HTML, text and anything unknown are null). */
export function sniffImageType(b: Uint8Array): ImageType | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 4) === 'PNG' && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a) return 'image/png';
  if (b.length >= 6 && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) return 'image/gif';
  if (b.length >= 12 && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return 'image/webp';
  // (AVIF is not recognised: it is refused like any unknown type, whatever the header says.)
  return null;
}

/**
 * The size of a GIF's first image descriptor: after the 13-byte header and the global colour table, extensions are skipped
 * (each is a label and a chain of length-prefixed sub-blocks) until the first 0x2C. Null when there is none (a trailer, junk or
 * the end of the data). Bounds-checked: every read of a missing byte is -1, and each step moves forward.
 */
function gifFirstFrame(b: Uint8Array): { left: number; top: number; width: number; height: number } | null {
  const at = (i: number): number => (i >= 0 && i < b.length ? (b[i] as number) : -1);
  let pos = 13;
  if (at(10) >= 0 && (at(10) & 0x80) !== 0) pos += 3 * 2 ** ((at(10) & 7) + 1);
  while (pos < b.length) {
    const kind = at(pos);
    if (kind === 0x2c) {
      if (pos + 9 >= b.length) return null;
      // Descriptor: 0x2C, left (u16), top (u16), width (u16), height (u16), flags. All little-endian.
      const left = at(pos + 1) | (at(pos + 2) << 8);
      const top = at(pos + 3) | (at(pos + 4) << 8);
      const width = at(pos + 5) | (at(pos + 6) << 8);
      const height = at(pos + 7) | (at(pos + 8) << 8);
      // Raw values, a zero side included: the caller decides (re-review S1, a zero side must not hide the other one).
      return left >= 0 && top >= 0 && width >= 0 && height >= 0 ? { left, top, width, height } : null;
    }
    if (kind !== 0x21) return null; // the trailer (0x3B) or anything else: no frame
    pos += 2; // the extension introducer and its label
    for (let len = at(pos); len > 0; len = at(pos)) pos += len + 1;
    if (at(pos) < 0) return null;
    pos += 1; // the block terminator
  }
  return null;
}

/** More pixels than this is refused: a few KB of PNG can decode to gigabytes in the browser (Fable review L1). */
export const IMAGE_MAX_PIXELS = 40_000_000;

/**
 * The pixel size an image header declares, or null when it can't be read (a truncated file, junk; AVIF never gets
 * this far, it is refused by type). Every read is bounds-checked: a short or lying buffer gives null, never an
 * exception or a read past the end. Nothing is decoded.
 */
export function imageDimensions(b: Uint8Array): { width: number; height: number } | null {
  const at = (i: number): number => (i >= 0 && i < b.length ? (b[i] as number) : -1);
  const be16 = (i: number) => (at(i) << 8) | at(i + 1);
  const le16 = (i: number) => at(i) | (at(i + 1) << 8);
  const le24 = (i: number) => at(i) | (at(i + 1) << 8) | (at(i + 2) << 16);
  const size = (width: number, height: number) => (width > 0 && height > 0 ? { width, height } : null);
  const need = (n: number) => b.length >= n;
  try {
    if (need(24) && at(0) === 0x89 && ascii(b, 1, 4) === 'PNG' && ascii(b, 12, 16) === 'IHDR') {
      return size(((at(16) << 24) | (at(17) << 16) | (at(18) << 8) | at(19)) >>> 0, ((at(20) << 24) | (at(21) << 16) | (at(22) << 8) | at(23)) >>> 0);
    }
    if (need(10) && (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a')) {
      // The header holds only the logical screen; the first frame has a size and an offset of its own (final review N2, re-review R1).
      // A decoder may allocate the whole extent either one reaches, so each axis is the larger of the screen and left/top + frame:
      // comparing the two areas let a 60000×1 screen with a 1×60000 frame, or a far-off 1×1 frame, through.
      // Each side is taken from the raw values (re-review S1): a screen or frame with one zero side used to be dropped whole,
      // so a 0×60000 screen with a 60000×1 frame read as 60000×1. A zero side left over after both is unreadable: null.
      const frame = gifFirstFrame(b);
      return size(
        Math.max(le16(6), frame ? frame.left + frame.width : 0),
        Math.max(le16(8), frame ? frame.top + frame.height : 0),
      );
    }
    if (need(25) && ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') {
      const kind = ascii(b, 12, 16);
      if (kind === 'VP8X' && need(30)) return size(le24(24) + 1, le24(27) + 1);
      if (kind === 'VP8L' && at(20) === 0x2f) {
        const bits = (at(21) | (at(22) << 8) | (at(23) << 16) | (at(24) << 24)) >>> 0;
        return size((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
      }
      if (kind === 'VP8 ' && need(30) && at(23) === 0x9d && at(24) === 0x01 && at(25) === 0x2a) return size(le16(26) & 0x3fff, le16(28) & 0x3fff);
      return null;
    }
    if (need(4) && at(0) === 0xff && at(1) === 0xd8) {
      // Walk the segments up to the first start-of-frame marker (SOF0/1/2 and the other SOFn): APP0/APP1 (EXIF) come first.
      let pos = 2;
      while (pos + 3 < b.length) {
        if (at(pos) !== 0xff) return null;
        while (at(pos + 1) === 0xff) pos++; // fill bytes
        const marker = at(pos + 1);
        if (marker < 0) return null;
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
          pos += 2; // standalone markers carry no length
          continue;
        }
        if (marker === 0xd9 || marker === 0xda) return null; // the image data starts with no frame header seen
        const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
        if (isSof) return need(pos + 9) ? size(be16(pos + 7), be16(pos + 5)) : null;
        const length = be16(pos + 2);
        if (length < 2) return null;
        pos += 2 + length;
      }
      return null;
    }
  } catch {
    return null;
  }
  return null;
}

export interface FetchedImage {
  bytes: Uint8Array;
  contentType: ImageType;
}

export async function fetchImageBytes(raw: string, env: Env, fetchFn: typeof fetch, timeoutMs: number = FETCH_TIMEOUT_MS): Promise<FetchedImage> {
  const start = checkPublicUrl(raw);
  let res: Response;
  try {
    ({ res } = await followRedirects(
      start,
      checkPublicUrl,
      egressFetch(env, fetchFn),
      { headers: { Accept: 'image/jpeg,image/png,image/webp,image/gif', 'User-Agent': USER_AGENT } },
      IMAGE_MAX_REDIRECTS,
      timeoutMs,
    ));
  } catch (e) {
    // Our own refusal of an address (a redirect included) keeps its code; anything else about the
    // upstream (down, slow, too many hops) is one fixed answer.
    if (e instanceof HttpError && e.code === 'blocked_url') throw e;
    throw imageUnavailable();
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw imageUnavailable();
  }
  const declared = (res.headers.get('Content-Type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (!(IMAGE_TYPES as readonly string[]).includes(declared)) {
    await res.body?.cancel();
    throw imageType();
  }
  let bytes: Uint8Array;
  // The signal that went with the request covers the headers; whether the runtime also aborts a body that stalls
  // afterwards is not something to rely on, so the read itself is raced against the same limit (Fable review L4).
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = new AbortController();
  try {
    bytes = await Promise.race([
      readLimited(res, IMAGE_MAX_BYTES, stop.signal),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          stop.abort(); // cancels the reader (frees the stalled read and tells the upstream to stop)
          reject(new HttpError(504, 'upstream_timeout', 'The image took too long to arrive'));
        }, timeoutMs);
      }),
    ]);
  } catch (e) {
    throw e instanceof HttpError && e.code === 'payload_too_large' ? imageTooLarge() : imageUnavailable();
  } finally {
    clearTimeout(timer);
  }
  // The header is the site's claim; the bytes decide. A mismatch is refused (an HTML page or an SVG
  // dressed up as a PNG never reaches the browser).
  if (sniffImageType(bytes) !== declared) throw imageType();
  // A small file can decode to a huge bitmap: the size in the header decides, before anything is sent on. A size that cannot be
  // read (a header cut short or lying about its layout) is not waved through: it is not an image we can vouch for (final review N2).
  const dims = imageDimensions(bytes);
  if (!dims) throw imageType();
  if (dims.width * dims.height > IMAGE_MAX_PIXELS) throw imageTooLarge();
  return { bytes, contentType: declared as ImageType };
}
