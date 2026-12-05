import { describe, expect, it } from 'vitest';
import { EMPTY_CONTENT, parseRecipe, type Recipe } from '../model/recipe';
import { recentlyCooked, type CookedEntry } from './recentlyCooked';

// UX B3: "בישלנו לאחרונה": the most recent "הכנתי את זה" date per recipe, newest first, up to 8.
let n = 0;
function recipe(title: string, extra: Record<string, unknown> = {}): Recipe {
  n += 1;
  return parseRecipe(`rCook${String(n).padStart(2, '0')}${'x'.repeat(12)}`, { ...EMPTY_CONTENT, title, version: 1, ...extra });
}
const entry = (r: Recipe, date: string, createdAt: Date | null = null): CookedEntry => ({ recipeId: r.id, date, createdAt });
const titles = (rs: Recipe[]) => rs.map((r) => r.title);

const chamin = recipe('חמין של שבת');
const kugel = recipe('קוגל תפוחי אדמה');
const soup = recipe('מרק עוף של סבתא');
const cake = recipe('Chocolate cake של נורית');
const trashed = recipe('מתכון שנמחק', { deletedAt: { toDate: () => new Date() } });

describe('recentlyCooked', () => {
  it('orders by the most recent date, newest first', () => {
    const list = recentlyCooked([chamin, kugel, soup], [entry(kugel, '2026-11-02'), entry(soup, '2026-11-12'), entry(chamin, '2026-10-20')]);
    expect(titles(list)).toEqual(['מרק עוף של סבתא', 'קוגל תפוחי אדמה', 'חמין של שבת']);
  });
  it('a recipe cooked several times appears once, by its latest date', () => {
    const list = recentlyCooked([chamin, kugel], [entry(chamin, '2026-09-01'), entry(kugel, '2026-10-01'), entry(chamin, '2026-11-01'), entry(chamin, '2026-08-01')]);
    expect(titles(list)).toEqual(['חמין של שבת', 'קוגל תפוחי אדמה']);
  });
  it('ties on the date go to the entry written last; an entry whose server time is not back yet counts as the newest', () => {
    const list = recentlyCooked(
      [chamin, kugel, soup],
      [entry(chamin, '2026-11-12', new Date('2026-11-12T08:00:00Z')), entry(kugel, '2026-11-12', new Date('2026-11-12T19:00:00Z')), entry(soup, '2026-11-12', null)],
    );
    expect(titles(list)).toEqual(['מרק עוף של סבתא', 'קוגל תפוחי אדמה', 'חמין של שבת']);
  });
  it('a full tie is stable (by recipe id), whatever the order of the input', () => {
    const a = recentlyCooked([chamin, kugel], [entry(chamin, '2026-11-12'), entry(kugel, '2026-11-12')]);
    const b = recentlyCooked([kugel, chamin], [entry(kugel, '2026-11-12'), entry(chamin, '2026-11-12')]);
    expect(titles(a)).toEqual(titles(b));
  });
  it('shows at most 8 by default, and `max` changes it', () => {
    const many = Array.from({ length: 11 }, (_, i) => recipe(`מתכון מספר ${i + 1}`));
    const entries = many.map((r, i) => entry(r, `2026-10-${String(i + 10).padStart(2, '0')}`));
    const list = recentlyCooked(many, entries);
    expect(list).toHaveLength(8);
    expect(list[0]?.title).toBe('מתכון מספר 11');
    expect(list[7]?.title).toBe('מתכון מספר 4');
    expect(recentlyCooked(many, entries, 3)).toHaveLength(3);
  });
  it('ignores trashed recipes, entries of recipes that no longer exist, and entries with a broken date', () => {
    const list = recentlyCooked([chamin, trashed], [entry(trashed, '2026-11-13'), { recipeId: 'rDeletedLongAgo00000', date: '2026-11-13', createdAt: null }, entry(chamin, '2026-11-01'), entry(kugel, '')]);
    expect(titles(list)).toEqual(['חמין של שבת']);
  });
  it('is empty with no entries, and for empty input', () => {
    expect(recentlyCooked([chamin, kugel], [])).toEqual([]);
    expect(recentlyCooked([], [entry(chamin, '2026-11-01')])).toEqual([]);
  });
  it('handles mixed Hebrew and English titles', () => {
    expect(titles(recentlyCooked([cake, chamin], [entry(cake, '2026-11-03'), entry(chamin, '2026-11-02')]))).toEqual(['Chocolate cake של נורית', 'חמין של שבת']);
  });
});
