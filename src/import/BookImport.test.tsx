import type { User } from 'firebase/auth';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiRecipe, ImportOptions } from '../model/importSchema';
import { seedItems, type OptionItem } from '../model/options';
import type { RunBookArgs, BookRunResult } from './bookRunner';
import type { Lists } from './draft';

// Fable review M3 and L6: what BookImport keeps on the device while it reads (never after the person left), and
// what it forgets once the whole book is saved. The runner, the PDF, the database and Firestore are replaced.

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const runs: { args: RunBookArgs; finish: (r: BookRunResult) => void }[] = [];
const putWindow = vi.fn<(w: { fingerprint: string; start: number; total: number; range: { from: number; to: number } }) => Promise<void>>(async () => {});
const forgetBook = vi.fn<(fingerprint: string) => Promise<void>>(async () => {});
const purgeOldWindows = vi.fn<(now: number) => Promise<void>>(async () => {});

vi.mock('./bookRunner', () => ({
  runBook: (args: RunBookArgs) => new Promise<BookRunResult>((resolve) => runs.push({ args, finish: resolve })),
}));
vi.mock('./files', () => ({ openPdf: async () => ({ numPages: 24, renderPage: async () => new Blob(['x'], { type: 'image/webp' }), destroy: () => {} }) }));
vi.mock('./bookStore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./bookStore')>()),
  putWindow: (w: never) => putWindow(w),
  forgetBook: (f: string) => forgetBook(f),
  purgeOldWindows: (n: number) => purgeOldWindows(n),
  storedWindowsOf: async () => [],
}));
vi.mock('../ai/directGemini', () => ({ hasPersonalGeminiKey: () => false }));
let ids = 0;
/** Every write the saver started (the id and the title), and the titles whose next write is refused. */
const created: { id: string; title: string }[] = [];
let failNext: string[] = [];
vi.mock('../recipes/api', () => ({
  newRecipeId: () => `rBook${String(++ids).padStart(15, '0')}`,
  startCreateRecipe: (_u: unknown, _f: string, c: unknown, _s: unknown, _p: unknown, _l: unknown, id: string) => {
    const title = (c as { title: string }).title;
    created.push({ id, title });
    const refused = failNext.some((t) => title.startsWith(t));
    failNext = failNext.filter((t) => !title.startsWith(t));
    return { id, done: refused ? Promise.reject(new Error('unavailable')) : Promise.resolve() };
  },
  confirmedRecipe: async () => null,
  recipeInLocalCache: async () => false,
  recipeLanded: async () => false,
}));

const { BookImport } = await import('./BookImport');

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  runs.length = 0;
  ids = 0;
  created.length = 0;
  failNext = [];
  putWindow.mockClear();
  forgetBook.mockClear();
  purgeOldWindows.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const USER = { uid: 'uAlice8f2LmZ0aTqXy12' } as User;
const listOf = (id: Parameters<typeof seedItems>[0]): OptionItem[] =>
  seedItems(id).map((s, i) => ({ id: `${id.slice(0, 3)}${String(i).padStart(4, '0')}Xq7Lm2`, label: s.label, normLabel: s.normLabel, order: s.order, systemKey: s.systemKey, archived: false }));
const LISTS: Lists = { course: listOf('course'), mainIngredient: listOf('mainIngredient'), cuisine: listOf('cuisine'), diet: listOf('diet'), occasion: listOf('occasion'), unit: listOf('unit') };
const OPTIONS: ImportOptions = { course: [], mainIngredient: [], cuisine: [], diet: [], occasion: [], unit: [] };
const recipe = (title: string, from: number): AiRecipe =>
  ({
    title,
    titleOriginal: title,
    story: '',
    servings: 8,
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
    pages: { from, to: from },
  }) as AiRecipe;

