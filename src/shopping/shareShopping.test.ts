import { describe, expect, it, vi } from 'vitest';
import type { OptionLists } from '../options/hooks';
import type { ShoppingItem } from './merge';

// Pure helper: keep Firebase out of the test (option-list hooks import it).
vi.mock('../firebase/app', () => ({ app: {}, auth: {}, firebaseEnv: 'emulator' }));
vi.mock('../firebase/db', () => ({ db: {} }));
const { formatShoppingListForWhatsApp, openShoppingWhatsAppShare } = await import('./shareShopping');

const OPTIONS = {
  unit: [
    { id: 'uKg', label: 'ק״ג', normLabel: 'קג', order: 1, systemKey: 'kg', archived: false },
    { id: 'uCup', label: 'כוס', normLabel: 'כוס', order: 2, systemKey: 'cup', archived: false },
    { id: 'uPiece', label: 'יחידה', normLabel: 'יחידה', order: 3, systemKey: 'piece', archived: false },
  ],
  aisle: [
    { id: 'aProduce', label: 'ירקות ופירות', normLabel: 'ירקות ופירות', order: 1, systemKey: 'produce', archived: false },
    { id: 'aDairy', label: 'מוצרי חלב', normLabel: 'מוצרי חלב', order: 2, systemKey: 'dairy', archived: false },
  ],
  course: [],
  mainIngredient: [],
  cuisine: [],
  diet: [],
  occasion: [],
  meal: [],
} as unknown as OptionLists;

function item(overrides: Partial<ShoppingItem> = {}): ShoppingItem {
  return {
    id: 'item1',
    name: 'עגבניות',
    qty: null,
    unitId: null,
    aisleId: null,
    fromRecipeIds: [],
    checked: false,
    addedBy: 'u1',
    ...overrides,
  };
}

describe('formatShoppingListForWhatsApp', () => {
  it('returns an empty-list message when no unchecked items exist', () => {
    expect(formatShoppingListForWhatsApp('קניות לשבת', [], OPTIONS)).toBe(
      '🛒 *קניות לשבת*\n\nהרשימה ריקה — הכל כבר נקנה!',
    );

    const onlyChecked = [item({ checked: true })];
    expect(formatShoppingListForWhatsApp('   ', onlyChecked, OPTIONS)).toBe(
      '🛒 *רשימת קניות*\n\nהרשימה ריקה — הכל כבר נקנה!',
    );
  });

  it('groups unchecked items by aisle order, placing unknown/null aisles last', () => {
    const items: ShoppingItem[] = [
      item({ id: '1', name: 'נייר אפייה', aisleId: null }),
      item({ id: '2', name: 'חלב', aisleId: 'aDairy' }),
      item({ id: '3', name: 'אבוקדו', aisleId: 'aProduce' }),
      item({ id: '4', name: 'פריט שכבר נקנה', aisleId: 'aProduce', checked: true }),
    ];

    const text = formatShoppingListForWhatsApp('רשימה שבועית', items, OPTIONS);
    expect(text).toBe(
      [
        '🛒 *רשימה שבועית*',
        '',
        '*ירקות ופירות:*',
        '• אבוקדו',
        '',
        '*מוצרי חלב:*',
        '• חלב',
        '',
        '*בלי מחלקה:*',
        '• נייר אפייה',
      ].join('\n'),
    );
    expect(text).not.toContain('פריט שכבר נקנה');
  });

  it('formats quantities, fractions, units, and omits count unit labels', () => {
    const items: ShoppingItem[] = [
      item({ id: '1', name: 'עגבניות', qty: 1.5, unitId: 'uKg', aisleId: 'aProduce' }),
      item({ id: '2', name: 'מלפפונים', qty: 4, unitId: 'uPiece', aisleId: 'aProduce' }),
      item({ id: '3', name: 'סוכר', qty: null, unitId: 'uCup', aisleId: null }),
      item({ id: '4', name: 'מלח', qty: null, unitId: null, aisleId: null }),
    ];

    const text = formatShoppingListForWhatsApp('', items, OPTIONS);
    expect(text).toContain('🛒 *רשימת קניות*');
    expect(text).toContain('• עגבניות — 1½ ק״ג');
    expect(text).toContain('• מלפפונים — 4');
    expect(text).not.toContain('4 יחידה');
    expect(text).toContain('• סוכר — כוס');
    expect(text).toContain('• מלח');
    expect(text).not.toContain('• מלח —');
  });
});

describe('formatShoppingListForWhatsApp: formatting characters and length', () => {
  const url = 'https://my-family-cooks.web.app/#/shopping/lWeekly00000000001';

  it('neutralises * _ ~ and backtick in the list name, item names and aisle labels', () => {
    const options = {
      ...OPTIONS,
      aisle: [{ id: 'aOdd', label: '*ירקות* _טריים_', normLabel: 'x', order: 1, systemKey: null, archived: false }],
    } as unknown as OptionLists;
    const items = [item({ id: '1', name: '~עגבניות~ `שרי` *מתוקות*', aisleId: 'aOdd', qty: 2, unitId: 'uKg' })];
    const text = formatShoppingListForWhatsApp('*קניות* לשבת_', items, options);
    // Own markers only: the title and the aisle heading, two asterisks each.
    expect(text.match(/\*/g)).toHaveLength(4);
    expect(text).not.toMatch(/[_~`]/);
    expect(text).toContain('• ');
    expect(text).toContain('עגבניות');
  });

  it('a very long list is cut at a line boundary with the continue line and the link', () => {
    const items = Array.from({ length: 300 }, (_, i) => item({ id: `i${i}`, name: `מצרך מספר ${i + 1} מהמכולת`, aisleId: 'aProduce' }));
    const text = formatShoppingListForWhatsApp('קניות לשבת', items, OPTIONS, url);
    expect(text.length).toBeLessThanOrEqual(1500);
    expect(text.endsWith(`…ההמשך באתר:\n${url}`)).toBe(true);
    expect(text).toContain('• מצרך מספר 1 מהמכולת');
    expect(text).not.toContain('מצרך מספר 300 ');
    const kept = text.slice(0, text.indexOf('\n\n…ההמשך')).split('\n');
    expect(kept.at(-1)).toMatch(/^• מצרך מספר \d+ מהמכולת$/); // a whole item, not a half one
  });

  it('a short list is unchanged by the link argument', () => {
    const items = [item({ name: 'חלב' })];
    expect(formatShoppingListForWhatsApp('קניות', items, OPTIONS, url)).toBe(formatShoppingListForWhatsApp('קניות', items, OPTIONS));
  });

  it('an item name of 4000 characters is cut inside the limit', () => {
    const text = formatShoppingListForWhatsApp('קניות', [item({ name: 'ח'.repeat(4000) })], OPTIONS, url);
    expect(text.length).toBeLessThanOrEqual(1500);
    expect(text.endsWith(url)).toBe(true);
  });
});

describe('openShoppingWhatsAppShare', () => {
  it('opens wa.me with encoded text and safe window flags', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    try {
      openShoppingWhatsAppShare('🛒 *רשימת קניות*');
      expect(openSpy).toHaveBeenCalledWith(
        `https://wa.me/?text=${encodeURIComponent('🛒 *רשימת קניות*')}`,
        '_blank',
        'noopener,noreferrer',
      );
    } finally {
      openSpy.mockRestore();
    }
  });
});
