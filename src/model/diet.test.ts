import { describe, expect, it } from 'vitest';
import { KASHRUT_WARNING_TEXT, kashrutWarnings, lookupIngredient, suggestDiet } from './diet';
import type { DietSuggestion, KashrutWarning } from './diet';

const idOf = (name: string) => lookupIngredient(name)?.id ?? null;

describe('lookupIngredient', () => {
  it('finds plain Hebrew names', () => {
    expect(idOf('ביצים')).toBe('egg');
    expect(idOf('חמאה')).toBe('butter');
    expect(lookupIngredient('עוף')?.animal).toBe('meat');
  });

  it('ignores niqqud and final-letter differences', () => {
    expect(idOf('בֵּיצָה')).toBe('egg');
    expect(idOf('חֶמְאָה')).toBe('butter');
    expect(idOf('חֲזֵה עוֹף ללא עור')).toBe('chicken-breast');
  });

  it('finds the ingredient inside a name with quantities and adjectives', () => {
    expect(idOf('2 ביצים גדולות')).toBe('egg');
    expect(idOf('1/2 כוס חלב 3%')).toBe('milk');
    expect(idOf('250 גרם חמאה רכה, קרה')).toBe('butter');
    expect(idOf('ביצים (L), בטמפרטורת החדר')).toBe('egg');
  });

  it('matches English, case-insensitively', () => {
    expect(idOf('Coconut milk')).toBe('coconut-milk');
    expect(idOf('COCONUT MILK')).toBe('coconut-milk');
    expect(idOf('2 Eggs')).toBe('egg');
    expect(idOf('Unsalted BUTTER, softened')).toBe('butter');
  });

  it('matches mixed Hebrew and English names', () => {
    expect(idOf('2 cups חלב')).toBe('milk');
    expect(idOf('eggs ביצים')).toBe('egg');
  });

  it('prefers the longest form, so look-alikes are not mistaken for animal products', () => {
    expect(lookupIngredient('חלב קוקוס')).toMatchObject({ id: 'coconut-milk', animal: 'none' });
    expect(lookupIngredient('חמאת בוטנים')).toMatchObject({ id: 'peanut-butter', animal: 'none' });
    expect(lookupIngredient('חלב סויה')?.animal).toBe('none');
    expect(lookupIngredient('דבש תמרים')).toMatchObject({ id: 'silan', animal: 'none' });
    expect(lookupIngredient('שמן זית')?.id).toBe('olive-oil');
    expect(lookupIngredient('שמנת חמוצה')?.id).toBe('sour-cream');
    expect(lookupIngredient('שמנת צמחית')?.animal).toBe('none');
    expect(lookupIngredient('peanut butter')?.animal).toBe('none');
    expect(lookupIngredient('1 can coconut milk')?.animal).toBe('none');
  });

  it('finds a form that appears only at the end of a long name', () => {
    expect(idOf('חלב קוקוס מרוכז במיוחד בקופסה 400 מל')).toBe('coconut-milk');
    expect(idOf('1 כוס חלב קוקוס')).toBe('coconut-milk');
  });

  it('strips one Hebrew prefix letter when the word itself is not found', () => {
    expect(idOf('והביצים')).toBe('egg');
    expect(idOf('ביצים')).toBe('egg');
    expect(idOf('בחלב')).toBe('milk');
    expect(idOf('לחמאה')).toBe('butter');
    expect(idOf('שהחמאה')).toBe('butter');
    expect(idOf('מהחלב')).toBe('milk');
  });

  it('does not split words in the middle', () => {
    expect(idOf('שמנתי')).toBeNull();
    expect(idOf('חלבון סויה')).not.toBe('milk');
  });

  it('keeps the longest-form rule when the prefix is stripped', () => {
    expect(idOf('בחלב קוקוס')).toBe('coconut-milk');
  });

  it('returns null for blank, whitespace and unmatched input', () => {
    expect(lookupIngredient('')).toBeNull();
    expect(lookupIngredient('   ')).toBeNull();
    expect(lookupIngredient('\n\t')).toBeNull();
    expect(lookupIngredient('פנטסטי מהחלל')).toBeNull();
    expect(lookupIngredient('!!! ???')).toBeNull();
  });

  it('copes with 300-character input', () => {
    expect(lookupIngredient('ת'.repeat(300))).toBeNull();
    expect(idOf('מילה '.repeat(55) + 'ביצים')).toBe('egg');
    expect(idOf('ביצים ' + 'מילה '.repeat(55))).toBe('egg');
  });

  it('does not use regex on the input in a way that hangs on long repeated text', () => {
    const start = Date.now();
    lookupIngredient('חלב '.repeat(75));
    expect(Date.now() - start).toBeLessThan(500);
  });
});

