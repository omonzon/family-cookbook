import { describe, expect, it, vi } from 'vitest';
import { EMPTY_CONTENT, parseRecipe, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';

// Pure helper: keep Firebase out of the test (option-list hooks import it).
vi.mock('../firebase/app', () => ({ app: {}, auth: {}, firebaseEnv: 'emulator' }));
vi.mock('../firebase/db', () => ({ db: {} }));
const { formatRecipeForWhatsApp, openRecipeWhatsAppShare } = await import('./shareRecipe');

const OPTIONS = {
  unit: [
    { id: 'uCup', label: 'כוס', normLabel: 'כוס', order: 1, systemKey: 'cup', archived: false },
    { id: 'uGram', label: 'גרם', normLabel: 'גרם', order: 2, systemKey: 'g', archived: false },
    { id: 'uPiece', label: 'יחידה', normLabel: 'יחידה', order: 3, systemKey: 'piece', archived: false },
  ],
  course: [],
  mainIngredient: [],
  cuisine: [],
  diet: [],
  occasion: [],
  aisle: [],
  meal: [],
} as unknown as OptionLists;

function sampleRecipe(overrides: Partial<Recipe> = {}): Recipe {
  return {
    ...parseRecipe('rShakshuka000000001', {
      ...EMPTY_CONTENT,
      title: 'שקשוקה של סבתא',
      fromPerson: 'סבתא רחל',
      servings: 4,
      prepMin: 10,
      cookMin: 20,
      ingredientGroups: [
        {
          id: 'g1',
          title: '',
          items: [
            { id: 'i1', qty: 4, unitId: 'uPiece', name: 'ביצים', note: '', optional: false },
            { id: 'i2', qty: 1.5, unitId: 'uCup', name: 'עגבניות מרוסקות', note: 'טריות', optional: false },
            { id: 'i3', qty: 50, unitId: 'uGram', name: 'כוסברה קצוצה', note: '', optional: true },
          ],
        },
      ],
      steps: [
        { id: 's1', text: 'מחממים שמן במחבת ומטגנים שום.', timerSec: null, imageId: null },
        { id: 's2', text: 'מוסיפים עגבניות, מבשלים ופותחים ביצים.', timerSec: null, imageId: null },
      ],
      version: 1,
    }),
    ...overrides,
  };
}

describe('formatRecipeForWhatsApp', () => {
  it('formats header, metadata, ingredients with units/optional, steps and URL', () => {
    const url = 'https://my-family-cooks.web.app/#/recipe/rShakshuka000000001';
    const text = formatRecipeForWhatsApp(sampleRecipe(), OPTIONS, null, url);

    expect(text).toContain('🍲 *שקשוקה של סבתא*');
    expect(text).toContain('מאת: סבתא רחל');
    expect(text).toContain('מנות: 4');
    expect(text).toContain('הכנה: 10 דק׳');
    expect(text).toContain('בישול: 20 דק׳');
    expect(text).toContain('*מצרכים:*');
    expect(text).toContain('• 4 ביצים');
    expect(text).not.toContain('4 יחידה ביצים');
    expect(text).toContain('• 1½ כוס עגבניות מרוסקות (טריות)');
    expect(text).toContain('• 50 גרם כוסברה קצוצה (אופציונלי)');
    expect(text).toContain('*אופן ההכנה:*');
    expect(text).toContain('1. מחממים שמן במחבת ומטגנים שום.');
    expect(text).toContain('2. מוסיפים עגבניות, מבשלים ופותחים ביצים.');
    expect(text).toContain(`למתכון המלא בספר המשפחתי:\n${url}`);
  });

  it('scales ingredient quantities and updates servings count when servings are overridden', () => {
    const url = 'https://my-family-cooks.web.app/#/recipe/rShakshuka000000001';
    const text = formatRecipeForWhatsApp(sampleRecipe(), OPTIONS, 8, url);

    expect(text).toContain('מנות: 8');
    expect(text).toContain('• 8 ביצים');
    expect(text).toContain('• 3 כוס עגבניות מרוסקות (טריות)');
    expect(text).toContain('• 100 גרם כוסברה קצוצה (אופציונלי)');
  });

  it('omits empty optional metadata, fromPerson, and empty sections cleanly', () => {
    const minimal = sampleRecipe({
      fromPerson: '',
      servings: null,
      prepMin: null,
      cookMin: null,
      ingredientGroups: [],
      steps: [],
    });
    const url = 'https://my-family-cooks.web.app/#/recipe/min';
    const text = formatRecipeForWhatsApp(minimal, OPTIONS, null, url);

    expect(text).toContain('🍲 *שקשוקה של סבתא*');
    expect(text).not.toContain('מאת:');
    expect(text).not.toContain('מנות:');
    expect(text).not.toContain('*מצרכים:*');
    expect(text).not.toContain('*אופן ההכנה:*');
    expect(text).toContain(`למתכון המלא בספר המשפחתי:\n${url}`);
  });
});

describe('formatRecipeForWhatsApp: formatting characters and length', () => {
  const url = 'https://my-family-cooks.web.app/#/recipe/rShakshuka000000001';

  it('neutralises * _ ~ and backtick in every user-written field, keeping only its own bold/italic markers', () => {
    const recipe = sampleRecipe({
      title: '*מבצע* שקשוקה_חריפה ~ישנה~',
      fromPerson: 'סבתא `רחל` *המקורית*',
      ingredientGroups: [
        {
          id: 'g1',
          title: 'לרוטב _מיוחד_',
          items: [{ id: 'i1', qty: 2, unitId: 'uCup', name: '*עגבניות* ~טריות~', note: 'לא _יבשות_', optional: false }],
        },
      ],
      steps: [{ id: 's1', text: 'מערבבים *חזק* ו~מיד~ `מגישים` _חם_', timerSec: null, imageId: null }],
    });
    const text = formatRecipeForWhatsApp(recipe, OPTIONS, null, url);
    // Own markers only: the title and the two section headings in bold (6 asterisks), the group title in italics (2 underscores).
    expect(text.match(/\*/g)).toHaveLength(6);
    expect(text.match(/_/g)).toHaveLength(2);
    expect(text).not.toMatch(/[~`]/);
    expect(text.split('\n')[0]).toMatch(/^🍲 \*[^*]+\*$/);
    expect(text).toContain('_לרוטב');
    expect(text).toContain('מבצע');
    expect(text).toContain('סבתא');
  });

  it('a very long recipe is cut at a line boundary, ends with the continue line and the link, and stays under 1500', () => {
    const steps = Array.from({ length: 80 }, (_, i) => ({
      id: `s${i}`,
      text: `שלב מספר ${i + 1}: מערבבים היטב את כל החומרים בקערה גדולה ומניחים לנוח.`,
      timerSec: null,
      imageId: null,
    }));
    const text = formatRecipeForWhatsApp(sampleRecipe({ steps }), OPTIONS, null, url);
    expect(text.length).toBeLessThanOrEqual(1500);
    expect(text.endsWith(`…ההמשך באתר:\n${url}`)).toBe(true);
    expect(text).toContain('🍲 *שקשוקה של סבתא*');
    expect(text).toContain('1. שלב מספר 1');
    expect(text).not.toContain('80. שלב מספר 80');
    expect(text).not.toContain('למתכון המלא בספר המשפחתי');
  });

  it('a 5000-character title still fits the limit and keeps the link', () => {
    const text = formatRecipeForWhatsApp(sampleRecipe({ title: 'ש'.repeat(5000) }), OPTIONS, null, url);
    expect(text.length).toBeLessThanOrEqual(1500);
    expect(text.endsWith(url)).toBe(true);
  });

  it('an untitled, empty recipe is a short message with the link and no continue line', () => {
    const text = formatRecipeForWhatsApp(
      sampleRecipe({ title: '   ', fromPerson: '', servings: null, prepMin: null, cookMin: null, ingredientGroups: [], steps: [] }),
      OPTIONS,
      null,
      url,
    );
    expect(text).toBe(`🍲 *ללא שם*\n\nלמתכון המלא בספר המשפחתי:\n${url}`);
  });
});

describe('openRecipeWhatsAppShare', () => {
  it('opens wa.me with encoded text and safe window flags', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    try {
      openRecipeWhatsAppShare('שלום מתכון');
      expect(openSpy).toHaveBeenCalledWith(
        `https://wa.me/?text=${encodeURIComponent('שלום מתכון')}`,
        '_blank',
        'noopener,noreferrer',
      );
    } finally {
      openSpy.mockRestore();
    }
  });

  it('uses the native share sheet on a phone when the browser has one', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q === '(pointer: coarse)', media: q }));
    const share = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'share', { value: share, configurable: true, writable: true });
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    try {
      openRecipeWhatsAppShare('שלום מתכון');
      await Promise.resolve();
      expect(share).toHaveBeenCalledWith({ text: 'שלום מתכון' });
      expect(openSpy).not.toHaveBeenCalled();
    } finally {
      openSpy.mockRestore();
      Reflect.deleteProperty(navigator, 'share');
      vi.unstubAllGlobals();
    }
  });
});
