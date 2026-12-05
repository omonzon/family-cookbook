import { describe, expect, it } from 'vitest';
import {
  findMeatIngredients,
  isMeatIngredient,
  kashrutAfterMeat,
  kashrutAutoNote,
  kashrutMeatWarning,
} from './kashrutDetect';

// Ingredient lines the way people (and the AI) write them: Hebrew with prefixes, plurals, maqaf, niqqud, quantities.

const MEAT: string[] = [
  // poultry
  'פרגיות',
  '500 גרם פרגיות',
  'פרגית',
  'חזה עוף',
  'חזה עוף טחון',
  '2 חזה עוף',
  'עוף שלם',
  '1 עוף שלם (כ-1.5 ק"ג)',
  'עופות',
  'שוקיים של הודו',
  'שוקיים',
  'שוקי עוף',
  'שוק עוף',
  'כרעיים',
  'כרעיים עוף',
  'כנפיים',
  'כנפיים צלויות',
  'כנפי עוף',
  'צוואר עוף',
  'צוואר הודו',
  'הודו',
  'חזה הודו',
  'הודו טחון',
  'ברווז',
  'חזה ברווז',
  'ברווזים',
  'אווז',
  'חזה אווז',
  'ציפור',
  'ציפורים',
  'יונה',
  'שליו',
  'שליו שלם',
  'תרנגולת',
  'שניצל עוף',
  'שניצל',
  '4 שניצלים',
  'מרק עוף',
  'ציר עוף',
  'כבד עוף',
  'כבדי עוף',
  'לבבות עוף',
  'לבבות',
  'כבד',
  'כבדים',
  'פופקים',
  'קורקבנים',
  'טחול',
  'שומן אווז',
  'שומן עוף',
  'שמאלץ',
  'גריבנס',
  'מעורב ירושלמי',
  // beef, veal, lamb
  'בשר',
  'בשר בקר',
  '500 גרם בשר טחון',
  'בשר טחון',
  'בשר טחון אישי',
  'בשר עגל',
  'בשר כבש',
  'בשר כבשים',
  'בקר',
  'בקר טחון',
  'חזה בקר',
  'פילה בקר',
  'עגל',
  'עגלה',
  'טלה',
  'כבש',
  'צלעות טלה',
  'צלעות',
  'צלע',
  'צלעות כבש',
  'כתף כבש',
  'כתף',
  'זנב שור',
  'זנב',
  'אסאדו',
  'אסדו',
  'אנטריקוט',
  'סינטה',
  'שייטל',
  'אוסובוקו',
  'ריב איי',
  'ריבאיי',
  'בריסקט',
  'פיקניה',
  'שפונדרה',
  'אומצה',
  'עצמות מח',
  'ציר עצמות',
  // processed
  'קבב',
  'קציצות בשר',
  'כדורי בשר',
  'המבורגר',
  'המבורגרים',
  'נקניק',
  'נקניקים',
  'נקניקיות',
  'נקניקייה',
  'סלמי',
  'פסטרמה',
  'קורנדביף',
  'בייקון',
  'שווארמה',
  'שוארמה',
  // prefixes, plural, maqaf, niqqud, case
  'והעוף',
  'בעוף',
  'מהבקר',
  'לבשר',
  'ובשר טחון',
  'הפרגיות',
  'ו־פרגיות',
  'חזה־עוף',
  'בשר-בקר',
  'עוֹף שָׁלֵם',
  'בָּשָׂר טָחוּן',
  'פרגיות (עם עור)',
  'פרגיות, בלי עצם',
  // English
  'chicken breast',
  'Chicken Thighs',
  '2 lb ground beef',
  'beef',
  'veal',
  'lamb chops',
  'mutton',
  'turkey',
  'duck breast',
  'goose',
  'steak',
  'beef brisket',
  'brisket',
  'short ribs',
  'ground meat',
  'minced meat',
  'sausages',
  'salami',
  'pastrami',
  'chicken liver',
  'bone broth',
  'meatballs',
  'bacon',
];

const NOT_MEAT: string[] = [
  // look-alikes
  'שוקולד',
  '200 גרם שוקולד מריר',
  'שוקו',
  'שוק',
  'חזה',
  'פילה',
  'ארוחת בוקר',
  'בוקר',
  'בקרה',
  'ציפורן',
  'ציפורנים',
  'עגבניות בשריות',
  'פלפל בשרני',
  'בשר אבוקדו',
  'בשר קוקוס',
  'בשר הלימון',
  'לבבות ארטישוק',
  'לבבות דקל',
  'זנב לובסטר',
  'כבד דגים',
  'ג׳חנון',
  'ג\'חנון',
  // dairy and eggs
  'חלב כבשים',
  'גבינת כבשים',
  'גבינה לבנה מחלב כבשים',
  'ביצי שליו',
  'ביצת ברווז',
  'ביצי אווז',
  'ביצים',
  'חמאה',
  // fish and plants
  'פילה סלמון',
  'סלמון',
  'טונה',
  'דג',
  'שניצל דגים',
  'שניצל כרובית',
  'כרובית',
  'מרק ירקות',
  'ציר ירקות',
  'קמח',
  'שמן זית',
  // flavours, powders, seasonings
  'אבקת מרק בטעם עוף',
  'אבקת מרק עוף',
  'אבקת מרק בקר',
  'קוביות מרק עוף',
  'קוביית מרק בקר',
  'מרק בטעם בשר',
  'בטעם בשר',
  'בטעם עוף',
  'תבלין לעוף',
  'תיבול לבשר',
  'תבלין לשווארמה',
  'מרינדה לפרגיות',
  // buns and wraps for a meat dish
  'לחמניות להמבורגר',
  'לחמניות המבורגר',
  'פיתות לשווארמה',
  // meat substitutes
  'טבעול שניצל',
  'שניצל סויה',
  'שניצל טבעוני',
  'המבורגר טבעוני',
  'נקניקיות צמחוניות',
  'נקניקיות סויה',
  'בשר צמחי',
  'בשר טבעוני',
  'תחליף בשר',
  'עוף פרווה',
  'ללא בשר',
  'מרק בלי עוף',
  // English
  'chicken-flavored bouillon cube',
  'chicken flavour stock powder',
  'vegan chicken',
  'plant-based burger',
  'Beyond Meat burger',
  "lamb's lettuce",
  '2 ribs celery',
  'duck eggs',
  'minced garlic',
  'mincemeat',
  'salmon steak',
  'cauliflower steak',
  'meatless crumbles',
  'tofu',
];

