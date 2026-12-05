import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearAiKeyConfig, saveAiKeyConfig } from '../ai/keyStore';
import { ImportError } from '../import/api';
import type { AdviseRequest } from '../model/adviseSchema';
import { advise, adviseErrorMessage } from './api';

// Bug 1113b-1: a fridge photo to the advisor always ended in "שירות ה-AI לא ענה" after ~30 s, also
// with a paid personal key. With a personal key the browser's own Gemini error was swallowed and
// the same request was re-run through the Worker, so the person never learned what went wrong.

const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const KEY = 'AIzaSyD3m0-FakeKeyForTests_x9Lq2Rt8Wv1N';
const PHOTO = { mimeType: 'image/webp' as const, data: 'UklGRlYAAABXRUJQVlA4IEoAAADQAQCdASoBAAEAAkA4JaQAA3AA/vuUAAA=' };
const REQ: AdviseRequest = {
  familyId: FAM,
  mode: 'ingredients',
  ingredients: 'ביצים, עגבניות, חצי כרוב',
  question: '',
  image: PHOTO,
  recipes: [{ id: 'rShakshuka7Kq2LmZ0aT', title: 'שקשוקה של אבא', ingredients: ['ביצים', 'עגבניות'], tags: [], kashrut: 'parve', minutes: 25, steps: 'מטגנים בצל ומוסיפים עגבניות.' }],
};
const ANSWER = { status: 'ok', answer: 'אפשר להכין שקשוקה.', matches: [{ id: 'rShakshuka7Kq2LmZ0aT', reason: 'יש ביצים ועגבניות' }], ideas: [{ title: 'סלט כרוב', why: 'יש חצי כרוב' }], changes: [] };

type Seen = { url: string; init?: RequestInit }[];
const deps = (f: typeof fetch) => ({ workerUrl: 'http://127.0.0.1:8797', getToken: async () => 'tok-abc-1234567890', fetch: f });
const geminiAnswer = (payload: unknown) => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(payload) }] } }] });

function fake(handler: (url: string, init?: RequestInit) => Response | Promise<Response>, seen: Seen) {
  return (async (url: string, init?: RequestInit) => {
    seen.push({ url, init });
    return handler(url, init);
  }) as unknown as typeof fetch;
}
const toWorker = (seen: Seen) => seen.filter((s) => s.url.startsWith('http://127.0.0.1:8797'));

afterEach(() => {
  clearAiKeyConfig();
  vi.restoreAllMocks();
});

