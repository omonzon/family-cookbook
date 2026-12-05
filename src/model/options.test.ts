import { describe, expect, it } from 'vitest';
import { LIST_IDS, SEED, checkLabel, findBySystemKey, orderAt, seedItems, sortItems, type OptionItem } from './options';
import { labelKey } from './normalize';

const item = (id: string, label: string, order: number, systemKey: string | null = null, archived = false): OptionItem => ({
  id,
  label,
  normLabel: labelKey(label),
  order,
  systemKey,
  archived,
});

describe('seed lists (PLAN.md §13א)', () => {
  it('has the right number of starting values per list', () => {
    expect(SEED.course).toHaveLength(15); // 14 + other
    expect(SEED.mainIngredient).toHaveLength(11);
    expect(SEED.cuisine).toHaveLength(15);
    expect(SEED.diet).toHaveLength(6);
    expect(SEED.occasion).toHaveLength(15);
    expect(SEED.unit.length).toBeGreaterThanOrEqual(12);
  });
  it('has no duplicate labels after normalisation, and labels fit 40 chars', () => {
    for (const id of LIST_IDS) {
      const keys = seedItems(id).map((s) => s.normLabel);
      expect(new Set(keys).size, id).toBe(keys.length);
      for (const s of SEED[id]) expect(s.label.length).toBeLessThanOrEqual(40);
    }
  });
  it('gives code-relevant items unique, valid system keys', () => {
    for (const id of LIST_IDS) {
      const keys = SEED[id].flatMap((s) => (s.systemKey ? [s.systemKey] : []));
      expect(new Set(keys).size).toBe(keys.length);
      for (const k of keys) expect(k).toMatch(/^[a-z][a-z0-9-]{0,39}$/);
    }
    expect(SEED.diet.map((s) => s.systemKey)).toEqual(expect.arrayContaining(['vegan', 'vegetarian']));
    expect(SEED.occasion.map((s) => s.systemKey)).toEqual(expect.arrayContaining(['shabbat-eve', 'shabbat-lunch', 'passover', 'purim', 'hanukkah']));
    for (const id of ['course', 'mainIngredient', 'cuisine'] as const) {
      expect(SEED[id].filter((s) => s.systemKey === 'other')).toHaveLength(1);
    }
    expect(SEED.unit.every((s) => s.systemKey)).toBe(true);
  });
  it('seeds ascending order values', () => {
    const orders = seedItems('course').map((s) => s.order);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
  });
});

describe('finding items', () => {
  it('finds by systemKey even after the family renamed the label', () => {
    const items = [item('o_Zq81LmP0aa', 'וגן 🌱', 1000, 'vegan'), item('o_Kd73NbV1bb', 'צמחוני', 2000, 'vegetarian')];
    expect(findBySystemKey(items, 'vegan')?.id).toBe('o_Zq81LmP0aa');
    expect(findBySystemKey(items, 'other')).toBeUndefined();
  });
  it('sorts by order, then label', () => {
    const items = [item('b', 'בננה', 2000), item('a', 'אגס', 2000), item('c', 'גזר', 1000)];
    expect(sortItems(items).map((i) => i.id)).toEqual(['c', 'a', 'b']);
  });
});

describe('checkLabel', () => {
  const items = [item('o_1', 'מרקים', 1000), item('o_2', 'עוגות', 2000, null, true)];
  it('blocks duplicates after normalisation (plural, niqqud), including archived ones', () => {
    expect(checkLabel(items, 'מרק')?.problem).toBe('duplicate');
    expect(checkLabel(items, ' מָרָק ')?.clash?.id).toBe('o_1');
    expect(checkLabel(items, 'עוגה')?.clash?.id).toBe('o_2');
  });
  it('lets an item keep (or re-point) its own label', () => {
    expect(checkLabel(items, 'מרק', 'o_1')).toBeNull();
  });
  it('rejects empty, punctuation-only and over-long labels', () => {
    expect(checkLabel(items, '')?.problem).toBe('empty');
    expect(checkLabel(items, ' ״ ')?.problem).toBe('empty');
    expect(checkLabel(items, 'א'.repeat(41))?.problem).toBe('too-long');
    expect(checkLabel(items, 'א'.repeat(40))).toBeNull();
  });
});

describe('orderAt', () => {
  const sorted = [{ order: 1000 }, { order: 2000 }, { order: 3000 }];
  it('places between neighbours, at the start and at the end', () => {
    expect(orderAt(sorted, 1)).toBe(1500);
    expect(orderAt(sorted, 0)).toBe(0);
    expect(orderAt(sorted, 3)).toBe(4000);
    expect(orderAt([], 0)).toBe(1000);
  });
  it('asks for a renumber when there is no room left', () => {
    expect(orderAt([{ order: 1 }, { order: 1 + 1e-9 }], 1)).toBeNull();
  });
});