describe('isMeatIngredient', () => {
  it.each(MEAT)('meat: %s', (line) => {
    expect(isMeatIngredient(line)).toBe(true);
  });
  it.each(NOT_MEAT)('not meat: %s', (line) => {
    expect(isMeatIngredient(line)).toBe(false);
  });
  it('blank and punctuation are not meat', () => {
    for (const s of ['', '   ', '-', '()', '1/2']) expect(isMeatIngredient(s)).toBe(false);
  });
  it('a meat word that comes before a seasoning word still counts ("עוף בתבלינים")', () => {
    expect(isMeatIngredient('עוף בתבלינים')).toBe(true);
    expect(isMeatIngredient('פרגיות בתיבול ביתי')).toBe(true);
  });
  it('egg next to a bird does not hide a real chicken in the same line', () => {
    expect(isMeatIngredient('ביצים ועוף')).toBe(true);
  });
  it('a lamb word with dairy in the line is dairy, but lamb meat is still meat', () => {
    expect(isMeatIngredient('בשר כבש מבושל בחלב')).toBe(true);
    expect(isMeatIngredient('גבינת פטה מחלב כבשים')).toBe(false);
  });
});

describe('findMeatIngredients', () => {
  const g = (...names: string[]) => ({ items: names.map((name) => ({ name })) });
  it('returns the matching names, trimmed, in order, without repeats', () => {
    const groups = [g('קמח', '  פרגיות ', 'שמן זית'), g('שוקולד', 'פרגיות', 'חזה עוף', 'שוק')];
    expect(findMeatIngredients(groups)).toEqual(['פרגיות', 'חזה עוף']);
  });
  it('nothing for a plain cake, an empty list or blank names', () => {
    expect(findMeatIngredients([g('קמח', 'סוכר', 'ביצים', 'שוקולד מריר')])).toEqual([]);
    expect(findMeatIngredients([])).toEqual([]);
    expect(findMeatIngredients([g('', '   ')])).toEqual([]);
  });
  it('works on groups with generated ids (the saved recipe shape)', () => {
    const groups = [{ id: 'gA1x9Qm2Lp0z', title: 'לתבשיל', items: [{ id: 'iK3vNq8TrW2y', qty: 1, unitId: null, name: 'אסאדו', note: 'עם עצם' }] }];
    expect(findMeatIngredients(groups)).toEqual(['אסאדו']);
  });
  it('a very long name is returned as typed', () => {
    const long = `${'עוף '.repeat(30)}טרי`;
    expect(findMeatIngredients([g(long)])).toEqual([long.trim()]);
  });
});

describe('kashrutAfterMeat', () => {
  const meat = ['פרגיות'];
  it('parve and empty become meat when there is meat', () => {
    expect(kashrutAfterMeat('parve', meat)).toBe('meat');
    expect(kashrutAfterMeat(null, meat)).toBe('meat');
  });
  it('meat stays; dairy is left for a warning, never changed', () => {
    expect(kashrutAfterMeat('meat', meat)).toBe('meat');
    expect(kashrutAfterMeat('dairy', meat)).toBe('dairy');
  });
  it('no meat: whatever it was stays', () => {
    expect(kashrutAfterMeat('parve', [])).toBe('parve');
    expect(kashrutAfterMeat(null, [])).toBeNull();
    expect(kashrutAfterMeat('dairy', [])).toBe('dairy');
  });
});

describe('texts', () => {
  it('the note names the ingredients', () => {
    expect(kashrutAutoNote(['פרגיות'])).toBe('סומן בשרי כי יש: פרגיות');
    expect(kashrutAutoNote(['פרגיות', 'חזה עוף'])).toBe('סומן בשרי כי יש: פרגיות, חזה עוף');
  });
  it('a long list is cut: three names and the count of the rest', () => {
    expect(kashrutAutoNote(['א בקר', 'ב עוף', 'ג הודו', 'ד טלה', 'ה כבש'])).toBe('סומן בשרי כי יש: א בקר, ב עוף, ג הודו ועוד 2');
  });
  it('the warning depends on the kashrut chosen', () => {
    expect(kashrutMeatWarning('parve', ['פרגיות'])).toBe('יש במתכון רכיב בשרי: פרגיות');
    expect(kashrutMeatWarning(null, ['פרגיות'])).toBe('יש במתכון רכיב בשרי: פרגיות');
    expect(kashrutMeatWarning('dairy', ['פרגיות'])).toBe('יש במתכון רכיב בשרי: פרגיות. בשר וחלב לא מתאימים יחד.');
    expect(kashrutMeatWarning('meat', ['פרגיות'])).toBeNull();
    expect(kashrutMeatWarning('parve', [])).toBeNull();
  });
});
