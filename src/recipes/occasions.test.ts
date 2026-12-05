import { describe, expect, it } from 'vitest';
import { EMPTY_CONTENT, parseRecipe, type Recipe, type RecipeContent } from '../model/recipe';
import type { OptionItem } from '../model/options';
import { occasionHeadline, recipesForHoliday, shabbatMenu } from './occasions';

const item = (id: string, label: string, systemKey: string): OptionItem => ({ id, label, normLabel: label, order: 1, systemKey, archived: false });
// Labels renamed by the family on purpose: matching must use systemKey.
const OCC = [
  item('oHan1aaaaaaaaaaaaaaa', 'חג האורים 🕎', 'hanukkah'),
  item('oPes1aaaaaaaaaaaaaaa', 'פֶּסַח', 'passover'),
  item('oYkP1aaaaaaaaaaaaaaa', 'לפני הצום', 'yom-kippur-pre'),
  item('oYkB1aaaaaaaaaaaaaaa', 'אחרי הצום', 'yom-kippur-break'),
  item('oShE1aaaaaaaaaaaaaaa', 'ליל שישי', 'shabbat-eve'),
  item('oShL1aaaaaaaaaaaaaaa', 'חמין', 'shabbat-lunch'),
];
let n = 0;
const r = (c: Partial<RecipeContent>, extra: Record<string, unknown> = {}): Recipe => {
  n += 1;
  return parseRecipe(`r${n}aaaaaaaaaaaaaaaaaa`, { ...EMPTY_CONTENT, title: `מתכון ${n}`, ...c, ...extra });
};

describe('occasionHeadline', () => {
  it('says today, tomorrow, in two days and in N days', () => {
    expect(occasionHeadline({ key: 'hanukkah', daysUntil: 5, ongoing: false })).toBe('חנוכה בעוד 5 ימים');
    expect(occasionHeadline({ key: 'hanukkah', daysUntil: 1, ongoing: false })).toBe('חנוכה מחר');
    expect(occasionHeadline({ key: 'purim', daysUntil: 2, ongoing: false })).toBe('פורים בעוד יומיים');
    expect(occasionHeadline({ key: 'passover', daysUntil: 0, ongoing: true })).toBe('פסח היום');
  });
});

describe('recipesForHoliday', () => {
  const latkes = r({ title: 'לביבות', occasionIds: ['oHan1aaaaaaaaaaaaaaa'] });
  const trashedSufganiyot = r({ title: 'סופגניות', occasionIds: ['oHan1aaaaaaaaaaaaaaa'] }, { deletedAt: { toDate: () => new Date() } });
  const kreplach = r({ title: 'קרפלך', occasionIds: ['oYkP1aaaaaaaaaaaaaaa'] });
  const dates = r({ title: 'תמרים', occasionIds: ['oYkB1aaaaaaaaaaaaaaa'] });
  const rice = r({ title: 'אורז', passover: 'containsKitniyot' });
  const chraime = r({ title: 'חריימה', passover: 'kosherForPassover' });
  const all = [latkes, trashedSufganiyot, kreplach, dates, rice, chraime];
  it('finds by systemKey, ignores the trash', () => {
    expect(recipesForHoliday(all, 'hanukkah', OCC, false).map((x) => x.title)).toEqual(['לביבות']);
  });
  it('Yom Kippur covers both the pre-fast meal and breaking the fast', () => {
    expect(recipesForHoliday(all, 'yom-kippur', OCC, false).map((x) => x.title)).toEqual(['קרפלך', 'תמרים']);
  });
  it('Passover follows the family kitniyot setting', () => {
    expect(recipesForHoliday(all, 'passover', OCC, false).map((x) => x.title)).toEqual(['חריימה']);
    expect(recipesForHoliday(all, 'passover', OCC, true).map((x) => x.title)).toEqual(['אורז', 'חריימה']);
  });
  it('is empty when the family has no item for the holiday', () => {
    expect(recipesForHoliday(all, 'shavuot', OCC, false)).toEqual([]);
    expect(recipesForHoliday(all, 'hanukkah', [], false)).toEqual([]);
  });
});

describe('shabbatMenu', () => {
  it('groups by meal and collects plata dishes', () => {
    const challah = r({ title: 'חלה', occasionIds: ['oShE1aaaaaaaaaaaaaaa'] });
    const hamin = r({ title: 'חמין', occasionIds: ['oShL1aaaaaaaaaaaaaaa'], shabbatKeepWarm: true });
    const m = shabbatMenu([challah, hamin], OCC);
    expect(m['shabbat-eve'].map((x) => x.title)).toEqual(['חלה']);
    expect(m['shabbat-lunch'].map((x) => x.title)).toEqual(['חמין']);
    expect(m['shabbat-third-meal']).toEqual([]);
    expect(m['keep-warm'].map((x) => x.title)).toEqual(['חמין']);
  });
});
