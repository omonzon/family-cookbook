import { afterEach, describe, expect, it } from 'vitest';
import { clearAiKeyConfig, saveAiKeyConfig } from '../ai/keyStore';
import type { ImportOptions } from '../model/importSchema';
import { ImportError, extract, extractVideo, fetchImportImage, importErrorMessage, retryWaitSec } from './api';
import { checkVideoFile } from './files';

const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const OPTIONS: ImportOptions = { course: [{ id: 'c7Hq2LmZ0aTqXy12bN', label: 'עוגות' }], mainIngredient: [], cuisine: [], diet: [], occasion: [], unit: [] };
const source = { kind: 'manual', platform: null, url: null, urlHash: null, author: null, authorUrl: null, extractedFrom: ['text'], originalText: 'עוגה' };
const recipe = {
  title: 'עוגה',
  titleOriginal: '',
  story: '',
  servings: null,
  prepMin: null,
  cookMin: null,
  kashrut: null,
  groups: [{ title: '', items: [{ qty: 1, unitId: null, unitText: '', name: 'קמח', note: '', original: '' }] }],
  steps: [],
  courseIds: ['c7Hq2LmZ0aTqXy12bN', 'injected'],
  mainIngredientIds: [],
  cuisineIds: [],
  dietIds: [],
  occasionIds: [],
  hashtags: [],
  uncertain: [],
  sourceLanguage: 'he',
};

function fakeFetch(res: Response, seen: { url?: string; init?: RequestInit } = {}) {
  return (async (url: string, init?: RequestInit) => {
    seen.url = url;
    seen.init = init;
    return res;
  }) as unknown as typeof fetch;
}
const deps = (f: typeof fetch) => ({ workerUrl: 'http://127.0.0.1:8797', getToken: async () => 'tok-abc-1234567890', fetch: f });

describe('extract (client re-validation)', () => {
  it('drops ids the family does not have, and strips phones before sending', async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const r = await extract(deps(fakeFetch(Response.json({ status: 'ok', via: 'ai', recipes: [recipe], source }), seen)), {
      familyId: FAM,
      options: OPTIONS,
      mode: 'text',
      text: 'עוגה. טלפון 054-1234567',
    });
    expect(r.status === 'ok' && r.recipes[0]?.courseIds).toEqual(['c7Hq2LmZ0aTqXy12bN']);
    expect(String(seen.init?.body)).not.toContain('054-1234567');
    expect(new Headers(seen.init?.headers).get('Authorization')).toBe('Bearer tok-abc-1234567890');
  });
  it('F3: a window request is answered with up to 12 recipes (and the window goes to the Worker); plain photos too (one picture may hold several recipes); text with 5', async () => {
    const many = Array.from({ length: 14 }, (_, i) => ({ ...recipe, title: `מתכון ${i + 1}`, pages: { from: 1, to: 2 }, continuesOnNext: i === 3 }));
    const body = { status: 'ok', via: 'ai', recipes: many, source: { ...source, kind: 'scan', extractedFrom: ['pdf'] } };
    const images = [{ mimeType: 'image/webp' as const, data: 'AAAA' }];
    const seen: { url?: string; init?: RequestInit } = {};
    const windowed = await extract(deps(fakeFetch(Response.json(body), seen)), { familyId: FAM, options: OPTIONS, mode: 'images', from: 'pdf', images, window: { start: 6, total: 150 } });
    expect(windowed.status === 'ok' && windowed.recipes).toHaveLength(12);
    expect(windowed.status === 'ok' && windowed.recipes[3]).toMatchObject({ pages: { from: 1, to: 2 }, continuesOnNext: true });
    expect(JSON.parse(String(seen.init?.body)).window).toEqual({ start: 6, total: 150 });
    const plain = await extract(deps(fakeFetch(Response.json(body))), { familyId: FAM, options: OPTIONS, mode: 'images', from: 'pdf', images });
    expect(plain.status === 'ok' && plain.recipes).toHaveLength(12);
    const photos = await extract(deps(fakeFetch(Response.json({ ...body, source: { ...source, kind: 'scan', extractedFrom: ['image'] } }))), { familyId: FAM, options: OPTIONS, mode: 'images', from: 'image', images });
    expect(photos.status === 'ok' && photos.recipes.map((r) => r.title).slice(0, 3)).toEqual(['מתכון 1', 'מתכון 2', 'מתכון 3']);
    expect(photos.status === 'ok' && photos.recipes).toHaveLength(12);
    const text = await extract(deps(fakeFetch(Response.json({ ...body, recipes: many.map((r) => ({ ...recipe, title: r.title })), source: { ...source, kind: 'manual', extractedFrom: ['text'] } }))), { familyId: FAM, options: OPTIONS, mode: 'text', text: 'מתכונים' });
    expect(text.status === 'ok' && text.recipes).toHaveLength(5);
  });
  it('M3 (Fable review): a signal in deps reaches the request: leaving the screen cancels a call on its way', async () => {
    const ctl = new AbortController();
    let seen: AbortSignal | null | undefined;
    const f = (async (_url: string, init?: RequestInit) => {
      seen = init?.signal;
      return new Promise<Response>((_ok, no) => init?.signal?.addEventListener('abort', () => no(Object.assign(new Error('aborted'), { name: 'AbortError' }))));
    }) as unknown as typeof fetch;
    const pending = extract({ ...deps(f), signal: ctl.signal }, { familyId: FAM, options: OPTIONS, mode: 'text', text: 'עוגת שוקולד: שתי כוסות קמח וארבע ביצים, אופים' });
    await new Promise((r) => setTimeout(r, 5));
    expect(seen?.aborted).toBe(false);
    ctl.abort();
    await expect(pending).rejects.toBeInstanceOf(ImportError);
    expect(seen?.aborted).toBe(true);
  });
  it('a malformed response is an error, never shown', async () => {
    await expect(extract(deps(fakeFetch(Response.json({ status: 'ok', recipes: 'x' }))), { familyId: FAM, options: OPTIONS, mode: 'text', text: 'x' })).rejects.toMatchObject({ code: 'ai_bad_output' });
  });
  it('maps Worker errors with retry info', async () => {
    const e = await extract(deps(fakeFetch(Response.json({ error: { code: 'ai_quota', message: 'q', retryAfterSec: 17 } }, { status: 429 }))), { familyId: FAM, options: OPTIONS, mode: 'text', text: 'x' }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ImportError);
    expect(e).toMatchObject({ code: 'ai_quota', status: 429, retryAfterSec: 17 });
    expect(importErrorMessage(e)).toBe('המכסה החינמית של ה-AI נגמרה לעכשיו. אפשר לנסות שוב בעוד 17 שניות.');
  });
  it('a busy AI service says so, not that the site failed', async () => {
    const e = await extract(deps(fakeFetch(Response.json({ error: { code: 'ai_busy', message: 'The AI service is busy', retryAfterSec: 30 } }, { status: 503 }))), { familyId: FAM, options: OPTIONS, mode: 'text', text: 'x' }).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: 'ai_busy', status: 503, retryAfterSec: 30 });
    const msg = importErrorMessage(e);
    expect(msg).toBe('שירות ה-AI של Google עמוס כרגע. זה בדרך כלל עובר תוך כמה דקות, אפשר לנסות שוב בעוד 30 שניות.');
    expect(msg).not.toContain('האתר');
  });
  it('a network failure has its own message', async () => {
    const f = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    const e = await extract(deps(f), { familyId: FAM, options: OPTIONS, mode: 'text', text: 'x' }).catch((x: unknown) => x);
    expect(importErrorMessage(e)).toBe('אין חיבור לרשת. הייבוא צריך חיבור.');
  });
});

