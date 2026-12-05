import { describe, expect, it, vi } from 'vitest';
import { seedItems, type OptionItem } from '../model/options';
import { SOURCE_KINDS } from '../model/recipe';
import type { Lists } from './draft';
import type { BookRecipe } from './bookMerge';
import { BookSaver, SaveTimeoutError, bookRecipeContent, bookSource, planSave, takenTitleKeys, type SaveDeps, type SaveItem } from './bookSave';
import { labelKey } from '../model/normalize';
import { existingTitleKeys, recipeKey } from './bookView';

// IMPORT_PLAN F6: saving the chosen recipes of a book in bulk: each is turned into a recipe the way the single
// review does it (option ids, never labels), gets a client-made document id, an optional cover, and a title
// that does not collide; two recipes at a time, three cover uploads at a time, a failure never stops the
// rest, a saved recipe is never saved twice, and "stop" and "retry" work on what is left.

const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
let n = 0;
const listOf = (id: Parameters<typeof seedItems>[0]): OptionItem[] =>
  seedItems(id).map((s) => ({ id: `${id.slice(0, 3)}${(n++).toString(36).padStart(4, '0')}Xq7Lm2`, label: s.label, normLabel: s.normLabel, order: s.order, systemKey: s.systemKey, archived: false }));
const LISTS: Lists = { course: listOf('course'), mainIngredient: listOf('mainIngredient'), cuisine: listOf('cuisine'), diet: listOf('diet'), occasion: listOf('occasion'), unit: listOf('unit') };
const unit = (key: string) => LISTS.unit.find((u) => u.systemKey === key)?.id ?? '';

function book(title: string, from = 1, over: Partial<BookRecipe> = {}): BookRecipe {
  return {
    title,
    titleOriginal: title,
    story: 'המתכון של סבתא רחל',
    servings: 12,
    prepMin: 20,
    cookMin: 35,
    kashrut: 'dairy',
    groups: [
      {
        title: 'לבצק',
        items: [
          { qty: 2, unitId: unit('cup'), unitText: 'כוסות', name: 'קמח', note: '', original: '2 כוסות קמח' },
          { qty: 8, unitId: null, unitText: 'oz', name: 'שוקולד מריר', note: '', original: '8 oz chocolate' },
        ],
      },
    ],
    steps: [
      { text: 'ממיסים את השוקולד.', original: '' },
      { text: 'אופים 35 דקות ב-350°F.', original: '' },
    ],
    courseIds: [LISTS.course[0]?.id ?? ''],
    mainIngredientIds: [],
    cuisineIds: [],
    dietIds: [],
    occasionIds: [],
    hashtags: [],
    uncertain: [],
    sourceLanguage: 'he',
    pages: { from, to: from + 1 },
    cover: null,
    incomplete: null,
    ...over,
  } as BookRecipe;
}
const withCover = (title: string, from: number) => book(title, from, { cover: { page: from + 1, x: 0.1, y: 0.2, w: 0.5, h: 0.3 } });

describe('bookSource: where a recipe of a book came from (the existing "scan of a PDF" source; the pages go in the credit)', () => {
  it('is a scan with extractedFrom ["pdf"], no link, and the file name and pages as the credit', () => {
    const s = bookSource('ספר המתכונים של סבתא רחל.pdf', { from: 12, to: 13 });
    expect(SOURCE_KINDS).toContain(s.kind);
    expect(s).toEqual({ kind: 'scan', platform: null, url: null, urlHash: null, author: 'ספר המתכונים של סבתא רחל, עמ׳ 12-13', authorUrl: null, extractedFrom: ['pdf'] });
  });
  it('a recipe on one page says "עמ׳ 7"; the .pdf ending goes, any case', () => {
    expect(bookSource('Grandma.PDF', { from: 7, to: 7 }).author).toBe('Grandma, עמ׳ 7');
  });
  it('the credit is at most 100 characters (the rules\' limit) and keeps the pages when the file name is very long', () => {
    const s = bookSource(`${'ספר מתכונים משפחתי '.repeat(30)}.pdf`, { from: 120, to: 121 });
    expect((s.author ?? '').length).toBeLessThanOrEqual(100);
    expect(s.author?.endsWith(', עמ׳ 120-121')).toBe(true);
  });
  it('links and control characters in a file name never reach the credit', () => {
    const s = bookSource('see https://evil.example/x‮gnp.pdf', { from: 1, to: 2 });
    expect(s.author).not.toContain('evil.example');
    expect(s.author).not.toMatch(/[\p{Cc}\p{Cf}]/u); // no control or bidi-format characters
  });
  it('an empty or unusable name leaves just the pages', () => {
    expect(bookSource('.pdf', { from: 3, to: 4 }).author).toBe('עמ׳ 3-4');
  });
});