const FILE = new File([new Uint8Array(10)], 'ספר המתכונים של סבתא רחל.pdf', { type: 'application/pdf', lastModified: 1_794_000_000_000 });
const mount = (over: Partial<Parameters<typeof BookImport>[0]> = {}) => {
  const onExit = vi.fn();
  act(() =>
    root.render(
      createElement(BookImport, { user: USER, file: FILE, numPages: 24, familyId: FAM, options: OPTIONS, lists: LISTS, deps: { workerUrl: 'http://x', getToken: async () => 't' }, coverEnv: null, existingRecipes: [], onExit, ...over }),
    ),
  );
  return onExit;
};
const settle = (ms = 5) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(name)) as HTMLButtonElement;
const okWindow = (start: number, titles: string[]) => ({ status: 'ok' as const, start, end: start + 5, recipes: titles.map((t, i) => recipe(t, i + 1)) });

describe('BookImport: what is kept on the device while a book is read (M3)', () => {
  it('a window that finishes while the screen is open is kept, with the person\'s fingerprint', async () => {
    mount();
    act(() => button('התחלת סריקה').click());
    await settle();
    expect(runs).toHaveLength(1);
    runs[0]?.args.onWindow?.(okWindow(1, ['עוגת שוקולד']));
    expect(putWindow).toHaveBeenCalledTimes(1);
    const kept = putWindow.mock.calls[0]?.[0];
    if (!kept) throw new Error('nothing was kept');
    expect(kept.fingerprint).toBe(`${FILE.name}|${FILE.size}|${FILE.lastModified}|${USER.uid}`);
    expect([kept.start, kept.total, kept.range]).toEqual([1, 24, { from: 1, to: 24 }]);
  });

  it('an answer that comes after the person left (sign-out unmounts the page) is not written: the database is not made again with their data', async () => {
    mount();
    act(() => button('התחלת סריקה').click());
    await settle();
    const args = runs[0]?.args;
    act(() => root.unmount());
    root = createRoot(host);
    args?.onWindow?.(okWindow(1, ['עוגת שוקולד']));
    expect(putWindow).not.toHaveBeenCalled();
  });

  it('the run is told to stop when the screen is left, and the request itself is cancelled (deps carry a signal that is aborted)', async () => {
    let requestSignal: AbortSignal | null | undefined;
    const fetch = (async (_url: string, init?: RequestInit) => {
      requestSignal = init?.signal;
      return new Promise<Response>(() => {});
    }) as unknown as typeof globalThis.fetch;
    mount({ deps: { workerUrl: 'http://x', getToken: async () => 't', fetch } });
    act(() => button('התחלת סריקה').click());
    await settle();
    const args = runs[0]?.args;
    expect(args?.signal?.aborted).toBe(false);
    // The runner's `call` sends the window to the Worker: that request is cancelled when the screen goes.
    void args?.call([{ mimeType: 'image/webp', data: 'AAAA' }], { start: 1, total: 24 });
    await settle(10);
    expect(requestSignal?.aborted).toBe(false);
    act(() => root.unmount());
    root = createRoot(host);
    expect(args?.signal?.aborted).toBe(true);
    expect(requestSignal?.aborted).toBe(true);
  });

  it('"עצירה" (the person stops, still on the screen) does not cancel the call in hand: its answer is kept', async () => {
    let requestSignal: AbortSignal | null | undefined;
    const fetch = (async (_url: string, init?: RequestInit) => {
      requestSignal = init?.signal;
      return new Promise<Response>(() => {});
    }) as unknown as typeof globalThis.fetch;
    mount({ deps: { workerUrl: 'http://x', getToken: async () => 't', fetch } });
    act(() => button('התחלת סריקה').click());
    await settle();
    void runs[0]?.args.call([{ mimeType: 'image/webp', data: 'AAAA' }], { start: 1, total: 24 });
    await settle(10);
    act(() => button('עצירה').click());
    expect(runs[0]?.args.signal?.aborted).toBe(true); // the run will not start another window...
    expect(requestSignal?.aborted).toBe(false); // ...but the answer of this one is still waited for
  });

  it('a window that failed is not kept (only good answers are)', async () => {
    mount();
    act(() => button('התחלת סריקה').click());
    await settle();
    runs[0]?.args.onWindow?.({ status: 'failed', start: 1, end: 6, code: 'upstream' });
    expect(putWindow).not.toHaveBeenCalled();
  });
});

