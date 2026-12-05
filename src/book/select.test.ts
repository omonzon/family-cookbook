import { describe, expect, it } from 'vitest';
import type { OptionItem } from '../model/options';
import { EMPTY_CONTENT, parseRecipe, type Recipe } from '../model/recipe';
import { bookCoverCandidates, selectBookRecipes } from './select';

const opt = (id: string, label: string, order: number): OptionItem => ({ id, label, normLabel: label, order, systemKey: null, archived: false });
const COURSES = [opt('cMain0000000000000001', 'עיקריות', 2000), opt('cSoup0000000000000001', 'מרקים', 1000), opt('cDessert00000000000001', 'קינוחים', 3000)];
const r = (id: string, title: string, extra: Record<string, unknown> = {}): Recipe => parseRecipe(id, { ...EMPTY_CONTENT, title, version: 1, schemaVersion: 2, ...extra });

const kubbe = r('rKubbe', 'קובה סלק', { courseIds: ['cSoup0000000000000001'], occasionIds: ['oShabbat'] });
const chamin = r('rChamin', 'חמין', { courseIds: ['cMain0000000000000001'], occasionIds: ['oShabbat'], coverImageId: 'families/fA/cover1' });
const cake = r('rCake', 'עוגת שוקולד', { courseIds: ['cDessert00000000000001'], coverImageId: 'families/fA/cover2' });
const loose = r('rLoose', 'אורז של סבתא');
const trashed = r('rTrash', 'ישנה', { courseIds: ['cSoup0000000000000001'], deletedAt: { toDate: () => new Date() } });
const ALL = [cake, loose, trashed, chamin, kubbe];

describe('choosing the recipes for the printed book', () => {
  it('everything but the trash, by course order then title; recipes with no course last', () => {
    expect(selectBookRecipes(ALL, COURSES, { courseIds: [], occasionIds: [], favoritesOnly: false }, []).map((x) => x.id)).toEqual(['rKubbe', 'rChamin', 'rCake', 'rLoose']);
  });
  it('filters by course and occasion (any of each, both axes together)', () => {
    expect(selectBookRecipes(ALL, COURSES, { courseIds: ['cSoup0000000000000001', 'cMain0000000000000001'], occasionIds: [], favoritesOnly: false }, []).map((x) => x.id)).toEqual(['rKubbe', 'rChamin']);
    expect(selectBookRecipes(ALL, COURSES, { courseIds: ['cMain0000000000000001'], occasionIds: ['oShabbat'], favoritesOnly: false }, []).map((x) => x.id)).toEqual(['rChamin']);
    expect(selectBookRecipes(ALL, COURSES, { courseIds: [], occasionIds: ['oShabbat'], favoritesOnly: false }, []).map((x) => x.id)).toEqual(['rKubbe', 'rChamin']);
  });
  it('only my favourites', () => {
    expect(selectBookRecipes(ALL, COURSES, { courseIds: [], occasionIds: [], favoritesOnly: true }, ['rCake', 'rTrash']).map((x) => x.id)).toEqual(['rCake']);
    expect(selectBookRecipes(ALL, COURSES, { courseIds: [], occasionIds: [], favoritesOnly: true }, [])).toEqual([]);
  });
  it('offers the selected recipes that have a cover photo for the book cover', () => {
    expect(bookCoverCandidates([kubbe, chamin, cake]).map((x) => x.id)).toEqual(['rChamin', 'rCake']);
  });
});