describe('bookRecipeContent: the AI recipe as a recipe to save, through the same draft the single review uses', () => {
  it('keeps every option by its id (never by a label) and drops nothing it was given', () => {
    const r = book('עוגת שוקולד', 1, { courseIds: [LISTS.course[1]?.id ?? '', LISTS.course[0]?.id ?? ''], dietIds: [LISTS.diet[0]?.id ?? ''], occasionIds: [LISTS.occasion[2]?.id ?? ''] });
    const c = bookRecipeContent(r, LISTS, 'families/fA7kQ2mZ9xLp3Rt8Wv1N/cover_ab12', FAM);
    expect(c.courseIds).toEqual([LISTS.course[1]?.id, LISTS.course[0]?.id]);
    expect(c.dietIds).toEqual([LISTS.diet[0]?.id]);
    expect(c.occasionIds).toEqual([LISTS.occasion[2]?.id]);
    // None of the labels was ever looked at: relabelling every option changes nothing.
    const renamed: Lists = Object.fromEntries(Object.entries(LISTS).map(([k, v]) => [k, v.map((o) => ({ ...o, label: `X ${o.label}` }))])) as unknown as Lists;
    expect(bookRecipeContent(r, renamed, null, FAM).courseIds).toEqual(c.courseIds);
  });

  it('the cover id is the one given, scans are empty, ids are made for every group, ingredient and step', () => {
    const c = bookRecipeContent(book('עוגה'), LISTS, 'families/fA7kQ2mZ9xLp3Rt8Wv1N/cover_ab12', FAM);
    expect(c.coverImageId).toBe('families/fA7kQ2mZ9xLp3Rt8Wv1N/cover_ab12');
    expect(c.originalScanIds).toEqual([]);
    const ids = [...c.ingredientGroups.map((g) => g.id), ...c.ingredientGroups.flatMap((g) => g.items.map((i) => i.id)), ...c.steps.map((s) => s.id)];
    expect(ids.every((id) => /^[A-Za-z0-9_-]{6,}$/.test(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    expect(bookRecipeContent(book('עוגה'), LISTS, null, FAM).coverImageId).toBeNull();
  });

  it('is the same conversion the single review makes: US ounces become grams with the original in the note, °F gets °C', () => {
    const c = bookRecipeContent(book('עוגה'), LISTS, null, FAM);
    const choc = c.ingredientGroups[0]?.items[1];
    expect(choc?.unitId).toBe(unit('g'));
    expect(choc?.note).toContain('במקור: 8 oz');
    expect(c.steps[1]?.text).toContain('°C');
    expect(c.title).toBe('עוגה');
    expect(c.servings).toBe(12);
  });

  it('the result is valid (the same schema the editor and the rules\' limits use); an empty title becomes the original or a default', () => {
    expect(() => bookRecipeContent(book('', 1, { titleOriginal: 'Chocolate cake' }), LISTS, null, FAM)).not.toThrow();
    expect(bookRecipeContent(book('', 1, { titleOriginal: 'Chocolate cake' }), LISTS, null, FAM).title).toBe('Chocolate cake');
    expect(bookRecipeContent(book('', 1, { titleOriginal: '' }), LISTS, null, FAM).title).toBe('מתכון מיובא');
  });

  it('a cover that is not in the family\'s folder is refused by validation (never saved)', () => {
    expect(() => bookRecipeContent(book('עוגה'), LISTS, 'families/someOtherFamily0000/cover_x', FAM)).toThrow();
  });
});

describe('planSave: ids and titles, decided before anything is written', () => {
  let k = 0;
  const newId = () => `rBook${String(++k).padStart(8, '0')}`;

  it('gives each recipe a client-made id, in order, and keeps its recipe', () => {
    k = 0;
    const items = planSave([book('א', 1), book('ב', 3), book('ג', 5)], new Set(), newId);
    expect(items.map((i) => i.id)).toEqual(['rBook00000001', 'rBook00000002', 'rBook00000003']);
    expect(items.map((i) => i.title)).toEqual(['א', 'ב', 'ג']);
  });

  // Final review N1: after "חזרה לרשימה" the next save of a recipe must write the same document, not a new one next to a late write.
  it('a recipe that already has an id (from an earlier save of this scan, by its key) keeps it; the others get new ones, in order', () => {
    k = 0;
    const a = book('א', 1);
    const b = book('ב', 3);
    const c = book('ג', 5);
    const known = new Map([[recipeKey(b), 'rEarlier00000000001']]);
    const items = planSave([a, b, c], new Set(), newId, known);
    expect(items.map((i) => i.id)).toEqual(['rBook00000001', 'rEarlier00000000001', 'rBook00000002']);
    expect(planSave([a, b, c], new Set(), newId).map((i) => i.id)).not.toContain('rEarlier00000000001');
  });

  // Re-review R2a: the first try of a recipe timed out and its write sits in the device's own copy, so its title is among the book's
  // titles. Planned against them, the second try of the SAME document would be "X (2)" and the one recipe could end up titled that.
  describe('R2a: the title of a recipe whose earlier try is in the book is its own, not a collision', () => {
    const EARLIER = 'rEarlier00000000001';
    const chosen = [book('עוגת גבינה של סבתא', 3)];
    const known = new Map([[recipeKey(book('עוגת גבינה של סבתא', 3)), EARLIER]]);

    it('without the fix the title would be "(2)"; with the earlier try left out of the taken titles it stays', () => {
      const inBook = [{ id: EARLIER, title: 'עוגת גבינה של סבתא' }, { id: 'rOther0000000000001', title: 'לחם שבת' }];
      expect(planSave(chosen, existingTitleKeys(inBook.map((r) => r.title)), newId, known)[0]?.title).toBe('עוגת גבינה של סבתא (2)'); // the old way
      const taken = takenTitleKeys(inBook, chosen, known);
      const [item] = planSave(chosen, taken, newId, known);
      expect(item).toMatchObject({ id: EARLIER, title: 'עוגת גבינה של סבתא' });
      expect(taken.has(labelKey('לחם שבת'))).toBe(true); // everything else in the book still counts
    });

    it('a DIFFERENT recipe with the same title (another id) still collides', () => {
      const inBook = [{ id: EARLIER, title: 'עוגת גבינה של סבתא' }, { id: 'rOther0000000000002', title: 'עוגת  גבינה של סבתא!' }];
      expect(planSave(chosen, takenTitleKeys(inBook, chosen, known), newId, known)[0]?.title).toBe('עוגת גבינה של סבתא (2)');
    });

    it('a known recipe that is NOT being saved now keeps its title taken (a saved sibling with the same title still blocks the next one)', () => {
      const saved = book('פשטידת תרד', 3);
      const second = book('פשטידת תרד', 17);
      const knownBoth = new Map([[recipeKey(saved), 'rSaved00000000000001'], [recipeKey(second), 'rSecond0000000000001']]);
      const inBook = [{ id: 'rSaved00000000000001', title: 'פשטידת תרד' }];
      const [item] = planSave([second], takenTitleKeys(inBook, [second], knownBoth), newId, knownBoth);
      expect(item).toMatchObject({ id: 'rSecond0000000000001', title: 'פשטידת תרד (2)' });
    });

    it('titles are compared as labels, and nothing is changed', () => {
      const inBook = [{ id: EARLIER, title: 'עוגַת  גבינה של סבתא.' }];
      const copy = JSON.stringify(inBook);
      expect(takenTitleKeys(inBook, chosen, known).size).toBe(0);
      expect(JSON.stringify(inBook)).toBe(copy);
      expect(takenTitleKeys([], chosen, known).size).toBe(0);
      expect(takenTitleKeys(inBook, chosen, new Map()).size).toBe(1); // nothing known: all of it is taken
    });
  });

  it('a title that collides with one saved earlier in the same batch gets " (2)", the next " (3)"', () => {
    const items = planSave([book('פשטידת תרד', 3), book('פשטידת תרד', 17), book('פשטידַת תרד!', 40), book('לחם שבת', 8)], new Set(), newId);
    expect(items.map((i) => i.title)).toEqual(['פשטידת תרד', 'פשטידת תרד (2)', 'פשטידַת תרד! (3)', 'לחם שבת']);
  });

  it('a title already in the book collides too (compared the way labels are: spacing, niqqud, punctuation)', () => {
    const items = planSave([book('עוגת שוקולד', 1), book('עוגַת שוקולד.', 9)], existingTitleKeys(['עוגת  שוקולד']), newId);
    expect(items.map((i) => i.title)).toEqual(['עוגת שוקולד (2)', 'עוגַת שוקולד. (3)']);
  });

  it('a title with its own "(2)" is still unique-checked, and a 200-character title keeps the suffix within the limit', () => {
    const long = 'א'.repeat(200);
    const items = planSave([book(long, 1), book(long, 9)], new Set(), newId);
    expect(items[0]?.title).toBe(long);
    expect(items[1]?.title.length).toBeLessThanOrEqual(200);
    expect(items[1]?.title.endsWith(' (2)')).toBe(true);
  });

  it('a recipe without a title uses its original title, then the default, before collisions are checked', () => {
    const items = planSave([book('', 1, { titleOriginal: 'Challah' }), book('', 3, { titleOriginal: 'Challah' }), book('', 5, { titleOriginal: '' })], new Set(), newId);
    expect(items.map((i) => i.title)).toEqual(['Challah', 'Challah (2)', 'מתכון מיובא']);
  });

  it('never changes the recipes it is given', () => {
    const input = [book('א', 1)];
    const copy = JSON.stringify(input);
    planSave(input, new Set(), newId);
    expect(JSON.stringify(input)).toBe(copy);
  });
});

// ---- the saver ------------------------------------------------------------------------------------

interface Ctl {
  deps: SaveDeps;
  created: string[];
  createdWithCover: Record<string, string | null>;
  covers: string[];
  destroyed: string[];
  peakWrites: () => number;
  peakCovers: () => number;
  release: (id: string, how?: 'ok' | Error) => void;
  holdWrites: () => void;
  holdCovers: () => void;
  releaseCover: (title: string) => void;
}

function setup(over: Partial<SaveDeps> = {}): Ctl {
  const created: string[] = [];
  const createdWithCover: Record<string, string | null> = {};
  const covers: string[] = [];
  const destroyed: string[] = [];
  let writes = 0;
  let peakW = 0;
  let coversNow = 0;
  let peakC = 0;
  let hold = false;
  let holdC = false;
  const gates = new Map<string, { resolve: () => void; reject: (e: Error) => void }>();
  const coverGates = new Map<string, () => void>();
  const deps: SaveDeps = {
    makeCover: async (recipe) => {
      coversNow++;
      peakC = Math.max(peakC, coversNow);
      covers.push(recipe.title);
      if (holdC) await new Promise<void>((r) => coverGates.set(recipe.title, r));
      else await new Promise((r) => setTimeout(r, 1));
      coversNow--;
      return `families/${FAM}/cover_${recipe.title}`;
    },
    destroyCover: (id) => void destroyed.push(id),
    create: (item, coverId) => {
      created.push(item.id);
      createdWithCover[item.id] = coverId;
      writes++;
      peakW = Math.max(peakW, writes);
      const done = new Promise<void>((resolve, reject) => {
        if (hold) gates.set(item.id, { resolve, reject });
        else setTimeout(resolve, 1);
      }).finally(() => {
        writes--;
      });
      return done;
    },
    ...over,
  };
  return {
    deps,
    created,
    createdWithCover,
    covers,
    destroyed,
    peakWrites: () => peakW,
    peakCovers: () => peakC,
    release: (id, how = 'ok') => (how === 'ok' ? gates.get(id)?.resolve() : gates.get(id)?.reject(how)),
    holdWrites: () => {
      hold = true;
    },
    holdCovers: () => {
      holdC = true;
    },
    releaseCover: (title) => coverGates.get(title)?.(),
  };
}

const items = (count: number, cover = false): SaveItem[] =>
  Array.from({ length: count }, (_, i) => ({ key: `${i * 2 + 1}:t${i}`, id: `rBook${String(i + 1).padStart(8, '0')}`, title: `מתכון ${i + 1}`, recipe: cover ? withCover(`מתכון ${i + 1}`, i * 2 + 1) : book(`מתכון ${i + 1}`, i * 2 + 1) }));
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));

describe('BookSaver', () => {
  it('saves every recipe once, in order, with the id and the title that were planned', async () => {
    const c = setup();
    const saver = new BookSaver(items(5), c.deps);
    await saver.start();
    expect(c.created).toEqual(items(5).map((i) => i.id));
    expect(saver.getSnapshot()).toMatchObject({ total: 5, saved: 5, failed: 0, waiting: 0, running: false });
  });

  it('writes two recipes at a time, never more', async () => {
    const c = setup();
    const saver = new BookSaver(items(8), c.deps);
    await saver.start();
    expect(c.peakWrites()).toBe(2);
  });

  it('uploads three covers at a time, never more, and ahead of the writes', async () => {
    const c = setup();
    const saver = new BookSaver(items(9, true), c.deps);
    await saver.start();
    expect(c.peakCovers()).toBe(3);
    expect(c.covers).toHaveLength(9);
    expect(Object.values(c.createdWithCover).every((x) => x !== null)).toBe(true);
  });

  it('the writes start in page order even when a later recipe\'s cover is ready first', async () => {
    const c = setup();
    c.holdCovers();
    const saver = new BookSaver(items(3, true), c.deps);
    const run = saver.start();
    await tick();
    c.releaseCover('מתכון 3');
    c.releaseCover('מתכון 2');
    await tick();
    expect(c.created).toEqual([]); // the first recipe is still waiting for its cover
    c.releaseCover('מתכון 1');
    await run;
    expect(c.created).toEqual(items(3).map((i) => i.id));
  });

  it('a recipe with no cover box is written without a cover', async () => {
    const c = setup();
    const saver = new BookSaver(items(2), c.deps);
    await saver.start();
    expect(c.covers).toEqual([]);
    expect(Object.values(c.createdWithCover)).toEqual([null, null]);
  });

  it('a saved recipe is never saved twice: a second start, or one at the same time, writes nothing more', async () => {
    const c = setup();
    const saver = new BookSaver(items(4), c.deps);
    await Promise.all([saver.start(), saver.start()]);
    await saver.start();
    expect(c.created).toHaveLength(4);
    expect(new Set(c.created).size).toBe(4);
  });

  it('one failing write does not stop the rest; the summary says 4 saved and 1 failed, and the reason', async () => {
    const c = setup({
      create: (item) => {
        c.created.push(item.id);
        return item.id.endsWith('3') ? Promise.reject(Object.assign(new Error('denied'), { code: 'permission-denied' })) : new Promise((r) => setTimeout(r, 1));
      },
    });
    const saver = new BookSaver(items(5), c.deps);
    await saver.start();
    const snap = saver.getSnapshot();
    expect(snap).toMatchObject({ total: 5, saved: 4, failed: 1 });
    expect(saver.results[2]).toMatchObject({ status: 'failed', reason: 'refused' });
    expect(saver.results.map((r) => r.status)).toEqual(['saved', 'saved', 'failed', 'saved', 'saved']);
  });

  // Final review L2: the review marks what was saved when the person goes back to the list.
  it('savedKeys() are the review keys of the recipes that are saved, in order; failed and waiting ones are not', async () => {
    const c = setup({
      create: (item) => {
        c.created.push(item.id);
        return item.id.endsWith('3') ? Promise.reject(Object.assign(new Error('denied'), { code: 'permission-denied' })) : Promise.resolve();
      },
    });
    const list = items(5);
    const saver = new BookSaver(list, c.deps);
    expect(saver.savedKeys()).toEqual([]);
    await saver.start();
    expect(saver.savedKeys()).toEqual([list[0]?.key, list[1]?.key, list[3]?.key, list[4]?.key]);
  });

  it('a write the database reports as refused but that did land (the server has the recipe) counts as saved; one that did not land is failed', async () => {
    const landed = vi.fn(async (id: string) => !id.endsWith('3'));
    const c = setup({
      landed,
      create: (item) => (item.id.endsWith('2') || item.id.endsWith('3') ? Promise.reject(Object.assign(new Error('x'), { code: 'permission-denied' })) : Promise.resolve()),
    });
    const saver = new BookSaver(items(4), c.deps);
    await saver.start();
    expect(saver.results.map((r) => r.status)).toEqual(['saved', 'saved', 'failed', 'saved']);
    expect(landed).toHaveBeenCalledTimes(2); // asked only about the two that were reported as failed
    expect(saver.getSnapshot()).toMatchObject({ saved: 3, failed: 1 });
  });

  it('when the check itself fails, the recipe stays failed (never saved on a guess)', async () => {
    const c = setup({
      landed: async () => { throw new Error('offline'); },
      create: () => Promise.reject(Object.assign(new Error('x'), { code: 'permission-denied' })),
    });
    const saver = new BookSaver(items(1), c.deps);
    await saver.start();
    expect(saver.results[0]).toMatchObject({ status: 'failed', reason: 'refused' });
  });

  it('a recipe that could not even be built is not looked for on the server', async () => {
    const landed = vi.fn(async () => true);
    const c = setup({ landed, create: () => { throw new Error('invalid recipe'); } });
    const saver = new BookSaver(items(1), c.deps);
    await saver.start();
    expect(landed).not.toHaveBeenCalled();
    expect(saver.results[0]?.reason).toBe('invalid');
  });

  it('"ניסיון חוזר" saves only the failed one, with the same id and the same cover (no second upload)', async () => {
    let refuse = true;
    const c = setup({
      create: (item, cover) => {
        c.created.push(item.id);
        c.createdWithCover[item.id] = cover;
        return item.id.endsWith('3') && refuse ? Promise.reject(Object.assign(new Error('denied'), { code: 'permission-denied' })) : Promise.resolve();
      },
    });
    const saver = new BookSaver(items(5, true), c.deps);
    await saver.start();
    expect(saver.getSnapshot().failed).toBe(1);
    expect(c.covers).toHaveLength(5);
    refuse = false;
    await saver.retryFailed();
    expect(saver.getSnapshot()).toMatchObject({ saved: 5, failed: 0 });
    const third = items(5)[2]?.id ?? '';
    expect(c.created.filter((id) => id === third)).toHaveLength(2);
    expect(c.created).toHaveLength(6);
    expect(c.covers).toHaveLength(5); // the cover made for the first try was kept
    expect(c.destroyed).toEqual([]);
  });

  it('stopping midway leaves the rest unsaved ("waiting"); the ones in hand finish; starting again saves the rest', async () => {
    const c = setup();
    c.holdWrites();
    const saver = new BookSaver(items(6), c.deps);
    const run = saver.start();
    await tick();
    expect(c.created).toHaveLength(2);
    saver.stop();
    c.release(items(6)[0]?.id ?? '');
    c.release(items(6)[1]?.id ?? '');
    await run;
    expect(saver.getSnapshot()).toMatchObject({ saved: 2, failed: 0, waiting: 4, running: false, stopped: true });
    expect(c.created).toHaveLength(2);
    // continuing writes only the four that were never started
    const again = saver.start();
    await tick();
    for (const i of items(6).slice(2)) c.release(i.id);
    await tick();
    for (const i of items(6).slice(2)) c.release(i.id);
    await again;
    expect(saver.getSnapshot()).toMatchObject({ saved: 6, waiting: 0, stopped: false });
    expect(new Set(c.created).size).toBe(6);
  });

  it('a recipe whose cover could not be made is saved without one, and counted', async () => {
    const c = setup({ makeCover: async () => null });
    const saver = new BookSaver(items(3, true), c.deps);
    await saver.start();
    expect(saver.getSnapshot()).toMatchObject({ saved: 3, withoutCover: 3 });
    expect(Object.values(c.createdWithCover)).toEqual([null, null, null]);
  });

  it('a cover that throws is the same as one that could not be made', async () => {
    const c = setup({ makeCover: async () => { throw new Error('canvas gone'); } });
    const saver = new BookSaver(items(2, true), c.deps);
    await saver.start();
    expect(saver.getSnapshot()).toMatchObject({ saved: 2, failed: 0, withoutCover: 2 });
  });

  it('a content that cannot be built (invalid) fails that recipe only, without writing it', async () => {
    const c = setup({
      create: (item) => {
        if (item.id.endsWith('2')) throw new Error('invalid recipe');
        c.created.push(item.id);
        return Promise.resolve();
      },
    });
    const saver = new BookSaver(items(3), c.deps);
    await saver.start();
    expect(saver.results.map((r) => r.status)).toEqual(['saved', 'failed', 'saved']);
    expect(saver.results[1]?.reason).toBe('invalid');
  });

  it('a write with no answer in time is a failure with its own reason, and the cover is kept (the write may still land)', async () => {
    const c = setup({ timeoutMs: 20, create: () => new Promise(() => {}) });
    const saver = new BookSaver(items(1, true), c.deps);
    await saver.start();
    expect(saver.results[0]).toMatchObject({ status: 'failed', reason: 'timeout' });
    expect(c.destroyed).toEqual([]);
  });

  it('after such a timeout the retry does not write again when the write is still on its way: it waits for the server', async () => {
    const create = vi.fn(() => new Promise<void>(() => {}));
    const confirm = vi.fn(async () => true);
    const c = setup({ timeoutMs: 20, create, pending: async () => true, confirm });
    const saver = new BookSaver(items(1), c.deps);
    await saver.start();
    expect(saver.results[0]?.status).toBe('failed');
    await saver.retryFailed();
    expect(create).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(saver.results[0]?.status).toBe('saved');
  });

  it('...and when that wait for the server times out too (confirm throws SaveTimeoutError) it is a timeout again, still never written twice', async () => {
    const create = vi.fn(() => new Promise<void>(() => {}));
    const c = setup({ timeoutMs: 20, create, pending: async () => true, confirm: async () => { throw new SaveTimeoutError(); } });
    const saver = new BookSaver(items(1), c.deps);
    await saver.start();
    await saver.retryFailed();
    await saver.retryFailed();
    expect(create).toHaveBeenCalledTimes(1);
    expect(saver.results[0]).toMatchObject({ status: 'failed', reason: 'timeout' });
  });

  it('...and when the server refused it in the meantime (confirm says no) it is a failure again, written afresh next time', async () => {
    let first = true;
    const create = vi.fn(() => (first ? new Promise<void>(() => {}) : Promise.resolve()));
    const c = setup({ timeoutMs: 20, create, pending: async () => true, confirm: async () => false });
    const saver = new BookSaver(items(1), c.deps);
    await saver.start();
    await saver.retryFailed();
    expect(saver.results[0]).toMatchObject({ status: 'failed', reason: 'refused' });
    // The server said no, so the next retry writes it afresh (with the same id).
    first = false;
    await saver.retryFailed();
    expect(create).toHaveBeenCalledTimes(2);
    expect(saver.results[0]?.status).toBe('saved');
  });

  it('dispose gives back the covers of recipes that were not saved, and only those', async () => {
    const c = setup({
      create: (item) => (item.id.endsWith('2') ? Promise.reject(new Error('denied')) : Promise.resolve()),
    });
    const saver = new BookSaver(items(3, true), c.deps);
    await saver.start();
    saver.dispose();
    saver.dispose();
    expect(c.destroyed).toEqual([`families/${FAM}/cover_מתכון 2`]);
  });

  describe('a write that is on its way when the book screen is left (Fable review M2)', () => {
    const hold = () => {
      const gates = new Map<string, { ok: () => void; no: (e: Error) => void }>();
      const create: SaveDeps['create'] = (item) => new Promise<void>((ok, no) => gates.set(item.id, { ok, no }));
      return { gates, create };
    };

    it('its cover is not destroyed: the recipe may still be saved with it', async () => {
      const h = hold();
      const c = setup({ create: h.create });
      const saver = new BookSaver(items(2, true), c.deps);
      void saver.start();
      await tick(30);
      expect(h.gates.size).toBe(2); // both writes are handed to the database and not answered
      saver.dispose();
      expect(c.destroyed).toEqual([]);
      h.gates.forEach((g) => g.ok());
      await tick();
      expect(c.destroyed).toEqual([]); // saved: the covers are theirs
    });

    it('when it is refused after the screen was left, its cover is destroyed then (once the server does not have it)', async () => {
      const h = hold();
      const c = setup({ create: h.create, landed: async () => false });
      const saver = new BookSaver(items(2, true), c.deps);
      void saver.start();
      await tick(30);
      saver.dispose();
      h.gates.get(items(2)[0]?.id ?? '')?.no(Object.assign(new Error('x'), { code: 'permission-denied' }));
      h.gates.get(items(2)[1]?.id ?? '')?.ok();
      await tick(20);
      expect(c.destroyed).toEqual([`families/${FAM}/cover_מתכון 1`]);
    });

    it('...but not when the server turns out to have it after all', async () => {
      const h = hold();
      const c = setup({ create: h.create, landed: async () => true });
      const saver = new BookSaver(items(1, true), c.deps);
      void saver.start();
      await tick(30);
      saver.dispose();
      h.gates.get(items(1)[0]?.id ?? '')?.no(Object.assign(new Error('x'), { code: 'permission-denied' }));
      await tick(20);
      expect(c.destroyed).toEqual([]);
    });
  });

  // Re-review R2b: after "חזרה לרשימה" the earlier saver (disposed) may still have a write on its way with its cover, and the new saver
  // writes the same document. The new one takes over that cover instead of uploading a second one, so no image is left orphaned.
  describe('R2b: a cover whose write is still on its way is handed to the next saver of the same recipe', () => {
    const hold = () => {
      const gates = new Map<string, { ok: () => void; no: (e: Error) => void }>();
      const create: SaveDeps['create'] = (item) => new Promise<void>((ok, no) => gates.set(item.id, { ok, no }));
      return { gates, create };
    };
    const COVER = (t: string) => `families/${FAM}/cover_${t}`;

    it('the new saver reuses the cover (no second upload), writes it under the same id, and the earlier one never destroys it', async () => {
      const h = hold();
      const first = setup({ create: h.create, landed: async () => false });
      const earlier = new BookSaver(items(2, true), first.deps);
      void earlier.start();
      await tick(30);
      expect(h.gates.size).toBe(2); // both writes are on their way, unanswered
      earlier.dispose();
      const handed = earlier.handOverCovers();
      expect([...handed.entries()]).toEqual(items(2).map((i) => [i.key, COVER(i.recipe.title)]));
      expect(earlier.handOverCovers().size).toBe(0); // given once: the earlier saver no longer owns them

      const second = setup();
      const next = new BookSaver(items(2, true), second.deps, handed);
      await next.start();
      expect(second.covers).toEqual([]); // nothing uploaded again
      expect(second.createdWithCover).toEqual({ [items(2)[0]?.id ?? '']: COVER('מתכון 1'), [items(2)[1]?.id ?? '']: COVER('מתכון 2') });
      expect(next.getSnapshot()).toMatchObject({ saved: 2, failed: 0 });

      // The earlier writes answer late, one landed and one refused: neither destroys what the next saver holds.
      h.gates.get(items(2)[0]?.id ?? '')?.ok();
      h.gates.get(items(2)[1]?.id ?? '')?.no(Object.assign(new Error('x'), { code: 'permission-denied' }));
      await tick(20);
      expect(first.destroyed).toEqual([]);
      next.dispose();
      expect(second.destroyed).toEqual([]); // saved: the covers are the recipes'
    });

    it('only covers of unsaved recipes whose write is unanswered are handed over (a saved one keeps its own; a refused one is given back)', async () => {
      const h = hold();
      const c = setup({
        create: (item, cover) =>
          item.id.endsWith('1') ? Promise.resolve() : item.id.endsWith('3') ? Promise.reject(Object.assign(new Error('x'), { code: 'permission-denied' })) : h.create(item, cover),
        landed: async () => false,
      });
      const saver = new BookSaver(items(3, true), c.deps);
      void saver.start();
      await tick(30);
      saver.dispose();
      const handed = saver.handOverCovers();
      // 1 saved (its cover is its own), 2 is on its way (handed over), 3 was refused: its cover was destroyed at dispose.
      expect([...handed.keys()]).toEqual([items(3)[1]?.key]);
      expect(c.destroyed).toEqual([COVER('מתכון 3')]);
    });

    it('a handed-over cover that its new saver never writes is destroyed at dispose, unless the recipe landed or is on its way after all', async () => {
      const handed = () => new Map([[items(1)[0]?.key ?? '', COVER('מתכון 1')]]);
      const unused = async (deps: Partial<SaveDeps>) => {
        const c = setup(deps);
        const saver = new BookSaver(items(1, true), c.deps, handed());
        saver.dispose();
        await tick(10);
        return c.destroyed;
      };
      expect(await unused({ landed: async () => false, pending: async () => false })).toEqual([COVER('מתכון 1')]);
      expect(await unused({ landed: async () => true, pending: async () => false })).toEqual([]);
      expect(await unused({ landed: async () => false, pending: async () => true })).toEqual([]);
      expect(await unused({ landed: async () => { throw new Error('offline'); }, pending: async () => { throw new Error('offline'); } })).toEqual([COVER('מתכון 1')]);
    });

    it('a cover that is handed over belongs to no one else: its own recipe only', async () => {
      const c = setup();
      const saver = new BookSaver(items(2, true), c.deps, new Map([[items(2)[0]?.key ?? '', COVER('מתכון 1')]]));
      await saver.start();
      expect(c.covers).toEqual(['מתכון 2']); // only the second one uploads
      expect(c.createdWithCover[items(2)[0]?.id ?? '']).toBe(COVER('מתכון 1'));
    });
  });

  it('a write that timed out and lands later turns "failed" into "saved", and the summary hears of it (L1)', async () => {
    let land: () => void = () => {};
    const c = setup({ timeoutMs: 15, create: () => new Promise<void>((r) => (land = r)) });
    const saver = new BookSaver(items(1, true), c.deps);
    const heard = vi.fn();
    saver.subscribe(heard);
    await saver.start();
    expect(saver.results[0]).toMatchObject({ status: 'failed', reason: 'timeout' });
    const before = heard.mock.calls.length;
    land();
    await tick();
    expect(saver.results[0]?.status).toBe('saved');
    expect(saver.getSnapshot()).toMatchObject({ saved: 1, failed: 0 });
    expect(heard.mock.calls.length).toBeGreaterThan(before);
    saver.dispose();
    expect(c.destroyed).toEqual([]); // it holds its cover
  });

  it('N1: the first write lands after a retry whose own wait for the server also timed out: the item is saved, and the summary counts it', async () => {
    let land: () => void = () => {};
    let writes = 0;
    const c = setup({
      timeoutMs: 15,
      create: () => {
        writes++;
        return new Promise<void>((r) => (land = r));
      },
      pending: async () => true,
      confirm: async () => {
        await tick(30);
        throw new SaveTimeoutError();
      },
    });
    const saver = new BookSaver(items(1), c.deps);
    await saver.start();
    await saver.retryFailed(); // a new result object replaces the first one; the wait for the server times out too
    expect(saver.results[0]).toMatchObject({ status: 'failed', reason: 'timeout' });
    land();
    await tick();
    expect(saver.results[0]?.status).toBe('saved');
    expect(saver.getSnapshot()).toMatchObject({ saved: 1, failed: 0 });
    await saver.retryFailed(); // nothing left to retry: no second write
    expect(writes).toBe(1);
  });

  it('a write that timed out and is refused later is a refusal: it is written afresh by the next retry, and its cover goes at dispose (L2)', async () => {
    let refuse: (e: Error) => void = () => {};
    let writes = 0;
    const c = setup({
      timeoutMs: 15,
      create: () => {
        writes++;
        return writes === 1 ? new Promise<void>((_, no) => (refuse = no)) : Promise.resolve();
      },
      pending: async () => false,
    });
    const saver = new BookSaver(items(1, true), c.deps);
    await saver.start();
    expect(saver.results[0]?.reason).toBe('timeout');
    refuse(Object.assign(new Error('x'), { code: 'permission-denied' }));
    await tick();
    expect(saver.results[0]).toMatchObject({ status: 'failed', reason: 'refused' });
    await saver.retryFailed();
    expect(writes).toBe(2);
    expect(saver.results[0]?.status).toBe('saved');
  });

  it('a timed-out write that is refused later has its cover destroyed at dispose (nothing holds it)', async () => {
    let refuse: (e: Error) => void = () => {};
    const c = setup({ timeoutMs: 15, create: () => new Promise<void>((_, no) => (refuse = no)), landed: async () => false });
    const saver = new BookSaver(items(1, true), c.deps);
    await saver.start();
    saver.dispose();
    expect(c.destroyed).toEqual([]); // still unknown: it may land
    refuse(Object.assign(new Error('x'), { code: 'permission-denied' }));
    await tick(20);
    expect(c.destroyed).toEqual([`families/${FAM}/cover_מתכון 1`]);
  });

  it('a cover that finishes uploading after dispose is destroyed at once (L2)', async () => {
    const c = setup();
    c.holdCovers();
    const saver = new BookSaver(items(1, true), c.deps);
    void saver.start();
    await tick(10);
    saver.dispose();
    c.releaseCover('מתכון 1');
    await tick(10);
    expect(c.destroyed).toEqual([`families/${FAM}/cover_מתכון 1`]);
    expect(c.created).toEqual([]);
  });

  it('stopping while covers are still uploading: the covers of recipes that never started are given back', async () => {
    const c = setup();
    c.holdWrites();
    const saver = new BookSaver(items(6, true), c.deps);
    const run = saver.start();
    await tick(30);
    saver.stop();
    for (const i of items(6)) c.release(i.id);
    await tick();
    for (const i of items(6)) c.release(i.id);
    await run;
    saver.dispose();
    const saved = saver.results.filter((r) => r.status === 'saved').length;
    // every cover that was made belongs either to a saved recipe or was destroyed
    expect(c.covers.length - saved).toBe(c.destroyed.length);
  });

  it('the snapshot changes as recipes are saved, and a subscriber hears about it', async () => {
    const c = setup();
    const saver = new BookSaver(items(3), c.deps);
    const heard = vi.fn();
    const stop = saver.subscribe(heard);
    await saver.start();
    stop();
    expect(heard.mock.calls.length).toBeGreaterThanOrEqual(3);
    const calls = heard.mock.calls.length;
    await saver.start();
    expect(heard.mock.calls.length).toBe(calls);
  });
});