describe('bug 1113b-1: the personal-key path tells the person what went wrong', () => {
  it('a key Google rejects → ai_key_rejected, and the Worker is not asked to repeat it', async () => {
    saveAiKeyConfig({ geminiKey: KEY, keyTier: 'paid' });
    const seen: Seen = [];
    const f = fake((url) => (url.includes('generativelanguage') ? Response.json({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.', details: [{ reason: 'API_KEY_INVALID' }] } }, { status: 400 }) : Response.json(ANSWER)), seen);
    const e = await advise(deps(f), REQ).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ImportError);
    expect((e as ImportError).code).toBe('ai_key_rejected');
    expect(toWorker(seen)).toHaveLength(0);
    expect(adviseErrorMessage(e)).toContain('המפתח');
  });
  it('a photo that takes too long → upstream_timeout with its own message, not retried through the Worker', async () => {
    saveAiKeyConfig({ geminiKey: KEY, keyTier: 'paid' });
    const seen: Seen = [];
    const f = fake((url) => {
      if (url.includes('generativelanguage')) throw new DOMException('The operation timed out.', 'TimeoutError');
      return Response.json(ANSWER);
    }, seen);
    const e = await advise(deps(f), REQ).catch((x: unknown) => x);
    expect((e as ImportError).code).toBe('upstream_timeout');
    expect(toWorker(seen)).toHaveLength(0);
    expect(adviseErrorMessage(e)).toContain('לא הספיק');
  });
  it('the personal quota → ai_quota with the retry delay', async () => {
    saveAiKeyConfig({ geminiKey: KEY, keyTier: 'paid' });
    const seen: Seen = [];
    const f = fake(() => Response.json({ error: { code: 429, details: [{ retryDelay: '37s' }] } }, { status: 429 }), seen);
    const e = (await advise(deps(f), REQ).catch((x: unknown) => x)) as ImportError;
    expect(e.code).toBe('ai_quota');
    expect(e.retryAfterSec).toBe(37);
    expect(toWorker(seen)).toHaveLength(0);
  });
  it('the vision request asks for low thinking on Gemini 3 and the image goes as inline data', async () => {
    saveAiKeyConfig({ geminiKey: KEY, keyTier: 'paid', chosenModels: { chat: 'gemini-3.5-flash', extract: 'gemini-3.5-flash' } });
    const seen: Seen = [];
    const r = await advise(deps(fake(() => geminiAnswer(ANSWER), seen)), REQ);
    expect(r.ideas).toEqual([{ title: 'סלט כרוב', why: 'יש חצי כרוב' }]);
    const body = JSON.parse(String(seen[0]?.init?.body)) as { generationConfig: { thinkingConfig?: unknown }; contents: { parts: Record<string, unknown>[] }[] };
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'low' });
    expect(body.contents[0]?.parts.some((p) => 'inline_data' in p)).toBe(true);
  });
  it('a network failure in the browser still falls back to the Worker (same key, its own diagnostics)', async () => {
    saveAiKeyConfig({ geminiKey: KEY, keyTier: 'paid' });
    const seen: Seen = [];
    const f = fake((url) => {
      if (url.includes('generativelanguage')) throw new TypeError('Failed to fetch');
      return Response.json(ANSWER);
    }, seen);
    const r = await advise(deps(f), REQ);
    expect(r.matches).toHaveLength(1);
    expect(toWorker(seen)).toHaveLength(1);
  });
});

describe('bug 1113b-1: Worker errors carry the request id and the stage', () => {
  it('the request id reaches the error and the Hebrew message, so the person can quote it', async () => {
    const seen: Seen = [];
    const f = fake(() => Response.json({ error: { code: 'upstream_timeout', message: 'The AI service took too long to look at the photo', requestId: 'k3x9q2ma', stage: 'gemini' } }, { status: 504, headers: { 'X-Request-Id': 'k3x9q2ma' } }), seen);
    const e = (await advise(deps(f), REQ).catch((x: unknown) => x)) as ImportError;
    expect(e.code).toBe('upstream_timeout');
    expect(e.requestId).toBe('k3x9q2ma');
    expect(e.stage).toBe('gemini');
    const msg = adviseErrorMessage(e);
    expect(msg).toContain('לא הספיק');
    expect(msg).toContain('k3x9q2ma');
  });
  it('the browser stops waiting on its own and says so (a Worker that never answers)', async () => {
    const seen: Seen = [];
    const f = fake((_url, init) => new Promise<Response>((_res, rej) => init?.signal?.addEventListener('abort', () => rej(new DOMException('The operation timed out.', 'TimeoutError')))), seen);
    const e = (await advise({ ...deps(f), timeoutMs: 20 }, REQ).catch((x: unknown) => x)) as ImportError;
    expect(e.code).toBe('upstream_timeout');
    expect(e.stage).toBe('client');
  });
});

describe('bug 1113b-1: every failure has its own Hebrew message', () => {
  const msg = (code: string) => adviseErrorMessage(new ImportError(code, 0, 'x'));
  it.each([
    ['upstream_timeout', 'לא הספיק'],
    ['ai_key_rejected', 'המפתח'],
    ['ai_model_unavailable', 'המודל'],
    ['ai_image_rejected', 'התמונה'],
    ['payload_too_large', 'התמונה גדולה מדי'],
    ['ai_quota', 'המכסה'],
  ])('%s → "%s"', (code, text) => {
    expect(msg(code)).toContain(text);
  });
  it('the old catch-all "לא ענה" is gone for a timeout', () => {
    expect(msg('upstream_timeout')).not.toContain('לא ענה');
  });
});