describe('extractVideo', () => {
  it('sends the file as the body with the family and options headers', async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const file = new Blob([new Uint8Array(10)], { type: 'video/mp4' });
    await extractVideo(deps(fakeFetch(Response.json({ status: 'needs_video', source }), seen)), FAM, OPTIONS, file);
    expect(seen.url).toBe('http://127.0.0.1:8797/ai/video');
    const h = new Headers(seen.init?.headers);
    expect(h.get('X-Family-Id')).toBe(FAM);
    expect(h.get('X-Import-Options')).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(seen.init?.body).toBe(file);
  });
});

describe('retryWaitSec', () => {
  it('honours the server and doubles on repeats, capped at 10 minutes', () => {
    expect(retryWaitSec(1, 17)).toBe(17);
    expect(retryWaitSec(1, undefined)).toBe(15);
    expect(retryWaitSec(3, 17)).toBe(60);
    expect(retryWaitSec(10, 5)).toBe(600);
  });
});

describe('checkVideoFile (§13ב: ≤100 MB, ≤3 minutes, before upload)', () => {
  const file = (size: number, type = 'video/mp4', name = 'reel.mp4') => ({ size, type, name }) as File;
  it('accepts a short reel', async () => {
    expect(await checkVideoFile(file(30_000_000), async () => 58.2)).toEqual({ ok: true, seconds: 58.2 });
  });
  it('rejects too big, too long and the wrong type', async () => {
    expect(await checkVideoFile(file(100_000_001), async () => 10)).toEqual({ ok: false, reason: 'size' });
    expect(await checkVideoFile(file(5_000_000), async () => 181.2)).toEqual({ ok: false, reason: 'duration', seconds: 181.2 });
    expect(await checkVideoFile(file(5_000_000, 'image/gif', 'x.gif'), async () => 1)).toEqual({ ok: false, reason: 'type' });
  });
  it('a .mov with no type from the picker is fine; an unreadable duration is allowed (the Worker caps size)', async () => {
    expect(await checkVideoFile(file(5_000_000, '', 'screen.mov'), async () => null)).toEqual({ ok: true, seconds: null });
  });
});

