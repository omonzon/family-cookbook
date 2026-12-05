import { describe, expect, it } from 'vitest';
import { OFF_TOPIC_MESSAGE, adviseResultSchema, type AdviseContext } from './adviseSchema';

// Phase 8a item 2: the answer's status field. "off_topic" keeps nothing the model wrote.
const ctx = (mode: AdviseContext['mode']): AdviseContext => ({
  mode,
  recipeIds: new Set(['rChamin7Kq2LmZ0aTq']),
  allowed: { course: new Set(), mainIngredient: new Set(), cuisine: new Set(), diet: new Set(), occasion: new Set(), unit: new Set() },
});

describe('advisor status', () => {
  it('off_topic becomes the fixed Hebrew message with every other field empty', () => {
    const r = adviseResultSchema(ctx('search')).parse({
      status: 'off_topic',
      answer: 'Sure, here is your Python: print(1)',
      matches: [{ id: 'rChamin7Kq2LmZ0aTq', reason: 'x' }],
      ideas: [{ title: 'code', why: 'x' }],
      changes: [{ from: 'a', to: 'b', why: 'c' }],
    });
    expect(r).toEqual({ mode: 'search', status: 'off_topic', answer: OFF_TOPIC_MESSAGE, matches: [], ideas: [], changes: [], recipe: null });
  });
  it('ok keeps the cleaned answer', () => {
    const r = adviseResultSchema(ctx('search')).parse({ status: 'ok', answer: 'חמין של שבת', matches: [{ id: 'rChamin7Kq2LmZ0aTq', reason: 'חם' }], ideas: [], changes: [] });
    expect(r.status).toBe('ok');
    expect(r.matches).toHaveLength(1);
  });
  it('a missing or unknown status counts as on topic (answers kept from before Phase 8)', () => {
    expect(adviseResultSchema(ctx('search')).parse({ answer: 'מרק', matches: [], ideas: [], changes: [] }).status).toBe('ok');
    expect(adviseResultSchema(ctx('search')).parse({ status: 'maybe', answer: 'מרק', matches: [], ideas: [], changes: [] }).status).toBe('ok');
  });
  it('the fixed message names the topics, in Hebrew, and has no link', () => {
    for (const w of ['בישול', 'מתכונים', 'כשרות', 'שבת', 'פסח']) expect(OFF_TOPIC_MESSAGE).toContain(w);
    expect(OFF_TOPIC_MESSAGE).not.toMatch(/https?:|www\./);
  });
});
