import { describe, expect, it } from 'vitest';
import { EMPTY_CONTENT, parseRecipe } from '../model/recipe';
import { FREE_LIMITS, WARN_AT, aiUsesToday, countAiUse, estimateUsage, recipesImportedOn } from './estimate';

const ts = (iso: string) => ({ toDate: () => new Date(iso) });
const r = (id: string, extra: Record<string, unknown> = {}) => parseRecipe(id, { ...EMPTY_CONTENT, title: 'עוגת גבינה של סבתא', version: 1, schemaVersion: 2, ...extra });

describe('usage estimates for the owner', () => {
  const recipes = [
    r('r1', { coverImageId: 'families/f/c1', originalScanIds: ['families/f/s1', 'families/f/s2'], story: 'א'.repeat(2000) }),
    r('r2', { steps: [{ id: 's1', text: 'אופים', timerSec: null, imageId: 'families/f/st1' }] }),
    r('r3', { deletedAt: ts('2026-11-01T00:00:00Z'), coverImageId: 'families/f/c3' }),
  ];
  const u = estimateUsage({ recipes, members: 4, aiToday: 10 });

  it('counts recipes (trash separately), photos and members', () => {
    expect(u.recipes).toBe(2);
    expect(u.inTrash).toBe(1);
    expect(u.photos).toBe(5);
    expect(u.members).toBe(4);
  });
  it('turns counts into shares of the known free limits', () => {
    const ai = u.meters.find((m) => m.id === 'ai');
    expect(ai?.limit).toBe(FREE_LIMITS.geminiRequestsPerDay);
    expect(ai?.share).toBeCloseTo(10 / FREE_LIMITS.geminiRequestsPerDay);
    const storage = u.meters.find((m) => m.id === 'firestoreStorage');
    expect(storage?.value).toBeGreaterThan(2000);
    expect(storage?.warn).toBe(false);
  });
  it('warns at 70%', () => {
    expect(WARN_AT).toBe(0.7);
    const busy = estimateUsage({ recipes, members: 1, aiToday: Math.ceil(FREE_LIMITS.geminiRequestsPerDay * 0.7) });
    expect(busy.meters.find((m) => m.id === 'ai')?.warn).toBe(true);
    const lots = estimateUsage({ recipes: Array.from({ length: 70_000 }, (_, i) => r(`r${i}`, { coverImageId: `families/f/c${i}` })), members: 1, aiToday: 0 });
    expect(lots.meters.find((m) => m.id === 'cloudinaryStorage')?.warn).toBe(true);
  });
});

describe('AI uses today', () => {
  it('counts calls made on this device, per day', () => {
    const store = new Map<string, string>();
    const s = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const day1 = new Date(2026, 10, 7, 9);
    countAiUse(s, day1);
    countAiUse(s, day1);
    expect(aiUsesToday(s, day1)).toBe(2);
    expect(aiUsesToday(s, new Date(2026, 10, 8, 9))).toBe(0);
    countAiUse(s, new Date(2026, 10, 8, 9));
    expect(aiUsesToday(s, new Date(2026, 10, 8, 10))).toBe(1);
  });
  it('estimates the family’s imports today from the recipes themselves', () => {
    const today = new Date(2026, 10, 7, 15);
    const imported = (iso: string) => ({ kind: 'reel', platform: 'instagram', url: null, urlHash: null, author: null, authorUrl: null, importedAt: ts(iso), importedBy: 'u1', extractedFrom: [] });
    const list = [r('a', { source: imported(new Date(2026, 10, 7, 8).toISOString()) }), r('b', { source: imported(new Date(2026, 10, 6, 8).toISOString()) }), r('c')];
    expect(recipesImportedOn(list, today)).toBe(1);
  });
});