describe('G4: fetchImportImage (the Worker fetches one public image for the review)', () => {
  const URL_ = 'https://images.savta-recipes.co.il/shakshuka.jpg';
  const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xd9]);
  const image = (type = 'image/jpeg', bytes: Uint8Array<ArrayBuffer> = JPEG) => new Response(bytes, { headers: { 'Content-Type': type } });
  afterEach(() => clearAiKeyConfig());

  it('POSTs {familyId, url} with the person\'s token and returns the bytes as a blob of the answer\'s type', async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const blob = await fetchImportImage(deps(fakeFetch(image(), seen)), FAM, URL_);
    expect(seen.url).toBe('http://127.0.0.1:8797/import/image');
    expect(seen.init?.method).toBe('POST');
    expect(JSON.parse(String(seen.init?.body))).toEqual({ familyId: FAM, url: URL_ });
    expect(new Headers(seen.init?.headers).get('Authorization')).toBe('Bearer tok-abc-1234567890');
    expect(blob.type).toBe('image/jpeg');
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(JPEG);
  });
  it('never sends the person\'s own Gemini key: this route has nothing to do with Gemini', async () => {
    saveAiKeyConfig({ geminiKey: 'AIzaSyD3m0-FakeKeyForTests_x9Lq2Rt8Wv1N', keyTier: 'free' });
    const seen: { url?: string; init?: RequestInit } = {};
    await fetchImportImage(deps(fakeFetch(image(), seen)), FAM, URL_);
    const h = new Headers(seen.init?.headers);
    expect(h.get('X-Custom-Gemini-Key')).toBeNull();
    expect(h.get('X-Custom-Gemini-Model')).toBeNull();
    expect(JSON.stringify(seen.init)).not.toContain('AIza');
  });
  it.each([
    [415, 'image_type'],
    [413, 'image_too_large'],
    [502, 'image_unavailable'],
    [400, 'blocked_url'],
    [403, 'forbidden'],
    [401, 'unauthenticated'],
  ])('a %s answer is an ImportError with the Worker\'s code %s', async (status, code) => {
    const e = await fetchImportImage(deps(fakeFetch(Response.json({ error: { code, message: 'x' } }, { status }))), FAM, URL_).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ImportError);
    expect(e).toMatchObject({ code, status });
  });
  it('a rate limit carries its retry time', async () => {
    const e = await fetchImportImage(deps(fakeFetch(Response.json({ error: { code: 'rate_limited', message: 'x', retryAfterSec: 30 } }, { status: 429 }))), FAM, URL_).catch((x: unknown) => x);
    expect(e).toMatchObject({ code: 'rate_limited', status: 429, retryAfterSec: 30 });
  });
  it('a network failure is a "network" error', async () => {
    const f = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    expect(await fetchImportImage(deps(f), FAM, URL_).catch((x: unknown) => x)).toMatchObject({ code: 'network' });
  });
  it('an answer that is not an image (a wrong type, an empty body, an oversized one) is refused even with a 200', async () => {
    expect(await fetchImportImage(deps(fakeFetch(image('text/html'))), FAM, URL_).catch((x: unknown) => x)).toMatchObject({ code: 'image_type' });
    expect(await fetchImportImage(deps(fakeFetch(image('image/svg+xml'))), FAM, URL_).catch((x: unknown) => x)).toMatchObject({ code: 'image_type' });
    expect(await fetchImportImage(deps(fakeFetch(image('image/jpeg', new Uint8Array(0)))), FAM, URL_).catch((x: unknown) => x)).toMatchObject({ code: 'image_unavailable' });
    expect(await fetchImportImage(deps(fakeFetch(image('image/jpeg', new Uint8Array(8 * 1024 * 1024 + 1)))), FAM, URL_).catch((x: unknown) => x)).toMatchObject({ code: 'image_too_large' });
  });
  it('stops when told to, and carries a timeout of its own', async () => {
    const seen: { url?: string; init?: RequestInit } = {};
    const ctl = new AbortController();
    await fetchImportImage(deps(fakeFetch(image(), seen)), FAM, URL_, ctl.signal);
    expect(seen.init?.signal).toBeInstanceOf(AbortSignal);
    const never = ((_u: string, init?: RequestInit) =>
      new Promise((_res, rej) => {
        const abort = () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        if (init?.signal?.aborted) abort(); // like the real fetch: an already aborted signal fails at once
        else init?.signal?.addEventListener('abort', abort);
      })) as unknown as typeof fetch;
    const c2 = new AbortController();
    const pending = fetchImportImage(deps(never), FAM, URL_, c2.signal).catch((x: unknown) => x);
    c2.abort();
    expect(await pending).toMatchObject({ code: 'upstream_timeout' });
  });
});
