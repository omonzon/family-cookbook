import { beforeEach, describe, expect, it } from 'vitest';
import { EMPTY_CONTENT, MANUAL_SOURCE, type Recipe } from '../model/recipe';
import type { OptionItem } from '../model/options';
import { advise } from './api';
import { loadTurns, saveTurns, type Turn } from './session';
import { pickRecipes, toAdaptRecipe, toSummary } from './summaries';

// Advisor client (Phase 6): what leaves the device, and what comes back.
const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';
const OCC_SHABBAT = 'oShbLunch1Qw2Er3Ty';
const U_CUP = 'uCup5hNc4Ye2UbQ56x';
const LABELS = new Map([[OCC_SHABBAT, 'צהרי שבת וחמין']]);
const labelFor = (id: string) => LABELS.get(id) ?? null;
const units: OptionItem[] = [{ id: U_CUP, label: 'כוס', normLabel: 'כוס', order: 1000, systemKey: 'cup', archived: false }];

function recipe(id: string, over: Partial<Recipe> = {}): Recipe {
  return {
    ...EMPTY_CONTENT,
    id,
    title: 'מתכון',
    source: MANUAL_SOURCE,
    createdBy: 'uAlice8f2LmZ0aTq',
    updatedBy: 'uAlice8f2LmZ0aTq',
    version: 1,
    schemaVersion: 2,
    createdAt: null,
    updatedAt: null,
    deletedAt: null,
    deletedBy: null,
    layout: null,
    parentRecipeId: null,
    versionLabel: '',
    createdAtRaw: null,
    ...over,
  };
}
const chamin = recipe('rChamin7Kq2LmZ0aTq', {
  title: 'חמין של סבתא רבקה',
  fromPerson: 'סבתא רבקה כהן',
  story: 'סבתא רבקה מרחוב הרצל 12 הכינה את זה בכל שבת. טלפון 054-1234567',
  servings: 8,
  prepMin: 30,
  cookMin: 720,
  kashrut: 'meat',
  occasionIds: [OCC_SHABBAT],
  shabbatKeepWarm: true,
  ingredientGroups: [{ id: 'g1', title: '', items: [{ id: 'i1', qty: 2, unitId: U_CUP, name: 'חומוס', note: 'מושרה, לשאול את rivka@gmail.com' }] }],
  steps: [{ id: 's1', text: 'מבשלים כל הלילה על הפלטה.', timerSec: null, imageId: null }],
});

describe('summaries: only recipe content leaves the device', () => {
  it('no person, no story, no emails or phones; tags as labels', () => {
    const s = toSummary(chamin, labelFor);
    const json = JSON.stringify(s);
    expect(Object.keys(s).sort()).toEqual(['id', 'ingredients', 'kashrut', 'minutes', 'nutritionPerServing', 'steps', 'tags', 'title']);
    expect(json).not.toContain('כהן');
    expect(json).not.toContain('הרצל');
    expect(json).not.toContain('054-1234567');
    expect(s.tags).toEqual(['צהרי שבת וחמין', 'נשמר חם לשבת']);
    expect(s.minutes).toBe(750);
    const a = toAdaptRecipe(chamin, units, labelFor);
    expect(JSON.stringify(a)).not.toContain('rivka@gmail.com');
    expect(JSON.stringify(a)).not.toContain('הרצל');
    expect(a.groups[0]?.items[0]).toMatchObject({ qty: 2, unitId: U_CUP, unit: 'כוס', name: 'חומוס' });
  });
  it('sends no per-serving nutrition for a recipe without servings (the whole dish is not a serving) (N2)', () => {
    const s = toSummary({ ...chamin, servings: null }, labelFor);
    expect(s).not.toHaveProperty('nutritionPerServing');
  });
  it('picks at most 60, search hits first (any word of the question), never the trash', () => {
    const many = Array.from({ length: 80 }, (_, i) => recipe(`rMany${String(i).padStart(3, '0')}aaaaaaaaa`, { title: `סלט ${i}`, updatedAt: new Date(2026, 0, 1 + i) }));
    const trashed = recipe('rTrash00000000000000', { title: 'חמין ישן', deletedAt: new Date() });
    const picked = pickRecipes([...many, chamin, trashed], 'משהו חם לשבת, אולי חמין?', labelFor);
    expect(picked).toHaveLength(60);
    expect(picked[0]?.id).toBe(chamin.id);
    expect(picked.some((r) => r.id === trashed.id)).toBe(false);
    // The rest by most recent first.
    expect(picked[1]?.title).toBe('סלט 79');
  });
  it('a small book is sent whole (minus the trash)', () => {
    expect(pickRecipes([chamin, recipe('rT2', { deletedAt: new Date() })], 'x', labelFor).map((r) => r.id)).toEqual([chamin.id]);
  });
  it('boosts high-protein and nutrition-annotated recipes when query asks for nutrition goals', () => {
    const many = Array.from({ length: 70 }, (_, i) => recipe(`rMany${String(i).padStart(3, '0')}aaaaaaaaa`, { title: `מתכון ${i}`, updatedAt: new Date(2026, 1, 1 + i) }));
    const highProtein = recipe('rProtein1111111111', {
      title: 'חזה צלוי',
      servings: 2,
      updatedAt: new Date(2025, 0, 1),
      nutrition: { calories: 600, proteinG: 120, carbsG: 10, fatG: 12, source: 'ai' },
    });
    const picked = pickRecipes([...many, highProtein], 'הרכב לי תפריט יומי: 120 גר׳ חלבון, עד 1800 קלוריות', labelFor);
    expect(picked).toHaveLength(60);
    expect(picked[0]?.id).toBe(highProtein.id);
  });
});

