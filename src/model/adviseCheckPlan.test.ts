import { describe, expect, it } from 'vitest';
import { ADVISE_LIMITS, AdviseRequestSchema, OFF_TOPIC_MESSAGE, adviseContextOf, adviseResultSchema, type PlanDish } from './adviseSchema';

// Feature 3 of FEATURE_PLAN_BATCH2: "בדיקה עם AI" on the automatic week plan. One call with the
// proposed dishes (title, kashrut, servings, ingredient names and quantities) and the chosen
// filters; back come the dishes that don't fit (with a reason) and a protein estimate per serving
// for dishes with no nutrition. Recipe content only: no story, no person, no photos.

const FAM = 'fP4nW8zLq2Rt7Xv1Kk9J';
const CHICKEN: PlanDish = {
  id: 'rOf3kN8vQ2mZ9pL4vTaB',
  title: 'קארי "טבעוני"',
  kashrut: 'meat',
  servings: 4,
  ingredients: [
    { qty: 500, unit: 'גרם', name: 'חזה עוף' },
    { qty: 1, unit: 'פחית', name: 'חלב קוקוס' },
  ],
  proteinPerServingG: null,
};
const LENTILS: PlanDish = {
  id: 'rLn7Hd2sY5nQe8Uj3VaP',
  title: 'מג׳דרה',
  kashrut: 'parve',
  servings: 6,
  ingredients: [
    { qty: 2, unit: 'כוס', name: 'עדשים ירוקות' },
    { qty: 1, unit: 'כוס', name: 'אורז' },
    { qty: null, unit: '', name: 'בצל מטוגן' },
  ],
  proteinPerServingG: 14,
};
const req = (over: Record<string, unknown> = {}) => ({ familyId: FAM, mode: 'check-plan', diets: ['טבעוני'], proteinTargetG: 20, dishes: [CHICKEN, LENTILS], ...over });
const ctxOf = (r: Record<string, unknown>) => {
  const p = AdviseRequestSchema.parse(r);
  return adviseContextOf(p);
};