describe('suggestDiet', () => {
  it('is vegan and vegetarian for an all-plant list', () => {
    const s = suggestDiet(['2 כוסות קמח', 'שמן זית', 'סוכר', 'חלב קוקוס', 'חמאת בוטנים', 'tahini']);
    expect(s).toMatchObject({ vegan: true, vegetarian: true, unknown: [], animals: [], hasMeat: false, hasDairy: false });
  });

  it('marks eggs and dairy and honey as vegetarian but not vegan', () => {
    for (const name of ['3 ביצים', 'חמאה', 'גבינה לבנה', 'דבש', 'yogurt']) {
      const s = suggestDiet(['קמח', name]);
      expect(s.vegan, name).toBe(false);
      expect(s.vegetarian, name).toBe(true);
    }
  });

  it('marks meat and fish as neither vegan nor vegetarian', () => {
    for (const name of ['חזה עוף', 'בשר טחון', 'סלמון', 'טונה', 'ג׳לטין', 'sausage']) {
      const s = suggestDiet(['קמח', name]);
      expect(s.vegan, name).toBe(false);
      expect(s.vegetarian, name).toBe(false);
    }
  });

  it('sets hasMeat and hasDairy, and treats fish as neither', () => {
    expect(suggestDiet(['בשר בקר']).hasMeat).toBe(true);
    expect(suggestDiet(['חמאה']).hasDairy).toBe(true);
    const fish = suggestDiet(['סלמון', 'סרדינים']);
    expect(fish.hasMeat).toBe(false);
    expect(fish.hasDairy).toBe(false);
    expect(fish.animals).toEqual(['fish']);
  });

  it('never guesses: an unknown name makes a clean list unknown', () => {
    const s = suggestDiet(['קמח', 'משהו מוזר של סבתא']);
    expect(s.vegan).toBe('unknown');
    expect(s.vegetarian).toBe('unknown');
    expect(s.unknown).toEqual(['משהו מוזר של סבתא']);
  });

  it('is definitely not vegan with egg plus an unknown, and vegetarian stays unknown', () => {
    const s = suggestDiet(['ביצים', 'אבקה מסתורית']);
    expect(s.vegan).toBe(false);
    expect(s.vegetarian).toBe('unknown');
  });

  it('is definitely neither with meat plus an unknown', () => {
    const s = suggestDiet(['עוף', 'אבקה מסתורית']);
    expect(s.vegan).toBe(false);
    expect(s.vegetarian).toBe(false);
    expect(s.unknown).toEqual(['אבקה מסתורית']);
  });

  it('keeps vegan true implying vegetarian true', () => {
    const lists = [['קמח'], ['קמח', 'ביצים'], ['קמח', 'זזזז'], ['עוף'], []];
    for (const l of lists) {
      const s = suggestDiet(l);
      if (s.vegan === true) expect(s.vegetarian).toBe(true);
    }
  });

  it('reports all-unknown lists as unknown with every distinct trimmed name', () => {
    const s = suggestDiet(['  אבקה א  ', 'אבקה ב', 'אבקה א']);
    expect(s.vegan).toBe('unknown');
    expect(s.vegetarian).toBe('unknown');
    expect(s.unknown).toEqual(['אבקה א', 'אבקה ב']);
    expect(s.animals).toEqual([]);
    expect(s.hasMeat).toBe(false);
    expect(s.hasDairy).toBe(false);
  });

  it('ignores empty and blank names, they are not unknown', () => {
    const s = suggestDiet(['', '   ', 'קמח', '\t']);
    expect(s.unknown).toEqual([]);
    expect(s.vegan).toBe(true);
  });

  it('reports an empty or all-blank list as unknown rather than vacuously vegan', () => {
    for (const list of [[], ['', '  ']]) {
      const s = suggestDiet(list);
      expect(s.vegan).toBe('unknown');
      expect(s.vegetarian).toBe('unknown');
      expect(s.unknown).toEqual([]);
    }
  });

  it('lists animal classes once each, in a stable order', () => {
    const s = suggestDiet(['חמאה', 'חלב', 'ביצים', 'דבש', 'עוף', 'סלמון']);
    expect(s.animals).toEqual(['dairy', 'egg', 'meat', 'fish', 'honey']);
  });

  it('handles a realistic mixed Hebrew recipe', () => {
    const s = suggestDiet([
      '3 כוסות קמח',
      '2 ביצים גדולות',
      '1/2 כוס חלב קוקוס',
      '100 גרם חמאה',
      'קורט מלח',
      'וניל',
    ]);
    expect(s.vegan).toBe(false);
    expect(s.vegetarian).toBe(true);
    expect(s.hasDairy).toBe(true);
    expect(s.hasMeat).toBe(false);
    expect(s.animals).toEqual(['dairy', 'egg']);
    expect(s.unknown).toEqual([]);
  });

  it('copes with a 300-character name', () => {
    const long = 'ת'.repeat(300);
    const s = suggestDiet([long]);
    expect(s.unknown).toEqual([long]);
  });
});

