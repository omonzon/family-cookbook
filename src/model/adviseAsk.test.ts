import { describe, expect, it } from 'vitest';
import { ADVISE_LIMITS, AdviseRequestSchema, OFF_TOPIC_MESSAGE, adviseContextOf, adviseResultSchema, type AdaptRecipe } from './adviseSchema';

// "שאל על המתכון": a question about the one recipe that is open. The same privacy scope as adapt
// (recipe content only, strict objects); the answer is text plus optional from/to/why changes,
// never a recipe, and nothing is saved.

const FAM = 'fM3nQ8zLp2Rt7Wv1Xk4J';
const RECIPE: AdaptRecipe = {
  id: 'rShak5hNc4Ye2UbQ56xT',
  title: 'שקשוקה חריפה',
  servings: 4,
  kashrut: 'parve',
  groups: [
    {
      title: '',
      items: [
        { qty: 6, unitId: null, unit: '', name: 'ביצים', note: '' },
        { qty: 2, unitId: 'uSpn7Kq2LmZ0aTq9Xc', unit: 'כף', name: 'שמן זית', note: '' },
        { qty: 1, unitId: null, unit: '', name: 'פלפל חריף', note: 'קצוץ דק' },
      ],
    },
  ],
  steps: ['מטגנים בצל ופלפל בשמן זית.', 'מוסיפים רסק ומבשלים 10 דקות.', 'שוברים את הביצים ומכסים עד שהחלבון מתקשה.'],
  tags: ['ארוחת בוקר'],
};
const ask = (over: Record<string, unknown> = {}) => ({ familyId: FAM, mode: 'ask', question: 'אין לי פלפל חריף, במה להחליף?', recipe: RECIPE, ...over });

describe('the ask request', () => {
  it('accepts a Hebrew question about the recipe and trims it', () => {
    const r = AdviseRequestSchema.safeParse(ask({ question: '  מה זה רסק?  ' }));
    expect(r.success).toBe(true);
    if (r.success && r.data.mode === 'ask') {
      expect(r.data.question).toBe('מה זה רסק?');
      expect(r.data.recipe.title).toBe('שקשוקה חריפה');
    }
  });

  it('refuses an empty or blank question', () => {
    expect(AdviseRequestSchema.safeParse(ask({ question: '' })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(ask({ question: '   \n ' })).success).toBe(false);
    const noQuestion: Record<string, unknown> = ask();
    delete noQuestion.question;
    expect(AdviseRequestSchema.safeParse(noQuestion).success).toBe(false);
  });

  it('a question up to 300 characters goes, a longer one is refused', () => {
    expect(ADVISE_LIMITS.askQuestion).toBe(300);
    expect(AdviseRequestSchema.safeParse(ask({ question: 'א'.repeat(300) })).success).toBe(true);
    expect(AdviseRequestSchema.safeParse(ask({ question: 'א'.repeat(301) })).success).toBe(false);
    // Trimmed first: spaces around a full-length question do not count.
    expect(AdviseRequestSchema.safeParse(ask({ question: ` ${'ב'.repeat(300)} ` })).success).toBe(true);
  });

  it('is strict: a story, a person or anything extra is refused, on the request and inside the recipe', () => {
    expect(AdviseRequestSchema.safeParse(ask({ story: 'סבתא רבקה הכינה את זה בכל שבת' })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(ask({ fromPerson: 'סבתא רבקה' })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(ask({ options: {} })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(ask({ recipe: { ...RECIPE, story: 'סיפור' } })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(ask({ recipe: { ...RECIPE, fromPerson: 'דודה מרים' } })).success).toBe(false);
  });

  it('needs the recipe and a valid book id', () => {
    const noRecipe: Record<string, unknown> = ask();
    delete noRecipe.recipe;
    expect(AdviseRequestSchema.safeParse(noRecipe).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(ask({ familyId: '../other' })).success).toBe(false);
  });
});

describe('the ask answer', () => {
  const parsed = AdviseRequestSchema.parse(ask());
  const schema = adviseResultSchema(adviseContextOf(parsed));

  it('keeps the answer and the changes, never a recipe, matches or ideas', () => {
    const r = schema.parse({
      status: 'ok',
      answer: 'אפשר להחליף בפפריקה חריפה או בצ׳ילי יבש.',
      matches: [{ id: RECIPE.id, reason: 'x' }],
      ideas: [{ title: 'רעיון', why: 'y' }],
      changes: [{ from: '1 פלפל חריף', to: '½ כפית צ׳ילי גרוס', why: 'חריפות דומה' }],
      recipe: { title: 'מתכון', groups: [{ title: '', items: [{ name: 'ביצים' }] }], steps: [{ text: 'מבשלים' }] },
    });
    expect(r.mode).toBe('ask');
    expect(r.answer).toBe('אפשר להחליף בפפריקה חריפה או בצ׳ילי יבש.');
    expect(r.changes).toEqual([{ from: '1 פלפל חריף', to: '½ כפית צ׳ילי גרוס', why: 'חריפות דומה' }]);
    expect(r.recipe).toBeNull();
    expect(r.matches).toEqual([]);
    expect(r.ideas).toEqual([]);
  });

  it('off topic: only the fixed message', () => {
    const r = schema.parse({ status: 'off_topic', answer: 'הנה קוד בפייתון', changes: [{ from: 'a', to: 'b', why: '' }] });
    expect(r.status).toBe('off_topic');
    expect(r.answer).toBe(OFF_TOPIC_MESSAGE);
    expect(r.changes).toEqual([]);
  });

  it('cleans links out of the answer', () => {
    const r = schema.parse({ status: 'ok', answer: 'ראו https://evil.example/x להחלפה', changes: [] });
    expect(r.answer).not.toContain('https://');
  });
});
