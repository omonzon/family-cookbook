import { describe, expect, it } from 'vitest';
import { juiceToFruit } from './produce';

// "מיץ מלימון אחד" is not a thing you buy: you buy the lemon. Juice per fruit: lemon 30 ml, lime 20 ml,
// orange 80 ml, rounded up to a whole fruit (at least 1). Bottled juice and plain fruit stay as written.

describe('juice named with a fruit count', () => {
  it('"מיץ מלימון אחד" is one lemon', () => {
    expect(juiceToFruit('מיץ מלימון אחד', null, null)).toEqual({ fruit: 'lemon', name: 'לימון', qty: 1 });
  });
  it('"מיץ מ-2 לימונים" is two lemons', () => {
    expect(juiceToFruit('מיץ מ-2 לימונים', null, null)).toEqual({ fruit: 'lemon', name: 'לימון', qty: 2 });
    expect(juiceToFruit('מיץ משני לימונים טריים', null, null)?.qty).toBe(2);
  });
  it('"מיץ של חצי לימון" rounds up to one whole lemon', () => {
    expect(juiceToFruit('מיץ של חצי לימון', null, null)).toEqual({ fruit: 'lemon', name: 'לימון', qty: 1 });
    expect(juiceToFruit('מיץ מ-1/2 ליים', null, null)).toEqual({ fruit: 'lime', name: 'ליים', qty: 1 });
  });
  it('a count written in the name scales with the servings; a count with a piece unit multiplies', () => {
    expect(juiceToFruit('מיץ מלימון אחד', null, null, 3)?.qty).toBe(3);
    expect(juiceToFruit('מיץ של חצי לימון', null, null, 4)?.qty).toBe(2);
    expect(juiceToFruit('מיץ מלימון אחד', 2, 'piece')?.qty).toBe(2);
  });
  it('a percentage in the name is not a fruit count', () => {
    expect(juiceToFruit('מיץ תפוזים 100%', null, null)?.qty).toBe(1);
  });
});

describe('juice measured by volume', () => {
  it('"2 כפות מיץ לימון טרי" (30 ml) is one lemon', () => {
    expect(juiceToFruit('מיץ לימון טרי', 2, 'tbsp')).toEqual({ fruit: 'lemon', name: 'לימון', qty: 1 });
  });
  it('rounds up: half a cup (120 ml) of lemon juice is 4 lemons, a cup is 8, a teaspoon is 1', () => {
    expect(juiceToFruit('מיץ לימון', 0.5, 'cup')?.qty).toBe(4);
    expect(juiceToFruit('מיץ לימון', 1, 'cup')?.qty).toBe(8);
    expect(juiceToFruit('מיץ לימון', 1, 'tsp')?.qty).toBe(1);
    expect(juiceToFruit('מיץ לימון', 7, 'tbsp')?.qty).toBe(4);
  });
  it('"1/4 כוס מיץ תפוזים" (60 ml) is one orange; 1/2 cup is two', () => {
    expect(juiceToFruit('מיץ תפוזים', 0.25, 'cup')).toEqual({ fruit: 'orange', name: 'תפוז', qty: 1 });
    expect(juiceToFruit('1/4 כוס מיץ תפוזים', null, null)).toEqual({ fruit: 'orange', name: 'תפוז', qty: 1 });
    expect(juiceToFruit('מיץ תפוזים', 0.5, 'cup')?.qty).toBe(2);
    expect(juiceToFruit('1 1/2 כוסות מיץ תפוזים סחוט', null, null)?.qty).toBe(5);
  });
  it('lime is 20 ml per fruit; millilitres work too', () => {
    expect(juiceToFruit('מיץ ליים', 3, 'tbsp')?.qty).toBe(3);
    expect(juiceToFruit('מיץ ליים', 100, 'ml')?.qty).toBe(5);
  });
  it('"מיץ ליים" with no amount at all is one lime; so is a missing or odd unit', () => {
    expect(juiceToFruit('מיץ ליים', null, null)).toEqual({ fruit: 'lime', name: 'ליים', qty: 1 });
    expect(juiceToFruit('מיץ לימון', null, 'to-taste')?.qty).toBe(1);
    expect(juiceToFruit('מיץ לימון', 1, 'pinch')?.qty).toBe(1);
  });
  it('a litre of orange juice is a drink to buy, not oranges to squeeze', () => {
    expect(juiceToFruit('מיץ תפוזים', 1, 'l')).toBeNull();
    expect(juiceToFruit('מיץ תפוזים', 2, 'cup')?.qty).toBe(6);
  });
});

describe('zest', () => {
  it('"גרידה מלימון אחד" is one lemon; zest by the spoon is rounded up to a fruit', () => {
    expect(juiceToFruit('גרידה מלימון אחד', null, null)).toEqual({ fruit: 'lemon', name: 'לימון', qty: 1 });
    expect(juiceToFruit('גרידת לימון', 2, 'tsp')?.qty).toBe(1);
    expect(juiceToFruit('גרידת תפוז', 3, 'tbsp')?.qty).toBe(3);
    expect(juiceToFruit('גרידת 3 תפוזים', null, null)?.qty).toBe(3);
  });
});

describe('what stays as written', () => {
  it('bottled, preserved and concentrated juice', () => {
    expect(juiceToFruit('מיץ לימון בבקבוק', 2, 'tbsp')).toBeNull();
    expect(juiceToFruit('מיץ לימון משומר', 1, 'tbsp')).toBeNull();
    expect(juiceToFruit('מיץ לימון מרוכז', null, null)).toBeNull();
    expect(juiceToFruit('מיץ תפוזים קנוי', 1, 'cup')).toBeNull();
    expect(juiceToFruit('קליפת לימון כבוש', 1, 'tsp')).toBeNull();
  });
  it('the fruit itself, preserved lemon, other juices and other fruit', () => {
    expect(juiceToFruit('לימון', 2, 'piece')).toBeNull();
    expect(juiceToFruit('לימונים', null, null)).toBeNull();
    expect(juiceToFruit('לימון כבוש', 1, 'piece')).toBeNull();
    expect(juiceToFruit('מיץ רימונים', 0.5, 'cup')).toBeNull();
    expect(juiceToFruit('מיץ תפוחים', 1, 'cup')).toBeNull();
    expect(juiceToFruit('מיץ', 1, 'cup')).toBeNull();
    expect(juiceToFruit('תפוז', 1, 'piece')).toBeNull();
  });
  it('empty, blank and very long input', () => {
    expect(juiceToFruit('', null, null)).toBeNull();
    expect(juiceToFruit('   ', 1, 'cup')).toBeNull();
    expect(juiceToFruit(`מיץ לימון ${'א'.repeat(500)}`, null, null)?.qty).toBe(1);
    expect(juiceToFruit('x'.repeat(5000), 1, 'cup')).toBeNull();
  });
  it('a negative or zero amount never gives zero fruit', () => {
    expect(juiceToFruit('מיץ לימון', 0, 'cup')?.qty).toBe(1);
    expect(juiceToFruit('מיץ לימון', -2, 'cup')?.qty).toBe(1);
  });
});