describe('BookImport: a finished book is forgotten (L6)', () => {
  async function readAndSave(chosenTitles: string[]) {
    mount();
    act(() => button('התחלת סריקה').click());
    await settle();
    const windows = [okWindow(1, chosenTitles)];
    act(() => runs[0]?.finish({ outcomes: windows, stopped: 'finished', hardError: null }));
    await settle(20);
    act(() => (host.querySelector('[data-testid="book-save"]') as HTMLButtonElement).click());
    await settle(50);
  }

  it('after a save with nothing failed or left over, the kept windows of this file are removed (no "המשך" for a finished book)', async () => {
    await readAndSave(['עוגת שוקולד', 'לחם שבת']);
    expect(host.querySelector('[data-testid="book-summary"]')).not.toBeNull();
    // (The new scan's own start also forgets older windows: the call that counts is the one after the save.)
    expect(forgetBook).toHaveBeenCalledWith(`${FILE.name}|${FILE.size}|${FILE.lastModified}|${USER.uid}`);
    expect(forgetBook.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  // Final review L2: a partial save must not make the rest of the scan unreachable.
  it('a save that skipped a recipe keeps the scan on the device, and "חזרה לרשימה" shows the review again with the saved ones marked', async () => {
    mount();
    act(() => button('התחלת סריקה').click());
    await settle();
    act(() => runs[0]?.finish({ outcomes: [okWindow(1, ['עוגת שוקולד', 'לחם שבת', 'מרק עדשים'])], stopped: 'finished', hardError: null }));
    await settle(20);
    const rows = () => [...host.querySelectorAll('[data-testid="book-row"]')];
    const box = (i: number) => rows()[i]?.querySelector('input[type="checkbox"]') as HTMLInputElement;
    act(() => box(1).click()); // "לחם שבת" is left out
    const startForgets = forgetBook.mock.calls.length;
    act(() => (host.querySelector('[data-testid="book-save"]') as HTMLButtonElement).click());
    await settle(50);
    expect(host.querySelector('[data-testid="book-summary"]')?.textContent).toContain('דולגו 1');
    // Something was skipped: the kept windows stay, so "המשך" can still offer the rest after a reload.
    expect(forgetBook.mock.calls.length).toBe(startForgets);
    act(() => button('חזרה לרשימה').click());
    await settle();
    expect(host.querySelector('[data-testid="book-review"]')).not.toBeNull();
    expect(host.querySelector('h2')?.textContent).toBe('נמצאו 3 מתכונים בספר');
    expect(rows()).toHaveLength(3);
    expect(rows().map((r) => r.textContent?.includes('נשמר'))).toEqual([true, false, true]);
    expect([0, 1, 2].map((i) => [box(i).checked, box(i).disabled])).toEqual([[false, true], [false, false], [false, true]]);
    // The one left out can still be saved; this time nothing is skipped, so the scan is forgotten.
    act(() => box(1).click());
    expect((host.querySelector('[data-testid="book-save"]') as HTMLButtonElement).textContent).toBe('שמירת מתכון אחד');
    act(() => (host.querySelector('[data-testid="book-save"]') as HTMLButtonElement).click());
    await settle(50);
    expect(host.querySelector('[data-testid="book-summary-saved"]')?.textContent).toContain('נשמרו 1');
    expect(host.querySelector('[data-testid="book-summary"]')?.textContent).not.toContain('דולגו');
    expect(forgetBook.mock.calls.length).toBe(startForgets + 1);
    expect(button('חזרה לרשימה')).toBeUndefined(); // everything is in the book
  });

  // Final review N1: a write that failed (or timed out and lands later) must not be written again under a NEW id after
  // "חזרה לרשימה", or the book gets "X" and "X (2)". The second save writes the same document.
  it('a recipe saved again after "חזרה לרשימה" is written under the id of the first try', async () => {
    mount();
    act(() => button('התחלת סריקה').click());
    await settle();
    act(() => runs[0]?.finish({ outcomes: [okWindow(1, ['עוגת שוקולד', 'לחם שבת'])], stopped: 'finished', hardError: null }));
    await settle(20);
    const idsOf = () => created.map((c) => c.id);
    failNext = ['עוגת שוקולד'];
    act(() => (host.querySelector('[data-testid="book-save"]') as HTMLButtonElement).click());
    await settle(50);
    expect(host.querySelector('[data-testid="book-summary"]')?.textContent).toContain('נכשלו 1');
    const first = created.find((c) => c.title === 'עוגת שוקולד')?.id;
    expect(first).toBeTruthy();
    act(() => button('חזרה לרשימה').click());
    await settle();
    expect(host.querySelector('[data-testid="book-review"]')).not.toBeNull();
    act(() => (host.querySelector('[data-testid="book-save"]') as HTMLButtonElement).click());
    await settle(50);
    const again = created.filter((c) => c.title.startsWith('עוגת שוקולד'));
    expect(again).toHaveLength(2);
    expect(again.map((c) => c.id)).toEqual([first, first]);
    expect(new Set(idsOf()).size).toBe(2); // two recipes, two ids: nothing was written under a third
  });

  // Re-review R2a: the first try timed out but its write is in the device's own copy, so its title is among the book's titles
  // (with its id). The second try of the same document keeps the plain title, not "X (2)".
  it('a recipe whose first try is in the book already (same id) is saved again under its own title, not "(2)"', async () => {
    mount();
    act(() => button('התחלת סריקה').click());
    await settle();
    act(() => runs[0]?.finish({ outcomes: [okWindow(1, ['עוגת שוקולד', 'לחם שבת'])], stopped: 'finished', hardError: null }));
    await settle(20);
    failNext = ['עוגת שוקולד'];
    act(() => (host.querySelector('[data-testid="book-save"]') as HTMLButtonElement).click());
    await settle(50);
    const first = created.find((c) => c.title === 'עוגת שוקולד')?.id ?? '';
    expect(first).toBeTruthy();
    // The family's list now holds the first try (as the local cache does) and the other recipe that did land.
    const bread = created.find((c) => c.title === 'לחם שבת')?.id ?? '';
    mount({ existingRecipes: [{ id: first, title: 'עוגת שוקולד' }, { id: bread, title: 'לחם שבת' }, { id: 'rOld000000000000001', title: 'מרק עדשים' }] });
    act(() => button('חזרה לרשימה').click());
    await settle();
    // A recipe whose title is in the book starts unticked: the person ticks it.
    const unsaved = [...host.querySelectorAll('[data-testid="book-row"] input[type="checkbox"]')].find((b) => !(b as HTMLInputElement).disabled) as HTMLInputElement;
    act(() => unsaved.click());
    act(() => (host.querySelector('[data-testid="book-save"]') as HTMLButtonElement).click());
    await settle(50);
    const again = created.filter((c) => c.id === first);
    expect(again.map((c) => c.title)).toEqual(['עוגת שוקולד', 'עוגת שוקולד']); // never "עוגת שוקולד (2)"
  });

  it('...but a different recipe already in the book under that title still makes it "(2)"', async () => {
    mount({ existingRecipes: [{ id: 'rOld000000000000001', title: 'עוגת שוקולד' }] });
    act(() => button('התחלת סריקה').click());
    await settle();
    act(() => runs[0]?.finish({ outcomes: [okWindow(1, ['עוגת שוקולד'])], stopped: 'finished', hardError: null }));
    await settle(20);
    act(() => (host.querySelector('[data-testid="book-row"] input[type="checkbox"]') as HTMLInputElement).click()); // unticked: its title is in the book
    act(() => (host.querySelector('[data-testid="book-save"]') as HTMLButtonElement).click());
    await settle(50);
    expect(created.map((c) => c.title)).toEqual(['עוגת שוקולד (2)']);
  });
});
