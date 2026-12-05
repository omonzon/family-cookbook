import { describe, expect, it, vi } from 'vitest';
import { ImportError } from '../ai/aiError';
import type { AiRecipe, ExtractResponse } from '../model/importSchema';
import { planWindows, type PageWindow } from './book';
import { classifyBookError, runBook, type BookProgress, type RunBookArgs } from './bookRunner';

// IMPORT_PLAN F3: the windows of a book are read one at a time, in order. A transient failure is retried
// twice (5 s, 15 s), a window that still fails is recorded and the run goes on, a hard error ends it
// with what was found, and an abort stops after the call in hand. Time, the PDF, the AI and the page
// preparation are all injected, so nothing here waits or renders.

const recipe = (title: string): AiRecipe =>
  ({
    title,
    titleOriginal: title,
    story: '',
    servings: null,
    prepMin: null,
    cookMin: null,
    kashrut: null,
    groups: [{ title: '', items: [{ qty: 2, unitId: null, unitText: 'כוסות', name: 'קמח', note: '', original: '' }] }],
    steps: [{ text: 'מערבבים ואופים.', original: '' }],
    courseIds: [],
    mainIngredientIds: [],
    cuisineIds: [],
    dietIds: [],
    occasionIds: [],
    hashtags: [],
    uncertain: [],
    sourceLanguage: 'he',
    cover: null,
  }) as AiRecipe;

const SOURCE = { kind: 'scan' as const, platform: null, url: null, urlHash: null, author: null, authorUrl: null, imageUrl: null, extractedFrom: ['pdf' as const], originalText: '' };
const ok = (...titles: string[]): ExtractResponse => ({ status: 'ok', via: 'ai', recipes: titles.map(recipe), source: SOURCE });
const err = (code: string, status = 502, retryAfterSec?: number, message = code) => new ImportError(code, status, message, retryAfterSec);

function setup(over: Partial<RunBookArgs> & { total?: number } = {}) {
  const total = over.total ?? 24;
  const windows = over.windows ?? planWindows(total);
  const rendered: number[] = [];
  let active = 0;
  let maxActive = 0;
  const destroy = vi.fn();
  const sleeps: number[] = [];
  const calls: { window: { start: number; total: number }; images: number }[] = [];
  const progress: BookProgress[] = [];
  const args: RunBookArgs = {
    open: async () => ({
      renderPage: async (n, side) => {
        active++;
        maxActive = Math.max(maxActive, active);
        rendered.push(n);
        await Promise.resolve();
        active--;
        expect(side).toBe(1600);
        return new Blob([String(n)], { type: 'image/webp' });
      },
      destroy,
    }),
    windows,
    totalPages: total,
    call: async (images, window) => {
      calls.push({ window, images: images.length });
      return ok(`מתכון מעמוד ${window.start}`);
    },
    prepare: async (blob) => ({ mimeType: 'image/webp', data: `d${await blob.text()}` }),
    onProgress: (p) => progress.push(p),
    sleep: async (ms) => void sleeps.push(ms),
    ...over,
  };
  return { args, rendered, destroy, sleeps, calls, progress, maxActive: () => maxActive };
}

