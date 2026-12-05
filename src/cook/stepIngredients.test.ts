import { describe, expect, it } from 'vitest';
import type { OptionItem } from '../model/options';
import type { IngredientGroup } from '../model/recipe';
import { matchStepIngredients } from './stepIngredients';

const UNITS: OptionItem[] = [
  { id: 'u-cup', label: 'כוסות', normLabel: 'כוסות', order: 1, systemKey: 'cup', archived: false },
  { id: 'u-tbsp', label: 'כפות', normLabel: 'כפות', order: 2, systemKey: 'tbsp', archived: false },
  { id: 'u-g', label: 'גרם', normLabel: 'גרם', order: 3, systemKey: 'g', archived: false },
  { id: 'u-piece', label: 'יחידות', normLabel: 'יחידות', order: 4, systemKey: 'piece', archived: false },
  { id: 'u-pinch', label: 'קורט', normLabel: 'קורט', order: 5, systemKey: null, archived: false },
];

const GROUPS: IngredientGroup[] = [
  {
    id: 'g1',
    title: 'לבלילה',
    items: [
      { id: 'i-flour', qty: 2, unitId: 'u-cup', name: 'קמח', note: '' },
      { id: 'i-sugar', qty: 100, unitId: 'u-g', name: 'סוכר', note: '' },
      { id: 'i-eggs', qty: 3, unitId: 'u-piece', name: 'ביצים', note: '' },
      { id: 'i-milk', qty: 1, unitId: 'u-cup', name: 'חלב', note: '' },
      { id: 'i-olive', qty: 2, unitId: 'u-tbsp', name: 'שמן זית', note: '' },
      { id: 'i-salt', qty: null, unitId: 'u-pinch', name: 'מלח', note: '' },
      { id: 'i-tea', qty: 1, unitId: 'u-cup', name: 'תה', note: '' },
      { id: 'i-short', qty: 1, unitId: 'u-cup', name: 'א', note: '' },
    ],
  },
];

describe('matchStepIngredients', () => {
  it('matches Hebrew ingredients with common prefixes like ה, ל, ב, ו', () => {
    const res = matchStepIngredients(
      'מנפים את הקמח, מוסיפים לסוכר וטורפים עם הביצים ובסוף מזלפים שמן זית.',
      GROUPS,
      1,
      UNITS,
    );

    expect(res).toEqual([
      { id: 'i-flour', name: 'קמח', formattedQty: '2 כוסות' },
      { id: 'i-sugar', name: 'סוכר', formattedQty: '100 גרם' },
      { id: 'i-eggs', name: 'ביצים', formattedQty: '3' },
      { id: 'i-olive', name: 'שמן זית', formattedQty: '2 כפות' },
    ]);
  });

  it('scales quantities by factor and formats fractions with niceQty', () => {
    const res = matchStepIngredients('מערבבים קמח, סוכר וחלב בקערה', GROUPS, 0.5, UNITS);

    expect(res).toEqual([
      { id: 'i-flour', name: 'קמח', formattedQty: '1 כוסות' },
      { id: 'i-sugar', name: 'סוכר', formattedQty: '50 גרם' },
      { id: 'i-milk', name: 'חלב', formattedQty: '½ כוסות' },
    ]);

    const doubled = matchStepIngredients('מוסיפים ביצים ולסוכר', GROUPS, 2, UNITS);
    expect(doubled).toEqual([
      { id: 'i-sugar', name: 'סוכר', formattedQty: '200 גרם' },
      { id: 'i-eggs', name: 'ביצים', formattedQty: '6' },
    ]);
  });

  it('matches multi-word ingredients by significant word >= 3 chars and handles null qty', () => {
    const res = matchStepIngredients('מתבלים במלח ומברישים זית מעל', GROUPS, 1, UNITS);

    expect(res).toEqual([
      { id: 'i-olive', name: 'שמן זית', formattedQty: '2 כפות' },
      { id: 'i-salt', name: 'מלח', formattedQty: 'קורט' },
    ]);
  });

  it('ignores names shorter than 2 chars and avoids false substring matches', () => {
    const res = matchStepIngredients('מקציפים חלבונים בשיטה איטית א', GROUPS, 1, UNITS);
    expect(res).toEqual([]);

    const withTea = matchStepIngredients('חולטים תה רותח', GROUPS, 1, UNITS);
    expect(withTea).toEqual([{ id: 'i-tea', name: 'תה', formattedQty: '1 כוסות' }]);
  });

  it('deduplicates matches and caps at 8 badges per step', () => {
    const manyGroups: IngredientGroup[] = [
      {
        id: 'g1',
        title: '',
        items: Array.from({ length: 12 }, (_, idx) => ({
          id: `item-${idx}`,
          qty: idx + 1,
          unitId: 'u-g',
          name: `מרכיב${String.fromCharCode(0x05d0 + idx)}`,
          note: '',
        })),
      },
      {
        id: 'g2',
        title: 'כפילות',
        items: [{ id: 'dup-0', qty: 1, unitId: 'u-g', name: 'מרכיבא', note: '' }],
      },
    ];

    const stepText = manyGroups[0]?.items.map((i) => i.name).join(' ') ?? '';
    const res = matchStepIngredients(stepText, manyGroups, 1, UNITS);
    expect(res).toHaveLength(8);
    expect(res.filter((b) => b.name === 'מרכיבא')).toHaveLength(1);
  });
});
