import { describe, expect, it } from 'vitest';
import { INGREDIENTS } from '../model/ingredients';
import { lookupIngredient } from '../model/diet';
import {
  DENSITY_G_PER_CUP,
  cupsToGrams,
  densityForName,
  gramsToCups,
  gramsToVolume,
  volumeToGrams,
} from './density';

const g = (id: string): number => {
  const v = DENSITY_G_PER_CUP[id];
  if (v === undefined) throw new Error(`missing density for ${id}`);
  return v;
};

describe('DENSITY_G_PER_CUP table', () => {
  const ids = Object.keys(DENSITY_G_PER_CUP);

  it('has at least 40 entries', () => {
    expect(ids.length).toBeGreaterThanOrEqual(40);
  });

  it('is keyed only by ingredient dictionary ids', () => {
    const known = new Set(INGREDIENTS.map((i) => i.id));
    const unknown = ids.filter((id) => !known.has(id));
    expect(unknown).toEqual([]);
  });

  it('has positive, finite, plausible values per 240 ml cup', () => {
    for (const id of ids) {
      const v = g(id);
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThan(40);
      expect(v).toBeLessThan(400);
    }
  });

  it('resolves each id back through the first Hebrew name of its dictionary entry', () => {
    for (const id of ids) {
      const entry = INGREDIENTS.find((i) => i.id === id);
      const name = entry?.he[0] ?? '';
      expect(name, id).not.toBe('');
      expect(lookupIngredient(name)?.id, `${id} via "${name}"`).toBe(id);
    }
  });

  it('matches the reference values from the brief', () => {
    expect(g('flour')).toBe(140);
    expect(g('sugar')).toBe(200);
    expect(g('brown-sugar')).toBe(220);
    expect(g('powdered-sugar')).toBe(120);
    expect(g('butter')).toBe(227);
    expect(g('oil')).toBe(216);
    expect(g('water')).toBe(240);
    expect(g('honey')).toBe(340);
    expect(g('rice')).toBe(190);
    expect(g('oats')).toBe(90);
    expect(g('cocoa')).toBe(100);
    expect(g('semolina')).toBe(170);
    expect(g('almond-flour')).toBe(100);
  });

  it('keeps the physical ordering of well-known ingredients', () => {
    expect(g('powdered-sugar')).toBeLessThan(g('flour'));
    expect(g('flour')).toBeLessThan(g('sugar'));
    expect(g('sugar')).toBeLessThan(g('brown-sugar'));
    expect(g('oil')).toBeLessThan(g('water'));
    expect(g('water')).toBeLessThan(g('honey'));
    expect(g('oats')).toBeLessThan(g('flour'));
    expect(g('milk')).toBeGreaterThanOrEqual(240);
    expect(g('milk')).toBeLessThanOrEqual(250);
  });
});