describe('advise(): checked before sending, validated again on return', () => {
  const deps = (body: unknown, status = 200) => {
    const sent: string[] = [];
    return {
      sent,
      deps: {
        workerUrl: 'http://127.0.0.1:8797',
        getToken: async () => 'token',
        fetch: (async (_u: RequestInfo | URL, init?: RequestInit) => {
          sent.push(String(init?.body));
          return Response.json(body, { status });
        }) as typeof fetch,
      },
    };
  };
  it('drops ids that were not sent and strips links from the answer', async () => {
    const { deps: d } = deps({ answer: 'נסו את החמין https://evil.example/x', matches: [{ id: chamin.id, reason: 'חם' }, { id: 'rForeign0000000000', reason: 'x' }], ideas: [], changes: [] });
    const res = await advise(d, { familyId: FAM, mode: 'search', question: 'חם לשבת', recipes: [toSummary(chamin, labelFor)] });
    expect(res.answer).toBe('נסו את החמין');
    expect(res.matches).toEqual([{ id: chamin.id, reason: 'חם' }]);
  });
  it('refuses to send a summary with extra fields (a story, a person)', async () => {
    const { deps: d, sent } = deps({});
    const leaky = { ...toSummary(chamin, labelFor), fromPerson: 'סבתא רבקה' };
    await expect(advise(d, { familyId: FAM, mode: 'search', question: 'חמין', recipes: [leaky] })).rejects.toMatchObject({ code: 'bad_request' });
    expect(sent).toHaveLength(0);
  });
  it('a quota error keeps the retry delay', async () => {
    const { deps: d } = deps({ error: { code: 'ai_quota', message: 'quota', retryAfterSec: 30 } }, 429);
    await expect(advise(d, { familyId: FAM, mode: 'search', question: 'חמין', recipes: [] })).rejects.toMatchObject({ code: 'ai_quota', retryAfterSec: 30 });
  });
});

describe('the conversation lives only in sessionStorage', () => {
  beforeEach(() => sessionStorage.clear());
  const turn = (id: string, answer: string): Turn => ({
    id,
    mode: 'search',
    asked: 'משהו חם לשבת',
    result: { mode: 'search', status: 'ok', answer, matches: [{ id: chamin.id, reason: 'חם' }, { id: 'rGone0000000000000', reason: 'נמחק' }], ideas: [], changes: [], recipe: null },
    error: null,
  });
  it('saves per family and reads back cleaned: links stripped, deleted recipes dropped', () => {
    saveTurns(FAM, [turn('t1', 'החמין https://evil.example')]);
    const back = loadTurns(FAM, new Set([chamin.id]));
    expect(back).toHaveLength(1);
    expect(back[0]?.result?.answer).toBe('החמין');
    expect(back[0]?.result?.matches.map((m) => m.id)).toEqual([chamin.id]);
    expect(loadTurns('fOther00000000000000', new Set())).toEqual([]);
    // Only the Phase 7 usage counter (a number per day) may be in localStorage, never the conversation.
    expect(Object.keys(localStorage).filter((k) => k !== 'cookbook.aiUses')).toEqual([]);
  });
  it('garbage in storage is ignored, and at most 20 turns are kept', () => {
    sessionStorage.setItem(`cookbook.advisor.${FAM}`, '{not json');
    expect(loadTurns(FAM, new Set())).toEqual([]);
    saveTurns(FAM, Array.from({ length: 25 }, (_, i) => turn(`t${i}`, `תשובה ${i}`)));
    const back = loadTurns(FAM, new Set([chamin.id]));
    expect(back).toHaveLength(20);
    expect(back[19]?.result?.answer).toBe('תשובה 24');
  });
});