const base: DietSuggestion = {
  vegan: true,
  vegetarian: true,
  unknown: [],
  animals: [],
  hasMeat: false,
  hasDairy: false,
};
const withMeat: DietSuggestion = { ...base, vegan: false, vegetarian: false, animals: ['meat'], hasMeat: true };
const withDairy: DietSuggestion = { ...base, vegan: false, animals: ['dairy'], hasDairy: true };
const withBoth: DietSuggestion = {
  ...base,
  vegan: false,
  vegetarian: false,
  animals: ['dairy', 'meat'],
  hasMeat: true,
  hasDairy: true,
};
const withFish: DietSuggestion = { ...base, vegan: false, vegetarian: false, animals: ['fish'] };

describe('kashrutWarnings', () => {
  it('has no warnings when nothing conflicts', () => {
    expect(kashrutWarnings(null, base, false)).toEqual([]);
    expect(kashrutWarnings(null, withMeat, false)).toEqual([]);
    expect(kashrutWarnings('parve', base, false)).toEqual([]);
    expect(kashrutWarnings('meat', withMeat, false)).toEqual([]);
    expect(kashrutWarnings('dairy', withDairy, false)).toEqual([]);
  });

  it('warns that a vegan recipe is marked meat or dairy', () => {
    expect(kashrutWarnings('meat', base, false)).toEqual(['vegan-not-parve']);
    expect(kashrutWarnings('dairy', base, false)).toEqual(['vegan-not-parve']);
    expect(kashrutWarnings('parve', base, false)).toEqual([]);
    expect(kashrutWarnings(null, base, false)).toEqual([]);
  });

  it('warns when the user ticked vegan even if the suggestion disagrees', () => {
    expect(kashrutWarnings('dairy', withDairy, true)).toContain('vegan-not-parve');
    expect(kashrutWarnings('meat', { ...base, vegan: 'unknown', vegetarian: 'unknown' }, true)).toEqual(['vegan-not-parve']);
    expect(kashrutWarnings('parve', withDairy, true)).toEqual(['parve-with-dairy']);
  });

  it('does not warn on unknown vegan status without the vegan tick', () => {
    expect(kashrutWarnings('meat', { ...base, vegan: 'unknown', vegetarian: 'unknown' }, false)).toEqual([]);
  });

  it('warns on meat and dairy together, regardless of kashrut', () => {
    expect(kashrutWarnings(null, withBoth, false)).toEqual(['meat-and-dairy']);
    expect(kashrutWarnings('parve', withBoth, false)).toEqual(['meat-and-dairy', 'parve-with-meat', 'parve-with-dairy']);
  });

  it('warns on parve with meat or dairy', () => {
    expect(kashrutWarnings('parve', withMeat, false)).toEqual(['parve-with-meat']);
    expect(kashrutWarnings('parve', withDairy, false)).toEqual(['parve-with-dairy']);
  });

  it('warns on dairy with meat and meat with dairy', () => {
    expect(kashrutWarnings('dairy', withMeat, false)).toEqual(['dairy-with-meat']);
    expect(kashrutWarnings('meat', withDairy, false)).toEqual(['meat-with-dairy']);
    expect(kashrutWarnings('dairy', withBoth, false)).toEqual(['meat-and-dairy', 'dairy-with-meat']);
    expect(kashrutWarnings('meat', withBoth, false)).toEqual(['meat-and-dairy', 'meat-with-dairy']);
  });

  it('treats fish as parve: no kashrut warnings', () => {
    for (const k of ['meat', 'dairy', 'parve', null] as const) {
      expect(kashrutWarnings(k, withFish, false)).toEqual([]);
    }
  });
});

describe('KASHRUT_WARNING_TEXT', () => {
  it('has a non-empty Hebrew sentence for every warning', () => {
    const keys: KashrutWarning[] = [
      'vegan-not-parve',
      'meat-and-dairy',
      'parve-with-meat',
      'parve-with-dairy',
      'dairy-with-meat',
      'meat-with-dairy',
    ];
    expect(Object.keys(KASHRUT_WARNING_TEXT).sort()).toEqual([...keys].sort());
    for (const k of keys) expect(KASHRUT_WARNING_TEXT[k]).toMatch(/[א-ת]{2,}/);
  });
});