describe('densityForName', () => {
  it('finds plain Hebrew names', () => {
    expect(densityForName('קמח')).toEqual({ id: 'flour', gPerCup: 140 });
    expect(densityForName('סוכר')).toEqual({ id: 'sugar', gPerCup: 200 });
    expect(densityForName('סוכר חום')).toEqual({ id: 'brown-sugar', gPerCup: 220 });
    expect(densityForName('אבקת סוכר')).toEqual({ id: 'powdered-sugar', gPerCup: 120 });
    expect(densityForName('דבש')).toEqual({ id: 'honey', gPerCup: 340 });
    expect(densityForName('מים')).toEqual({ id: 'water', gPerCup: 240 });
    expect(densityForName('סולת')).toEqual({ id: 'semolina', gPerCup: 170 });
    expect(densityForName('שיבולת שועל')).toEqual({ id: 'oats', gPerCup: 90 });
    expect(densityForName('קקאו')).toEqual({ id: 'cocoa', gPerCup: 100 });
  });

  it('ignores niqqud', () => {
    expect(densityForName('חֶמְאָה')?.id).toBe('butter');
    expect(densityForName('שֶׁמֶן זַיִת')?.id).toBe('olive-oil');
  });

  it('finds the ingredient inside a longer line', () => {
    expect(densityForName('2 כוסות קמח לבן מנופה')?.id).toBe('flour');
    expect(densityForName('שמן זית כתית מעולה')?.id).toBe('olive-oil');
    expect(densityForName('קמח שקדים')?.id).toBe('almond-flour');
    expect(densityForName('חמאת בוטנים')?.id).toBe('peanut-butter');
  });

  it('works with English names', () => {
    expect(densityForName('all purpose flour')?.id).toBe('flour');
    expect(densityForName('Tahini')?.id).toBe('tahini');
  });

  it('returns null for ingredients without a density', () => {
    expect(densityForName('ביצים')).toBeNull();
    expect(densityForName('עוף')).toBeNull();
    expect(densityForName('xyzzy')).toBeNull();
  });

  it('returns null for blank and punctuation-only input', () => {
    expect(densityForName('')).toBeNull();
    expect(densityForName('   ')).toBeNull();
    expect(densityForName('---')).toBeNull();
  });

  it('refuses forms whose density differs from the dry entry', () => {
    expect(densityForName('אורז מבושל')).toBeNull();
    expect(densityForName('עדשים מבושלות')).toBeNull();
    expect(densityForName('cooked rice')).toBeNull();
    expect(densityForName('מי קוקוס')).toBeNull();
    expect(densityForName('קוביות קרח')).toBeNull();
    expect(densityForName('מרציפן')).toBeNull();
  });

  it('survives very long input', () => {
    const long = `${'מלא '.repeat(2000)}קמח`;
    expect(densityForName(long)?.id).toBe('flour');
  });
});

describe('cup and gram conversions', () => {
  it('converts cups to grams and back', () => {
    expect(cupsToGrams(2, 140)).toBe(280);
    expect(gramsToCups(280, 140)).toBe(2);
    expect(cupsToGrams(0, 140)).toBe(0);
    expect(gramsToCups(0, 140)).toBe(0);
    expect(gramsToCups(cupsToGrams(1.75, 227), 227)).toBeCloseTo(1.75, 10);
  });

  it('returns NaN for a missing or invalid density', () => {
    expect(gramsToCups(100, 0)).toBeNaN();
    expect(gramsToCups(100, -5)).toBeNaN();
    expect(gramsToCups(100, Number.NaN)).toBeNaN();
    expect(cupsToGrams(1, 0)).toBeNaN();
    expect(cupsToGrams(1, Number.NaN)).toBeNaN();
  });

  it('passes NaN and negative amounts through', () => {
    expect(cupsToGrams(Number.NaN, 140)).toBeNaN();
    expect(cupsToGrams(-1, 140)).toBe(-140);
  });

  it('handles huge amounts', () => {
    expect(cupsToGrams(1e12, 140)).toBe(1.4e14);
  });
});

describe('volumeToGrams and gramsToVolume', () => {
  it('converts any volume key', () => {
    expect(volumeToGrams(1, 'cup', 140)).toBe(140);
    expect(volumeToGrams(240, 'ml', 140)).toBe(140);
    expect(volumeToGrams(1, 'tbsp', 200)).toBe(12.5);
    expect(volumeToGrams(3, 'tsp', 200)).toBe(12.5);
    expect(volumeToGrams(1, 'l', 240)).toBeCloseTo(1000, 6);
  });

  it('converts grams to a chosen volume key', () => {
    expect(gramsToVolume(12.5, 'tbsp', 200)).toBe(1);
    expect(gramsToVolume(140, 'cup', 140)).toBe(1);
    expect(gramsToVolume(70, 'ml', 140)).toBe(120);
  });

  it('round-trips', () => {
    for (const key of ['cup', 'tbsp', 'tsp', 'ml', 'l'] as const) {
      expect(gramsToVolume(volumeToGrams(3.3, key, 227), key, 227)).toBeCloseTo(3.3, 9);
    }
  });

  it('returns NaN for invalid density', () => {
    expect(volumeToGrams(1, 'cup', 0)).toBeNaN();
    expect(gramsToVolume(100, 'cup', 0)).toBeNaN();
    expect(gramsToVolume(100, 'ml', Number.NaN)).toBeNaN();
  });
});