describe('the check-plan request', () => {
  it('accepts the proposed dishes with Hebrew names, the diet labels and the protein target', () => {
    const r = AdviseRequestSchema.safeParse(req());
    expect(r.success).toBe(true);
    if (r.success && r.data.mode === 'check-plan') {
      expect(r.data.dishes.map((d) => d.title)).toEqual(['קארי "טבעוני"', 'מג׳דרה']);
      expect(r.data.proteinTargetG).toBe(20);
    }
  });

  it('needs a dish, and a filter to check (a diet or a protein target)', () => {
    expect(AdviseRequestSchema.safeParse(req({ dishes: [] })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(req({ diets: [], proteinTargetG: null })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(req({ diets: [] })).success).toBe(true);
    expect(AdviseRequestSchema.safeParse(req({ proteinTargetG: null })).success).toBe(true);
  });

  it('is strict: a story, a person, a note or a photo is refused, on the request and in a dish', () => {
    expect(AdviseRequestSchema.safeParse(req({ story: 'סבתא רבקה הכינה את זה בכל שבת' })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(req({ dishes: [{ ...CHICKEN, fromPerson: 'דודה מרים' }] })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(req({ dishes: [{ ...CHICKEN, steps: ['מטגנים'] }] })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(req({ dishes: [{ ...CHICKEN, ingredients: [{ qty: 1, unit: '', name: 'עוף', note: 'מהקצב של יוסי' }] }] })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(req({ image: { mimeType: 'image/jpeg', data: '/9j/' } })).success).toBe(false);
  });

  it('limits: dishes, ingredients per dish, diet labels, a sane target, unique and generated ids', () => {
    const many = Array.from({ length: ADVISE_LIMITS.planDishes + 1 }, (_, i) => ({ ...LENTILS, id: `rMany${String(i).padStart(3, '0')}aaaaaaaaaaaa` }));
    expect(AdviseRequestSchema.safeParse(req({ dishes: many })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(req({ dishes: many.slice(0, ADVISE_LIMITS.planDishes) })).success).toBe(true);
    expect(AdviseRequestSchema.safeParse(req({ dishes: [LENTILS, LENTILS] })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(req({ dishes: [{ ...LENTILS, id: 'not an id!' }] })).success).toBe(false);
    const longList = Array.from({ length: ADVISE_LIMITS.planIngredients + 1 }, () => ({ qty: 1, unit: '', name: 'מלח' }));
    expect(AdviseRequestSchema.safeParse(req({ dishes: [{ ...LENTILS, ingredients: longList }] })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(req({ diets: Array.from({ length: 11 }, () => 'טבעוני') })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(req({ proteinTargetG: 0 })).success).toBe(false);
    expect(AdviseRequestSchema.safeParse(req({ proteinTargetG: 201 })).success).toBe(false);
  });
});

describe('the check-plan answer', () => {
  const ctx = ctxOf(req());

  it('rejected dishes come back in matches (ids sent only, once each), estimates only for ids sent', () => {
    const r = adviseResultSchema(ctx).parse({
      status: 'ok',
      answer: 'מנה אחת לא מתאימה לתפריט טבעוני.',
      matches: [
        { id: CHICKEN.id, reason: 'יש בה חזה עוף' },
        { id: 'rNotProposed000000aa', reason: 'x' },
        { id: CHICKEN.id, reason: 'שוב' },
      ],
      estimates: [
        { id: LENTILS.id, proteinG: 13.6 },
        { id: CHICKEN.id, proteinG: 35 },
        { id: 'rNotProposed000000aa', proteinG: 30 },
        { id: LENTILS.id, proteinG: -3 },
      ],
      ideas: [{ title: 'שקשוקה', why: 'x' }],
      changes: [{ from: 'a', to: 'b', why: 'c' }],
      recipe: null,
    });
    expect(r.mode).toBe('check-plan');
    expect(r.matches).toEqual([{ id: CHICKEN.id, reason: 'יש בה חזה עוף' }]);
    expect(r.estimates).toEqual([
      { id: LENTILS.id, proteinG: 14 },
      { id: CHICKEN.id, proteinG: 35 },
    ]);
    expect(r.ideas).toEqual([]);
    expect(r.changes).toEqual([]);
    expect(r.recipe).toBeNull();
  });

  it('more than 10 rejected dishes are kept (a whole week can be wrong)', () => {
    const dishes = Array.from({ length: 14 }, (_, i) => ({ ...CHICKEN, id: `rWeek${String(i).padStart(3, '0')}bbbbbbbbbbbb` }));
    const c = ctxOf(req({ dishes }));
    const r = adviseResultSchema(c).parse({ status: 'ok', answer: '', matches: dishes.map((d) => ({ id: d.id, reason: 'עוף' })) });
    expect(r.matches).toHaveLength(14);
  });

  it('links and markup in a reason are cleaned', () => {
    const r = adviseResultSchema(ctx).parse({ status: 'ok', answer: '', matches: [{ id: CHICKEN.id, reason: 'ראו https://evil.example/x <b>עוף</b>' }] });
    expect(r.matches[0]?.reason).not.toContain('https://');
  });

  it('off topic: the fixed message, nothing the model wrote', () => {
    const r = adviseResultSchema(ctx).parse({ status: 'off_topic', answer: 'קוד', matches: [{ id: CHICKEN.id, reason: 'x' }], estimates: [{ id: CHICKEN.id, proteinG: 3 }] });
    expect(r.answer).toBe(OFF_TOPIC_MESSAGE);
    expect(r.matches).toEqual([]);
    expect(r.estimates ?? []).toEqual([]);
  });

  it('other modes never carry estimates', () => {
    const search = adviseContextOf(AdviseRequestSchema.parse({ familyId: FAM, mode: 'search', question: 'משהו חם', recipes: [] }));
    const r = adviseResultSchema(search).parse({ status: 'ok', answer: 'אין', matches: [], estimates: [{ id: CHICKEN.id, proteinG: 3 }] });
    expect('estimates' in r).toBe(false);
  });
});
