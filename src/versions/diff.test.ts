import { describe, expect, it } from 'vitest';
import type { OptionItem } from '../model/options';
import { EMPTY_CONTENT, parseRecipe, type Recipe } from '../model/recipe';
import { contentForVersion, diffLines, ingredientLines, stepLines, versionGroup, versionName } from './diff';

const unit = (id: string, label: string): OptionItem => ({ id, label, normLabel: label, order: 0, systemKey: null, archived: false });
const UNITS = [unit('uCup8Hq2LmZ0aTqXy1', 'כוס'), unit('uGram7hNc4Ye2UbQ56', 'גרם')];

function recipe(id: string, extra: Record<string, unknown> = {}): Recipe {
  return parseRecipe(id, { ...EMPTY_CONTENT, title: 'עוגת גבינה של סבתא', version: 1, schemaVersion: 2, ...extra });
}

describe('diffLines: side-by-side rows', () => {
  it('equal lists are all "same"', () => {
    expect(diffLines(['קמח', 'סוכר'], ['קמח', 'סוכר'])).toEqual([
      { kind: 'same', left: 'קמח', right: 'קמח' },
      { kind: 'same', left: 'סוכר', right: 'סוכר' },
    ]);
  });
  it('a replaced line in the middle is one "changed" row', () => {
    expect(diffLines(['קמח', '2 כוסות סוכר', 'ביצים'], ['קמח', 'חצי כוס סילאן', 'ביצים'])).toEqual([
      { kind: 'same', left: 'קמח', right: 'קמח' },
      { kind: 'changed', left: '2 כוסות סוכר', right: 'חצי כוס סילאן' },
      { kind: 'same', left: 'ביצים', right: 'ביצים' },
    ]);
  });
  it('added and removed lines keep an empty cell on the other side', () => {
    expect(diffLines(['קמח', 'מלח'], ['קמח', 'מלח', 'וניל'])).toEqual([
      { kind: 'same', left: 'קמח', right: 'קמח' },
      { kind: 'same', left: 'מלח', right: 'מלח' },
      { kind: 'added', left: null, right: 'וניל' },
    ]);
    expect(diffLines(['חמאה', 'קמח'], ['קמח'])).toEqual([
      { kind: 'removed', left: 'חמאה', right: null },
      { kind: 'same', left: 'קמח', right: 'קמח' },
    ]);
  });
  it('ignores spacing differences, and handles empty input', () => {
    expect(diffLines(['  קמח   לבן '], ['קמח לבן'])[0]?.kind).toBe('same');
    expect(diffLines([], [])).toEqual([]);
    expect(diffLines([], ['ביצה'])).toEqual([{ kind: 'added', left: null, right: 'ביצה' }]);
  });
  it('stays fast and correct on 100 long lines', () => {
    const a = Array.from({ length: 100 }, (_, i) => `שורה ארוכה מאוד מספר ${i} ${'א'.repeat(200)}`);
    const b = [...a.slice(0, 50), 'שורה חדשה', ...a.slice(51)];
    const rows = diffLines(a, b);
    expect(rows).toHaveLength(100);
    expect(rows.filter((r) => r.kind !== 'same')).toEqual([{ kind: 'changed', left: a[50], right: 'שורה חדשה' }]);
  });
});

describe('lines of a recipe', () => {
  it('ingredients read as amount, unit label, name and note, with group titles', () => {
    const r = recipe('rA1', {
      ingredientGroups: [
        { id: 'g1', title: 'לבצק', items: [{ id: 'i1', qty: 1.5, unitId: 'uCup8Hq2LmZ0aTqXy1', name: 'קמח', note: 'מנופה' }] },
        { id: 'g2', title: '', items: [{ id: 'i2', qty: null, unitId: null, name: 'מלח', note: '' }, { id: 'i3', qty: 200, unitId: 'uGram7hNc4Ye2UbQ56', name: 'חמאה', note: '' }] },
      ],
    });
    expect(ingredientLines(r, UNITS)).toEqual(['לבצק:', '1½ כוס קמח (מנופה)', 'מלח', '200 גרם חמאה']);
  });
  it('steps are numbered texts', () => {
    const r = recipe('rA2', { steps: [{ id: 's1', text: 'מערבבים', timerSec: null, imageId: null }, { id: 's2', text: '  אופים 40 דקות ', timerSec: 2400, imageId: null }] });
    expect(stepLines(r)).toEqual(['1. מערבבים', '2. אופים 40 דקות']);
  });
});

describe('a version group', () => {
  const root = recipe('rRoot000000000000001', { title: 'עוגת גבינה של סבתא' });
  const mom = recipe('rMom0000000000000001', { title: 'עוגת גבינה בלי סוכר', parentRecipeId: root.id, versionLabel: 'הגרסה של אמא' });
  const vegan = recipe('rVegan00000000000001', { title: 'עוגת גבינה טבעונית', parentRecipeId: root.id });
  const trashed = recipe('rTrash00000000000001', { title: 'ישנה', parentRecipeId: root.id, deletedAt: { toDate: () => new Date() } });
  const other = recipe('rOther00000000000001', { title: 'חלה' });
  const all = [other, vegan, root, trashed, mom];

  it('is the original and its versions, original first, without the trash', () => {
    expect(versionGroup(root, all).map((r) => r.id)).toEqual([root.id, vegan.id, mom.id].sort((a, b) => (a === root.id ? -1 : b === root.id ? 1 : 0)));
    expect(versionGroup(mom, all)[0]?.id).toBe(root.id);
    expect(versionGroup(mom, all)).toHaveLength(3);
  });
  it('is empty for a recipe with no versions', () => {
    expect(versionGroup(other, all)).toEqual([]);
  });
  it('a version whose original is in the trash still groups with its siblings', () => {
    const lonely = versionGroup(mom, [mom, vegan, { ...root, deletedAt: new Date() }]);
    expect(lonely.map((r) => r.id).sort()).toEqual([mom.id, vegan.id].sort());
  });
  it('names a version by its label, else its title', () => {
    expect(versionName(mom)).toBe('הגרסה של אמא');
    expect(versionName(vegan)).toBe('עוגת גבינה טבעונית');
  });
});

describe('content for a new version', () => {
  it('copies the recipe without photos (Phase 6 decision: photos are never shared)', () => {
    const r = recipe('rPhotos0000000000001', {
      coverImageId: 'families/fA/cover1',
      originalScanIds: ['families/fA/scan1'],
      steps: [{ id: 's1', text: 'אופים', timerSec: null, imageId: 'families/fA/step1' }],
      story: 'סבתא אפתה בשבועות',
    });
    const c = contentForVersion(r);
    expect(c.coverImageId).toBeNull();
    expect(c.originalScanIds).toEqual([]);
    expect(c.steps[0]?.imageId).toBeNull();
    expect(c.story).toBe('סבתא אפתה בשבועות');
    expect(c.title).toBe('עוגת גבינה של סבתא');
  });
});