describe('runBook: the happy path', () => {
  it('calls every window in order with the right window and page count; renders two pages at a time at most', async () => {
    const s = setup();
    const r = await runBook(s.args);
    expect(r.stopped).toBe('finished');
    expect(s.calls).toEqual([
      { window: { start: 1, total: 24 }, images: 6 },
      { window: { start: 6, total: 24 }, images: 6 },
      { window: { start: 11, total: 24 }, images: 6 },
      { window: { start: 16, total: 24 }, images: 6 },
      { window: { start: 21, total: 24 }, images: 4 },
    ]);
    expect(s.maxActive()).toBeLessThanOrEqual(2);
    expect(s.rendered.slice(0, 6).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(r.outcomes.map((o) => [o.status, o.start, o.end])).toEqual([
      ['ok', 1, 6],
      ['ok', 6, 11],
      ['ok', 11, 16],
      ['ok', 16, 21],
      ['ok', 21, 24],
    ]);
    expect(s.destroy).toHaveBeenCalledTimes(1);
  });

  it('sends the pages of a window in page order whatever order they finish rendering in', async () => {
    const seen: string[][] = [];
    const s = setup({
      windows: [{ start: 1, end: 4 }],
      call: async (images) => (seen.push(images.map((i) => i.data)), ok('א')),
      open: async () => ({
        renderPage: async (n) => {
          await new Promise((r) => setTimeout(r, n === 1 ? 15 : 1)); // page 1 is the slowest
          return new Blob([String(n)], { type: 'image/webp' });
        },
        destroy: () => {},
      }),
    });
    await runBook(s.args);
    expect(seen).toEqual([['d1', 'd2', 'd3', 'd4']]);
  });

  it('a window with no recipe (an index page) is a result, not a failure', async () => {
    const s = setup({ total: 11, call: async () => ({ status: 'no_recipe', source: SOURCE, reason: 'עמוד תוכן' }) as ExtractResponse });
    const r = await runBook(s.args);
    expect(r.outcomes.map((o) => o.status)).toEqual(['ok', 'ok']);
    expect(r.outcomes[0]?.status === 'ok' && r.outcomes[0].recipes).toEqual([]);
  });

  it('reports progress per window: rendering, reading, then done with the recipes found so far', async () => {
    const s = setup({ total: 11 });
    await runBook(s.args);
    const phases = s.progress.map((p) => p.phase);
    expect(phases.filter((p) => p === 'reading')).toHaveLength(2);
    expect(phases.filter((p) => p === 'rendering')).toHaveLength(2);
    const last = s.progress.at(-1);
    expect(last).toMatchObject({ phase: 'finished', done: 2, total: 2, found: 2, failed: [] });
    const reading = s.progress.filter((p) => p.phase === 'reading');
    expect(reading.map((p) => [p.window, p.done, p.found])).toEqual([
      [{ start: 1, end: 6 }, 0, 0],
      [{ start: 6, end: 11 }, 1, 1],
    ]);
  });

  it('hands each finished window to onWindow once (for saving to the device)', async () => {
    const onWindow = vi.fn();
    const s = setup({ total: 11, onWindow });
    await runBook(s.args);
    expect(onWindow).toHaveBeenCalledTimes(2);
    expect(onWindow.mock.calls[0]?.[0]).toMatchObject({ status: 'ok', start: 1, end: 6 });
  });

  it('only the windows it is given are read (a retry of one failed window)', async () => {
    const s = setup({ windows: [{ start: 11, end: 16 }], total: 24 });
    const r = await runBook(s.args);
    expect(s.calls).toEqual([{ window: { start: 11, total: 24 }, images: 6 }]);
    expect(r.outcomes).toHaveLength(1);
  });
});

describe('runBook: a transient failure is retried twice (5 s, then 15 s)', () => {
  it('fails twice with a 503 and then answers: recovered, the waits were 5 s and 15 s', async () => {
    let n = 0;
    const s = setup({
      total: 6,
      call: async (_i, w) => {
        if (++n <= 2) throw err('upstream', 503);
        return ok(`מתכון ${w.start}`);
      },
    });
    const r = await runBook(s.args);
    expect(n).toBe(3);
    expect(s.sleeps).toEqual([5000, 15000]);
    expect(r.outcomes[0]?.status).toBe('ok');
  });

  it('fails three times: recorded as failed with its code, and the run goes on with the next window', async () => {
    const starts: number[] = [];
    const s = setup({
      call: async (_i, w) => {
        starts.push(w.start);
        if (w.start === 11) throw err('network', 0);
        return ok(`מתכון ${w.start}`);
      },
    });
    const r = await runBook(s.args);
    expect(starts).toEqual([1, 6, 11, 11, 11, 16, 21]);
    expect(r.stopped).toBe('finished');
    expect(r.outcomes.map((o) => o.status)).toEqual(['ok', 'ok', 'failed', 'ok', 'ok']);
    expect(r.outcomes[2]).toMatchObject({ status: 'failed', start: 11, end: 16, code: 'network' });
    expect(s.progress.at(-1)?.failed).toEqual([{ start: 11, end: 16 }]);
  });

  it('a rate-limit answer waits as long as the server says (longer than 5 s)', async () => {
    let n = 0;
    const s = setup({
      total: 6,
      call: async () => {
        if (++n === 1) throw err('rate_limited', 429, 40);
        return ok('א');
      },
    });
    await runBook(s.args);
    expect(s.sleeps).toEqual([40_000]);
  });

  it('a server wait shorter than our own does not shorten it', async () => {
    let n = 0;
    const s = setup({
      total: 6,
      call: async () => {
        if (++n === 1) throw err('rate_limited', 429, 2);
        return ok('א');
      },
    });
    await runBook(s.args);
    expect(s.sleeps).toEqual([5000]);
  });

  it('the wait is shown: the phase is "waiting" with the time', async () => {
    let n = 0;
    const s = setup({
      total: 6,
      call: async () => {
        if (++n === 1) throw err('upstream_timeout', 504);
        return ok('א');
      },
    });
    await runBook(s.args);
    expect(s.progress.find((p) => p.phase === 'waiting')).toMatchObject({ waitMs: 5000, attempt: 1 });
  });

  it('Gemini\'s own per-minute limit (a short retry-after) is waited out; a quota with no time to wait ends the run', async () => {
    let n = 0;
    const waits = setup({
      total: 6,
      call: async () => {
        if (++n === 1) throw err('ai_quota', 429, 30);
        return ok('א');
      },
    });
    expect((await runBook(waits.args)).outcomes[0]?.status).toBe('ok');
    expect(waits.sleeps).toEqual([30_000]);
    const gone = setup({ call: async () => { throw err('ai_quota', 429); } });
    const r = await runBook(gone.args);
    expect(r.stopped).toBe('hard');
    expect(r.hardError).toMatchObject({ code: 'ai_quota' });
  });
});

describe('runBook: a hard error ends the run and keeps what was found', () => {
  it.each(['unauthenticated', 'email_unverified', 'forbidden', 'ai_key_rejected', 'ai_model_unavailable', 'ai_unavailable'])('%s on the second window', async (code) => {
    const starts: number[] = [];
    const s = setup({
      call: async (_i, w) => {
        starts.push(w.start);
        if (w.start === 6) throw err(code, 401);
        return ok(`מתכון ${w.start}`);
      },
    });
    const r = await runBook(s.args);
    expect(r.stopped).toBe('hard');
    expect(r.hardError).toMatchObject({ code });
    expect(starts).toEqual([1, 6]);
    expect(r.outcomes[0]).toMatchObject({ status: 'ok', start: 1 });
    expect(r.outcomes[1]).toMatchObject({ status: 'failed', start: 6, code });
    expect(s.destroy).toHaveBeenCalledTimes(1);
  });

  it('the family database\'s daily quota (an upstream 429 from Firestore) is hard too, not retried', async () => {
    const s = setup({ call: async () => { throw err('upstream', 502, undefined, 'Firestore returned 429'); } });
    const r = await runBook(s.args);
    expect(r.stopped).toBe('hard');
    expect(s.sleeps).toEqual([]);
  });

  it('a failure only this window has (the AI answered nonsense) is recorded without retrying, and the run goes on', async () => {
    const starts: number[] = [];
    const s = setup({
      total: 11,
      call: async (_i, w) => {
        starts.push(w.start);
        if (w.start === 1) throw err('ai_bad_output', 502);
        return ok('ב');
      },
    });
    const r = await runBook(s.args);
    expect(starts).toEqual([1, 6]);
    expect(s.sleeps).toEqual([]);
    expect(r.outcomes.map((o) => o.status)).toEqual(['failed', 'ok']);
  });

  it('three windows in a row that fail end the run (the service is not coming back): what was read is kept, the rest is left for a retry', async () => {
    const starts: number[] = [];
    const s = setup({
      total: 36,
      call: async (_i, w) => {
        starts.push(w.start);
        if (w.start >= 6 && w.start <= 16) throw err('ai_bad_output', 502);
        return ok(`מתכון ${w.start}`);
      },
    });
    const r = await runBook(s.args);
    expect(starts).toEqual([1, 6, 11, 16]);
    expect(r.stopped).toBe('hard');
    expect(r.hardError).toMatchObject({ code: 'ai_bad_output' });
    expect(r.outcomes.map((o) => o.status)).toEqual(['ok', 'failed', 'failed', 'failed']);
  });

  it('a window that works in between resets the count: two failures, one success, two failures go on', async () => {
    const starts: number[] = [];
    const s = setup({
      total: 36,
      call: async (_i, w) => {
        starts.push(w.start);
        if ([1, 6, 16, 21].includes(w.start)) throw err('ai_bad_output', 502);
        return ok(`מתכון ${w.start}`);
      },
    });
    const r = await runBook(s.args);
    expect(r.stopped).toBe('finished');
    expect(starts).toEqual([1, 6, 11, 16, 21, 26, 31]);
  });

  it('a page that cannot be rendered fails its window only', async () => {
    const s = setup({
      total: 11,
      open: async () => ({
        renderPage: async (n) => {
          if (n === 3) throw new Error('canvas gone');
          return new Blob(['x'], { type: 'image/webp' });
        },
        destroy: () => {},
      }),
    });
    const r = await runBook(s.args);
    expect(r.outcomes.map((o) => o.status)).toEqual(['failed', 'ok']);
    expect(r.outcomes[0]).toMatchObject({ code: 'render' });
  });
});

describe('runBook: stopping', () => {
  it('abort during a call: that call is finished and kept, no further call is made, the PDF is closed', async () => {
    const ctl = new AbortController();
    const s = setup({
      signal: ctl.signal,
      call: async (_i, w) => {
        if (w.start === 6) ctl.abort();
        return ok(`מתכון ${w.start}`);
      },
    });
    const r = await runBook(s.args);
    expect(r.stopped).toBe('aborted');
    expect(s.destroy).toHaveBeenCalledTimes(1);
    expect(r.outcomes.map((o) => [o.status, o.start])).toEqual([
      ['ok', 1],
      ['ok', 6],
    ]);
  });

  it('abort while waiting to retry: the wait ends, the window is recorded as failed, nothing more is called', async () => {
    const ctl = new AbortController();
    let n = 0;
    const s = setup({
      signal: ctl.signal,
      call: async () => {
        n++;
        throw err('upstream', 503);
      },
      sleep: async (_ms, signal) => {
        ctl.abort();
        expect(signal?.aborted).toBe(true);
      },
    });
    const r = await runBook(s.args);
    expect(n).toBe(1);
    expect(r.stopped).toBe('aborted');
    expect(r.outcomes).toEqual([expect.objectContaining({ status: 'failed', start: 1 })]);
    expect(s.destroy).toHaveBeenCalledTimes(1);
  });

  it('already aborted: nothing is opened or called', async () => {
    const ctl = new AbortController();
    ctl.abort();
    const open = vi.fn();
    const s = setup({ signal: ctl.signal, open });
    const r = await runBook(s.args);
    expect(open).not.toHaveBeenCalled();
    expect(r).toMatchObject({ stopped: 'aborted', outcomes: [] });
  });

  it('abort between rendering and sending: the rendered window is not sent', async () => {
    const ctl = new AbortController();
    const s = setup({
      signal: ctl.signal,
      prepare: async (blob) => {
        ctl.abort();
        return { mimeType: 'image/webp', data: await blob.text() };
      },
    });
    const r = await runBook(s.args);
    expect(s.calls).toEqual([]);
    expect(r.stopped).toBe('aborted');
    expect(r.outcomes).toEqual([]);
    expect(s.destroy).toHaveBeenCalledTimes(1);
  });

  it('the PDF is closed when opening the next thing throws, and a failing open rejects', async () => {
    const destroy = vi.fn();
    const s = setup({ onProgress: () => { throw new Error('ui exploded'); }, open: async () => ({ renderPage: async () => new Blob(['x']), destroy }) });
    await expect(runBook(s.args)).rejects.toThrow('ui exploded');
    expect(destroy).toHaveBeenCalledTimes(1);
    const bad = setup({ open: async () => { throw new Error('not a pdf'); } });
    await expect(runBook(bad.args)).rejects.toThrow('not a pdf');
  });
});

describe('classifyBookError', () => {
  it.each([
    ['network', 0, undefined, 'transient'],
    ['upstream', 503, undefined, 'transient'],
    ['upstream_timeout', 504, undefined, 'transient'],
    ['ai_busy', 503, 30, 'transient'],
    ['rate_limited', 429, 12, 'transient'],
    ['ai_quota', 429, 45, 'transient'],
    ['ai_quota', 429, 3600, 'hard'],
    ['ai_quota', 429, undefined, 'hard'],
    ['unauthenticated', 401, undefined, 'hard'],
    ['forbidden', 403, undefined, 'hard'],
    ['ai_key_rejected', 401, undefined, 'hard'],
    ['ai_bad_output', 502, undefined, 'window'],
    ['ai_blocked', 422, undefined, 'window'],
    ['ai_image_rejected', 422, undefined, 'window'],
    ['payload_too_large', 413, undefined, 'window'],
    ['something_new', 500, undefined, 'window'],
  ])('%s (%i, retry %s) is %s', (code, status, retry, kind) => {
    expect(classifyBookError(new ImportError(code, status, code, retry))).toBe(kind);
  });
  it('a plain Error is a problem of its own window', () => {
    expect(classifyBookError(new Error('boom'))).toBe('window');
  });
});

describe('the plan the runner follows is the plan of the book screen', () => {
  it('24 pages are 5 windows, so 5 calls', async () => {
    const windows: PageWindow[] = planWindows(24);
    const s = setup({ windows });
    await runBook(s.args);
    expect(s.calls).toHaveLength(5);
  });
});
