import { describe, expect, it } from 'vitest';
import { parseRoute } from './router';

describe('parseRoute', () => {
  it('parses known routes', () => {
    expect(parseRoute('')).toEqual({ name: 'home' });
    expect(parseRoute('#/')).toEqual({ name: 'home' });
    expect(parseRoute('#/family')).toEqual({ name: 'family' });
    expect(parseRoute('#/family/new')).toEqual({ name: 'familyNew' });
    expect(parseRoute('#/demo')).toEqual({ name: 'demo' });
    expect(parseRoute('#/demo/recipe/r_7fK2mQ9xLp')).toEqual({ name: 'demoRecipe', id: 'r_7fK2mQ9xLp' });
    expect(parseRoute('#/invite/fA7kQ2mZ9xLp3Rt8Wv1N/iV3pWq8Rt2Ys6Ux0Zb4N')).toEqual({
      name: 'invite',
      familyId: 'fA7kQ2mZ9xLp3Rt8Wv1N',
      inviteId: 'iV3pWq8Rt2Ys6Ux0Zb4N',
    });
    expect(parseRoute('#/book-invite/bI1nVt4Xe7Ra0Kq3Mz6Y')).toEqual({ name: 'bookInvite', inviteId: 'bI1nVt4Xe7Ra0Kq3Mz6Y' });
    expect(parseRoute('#/book-invite/a/b')).toEqual({ name: 'notFound' });
    expect(parseRoute('#/book-invite/../x')).toEqual({ name: 'notFound' });
  });
  it('parses recipe, editor, trash and categories routes', () => {
    expect(parseRoute('#/recipe/new')).toEqual({ name: 'recipeNew' });
    // Fable final review M2: the way back to the draft of a save that failed (`new.<pendingId>`).
    expect(parseRoute('#/recipe/new?d=rPendingA00000000001')).toEqual({ name: 'recipeNew', draftId: 'rPendingA00000000001' });
    expect(parseRoute('#/recipe/new?d=../x')).toEqual({ name: 'recipeNew' });
    expect(parseRoute('#/recipe/new?d=a&d=b')).toEqual({ name: 'recipeNew' });
    expect(parseRoute('#/recipe/new?x=1')).toEqual({ name: 'recipeNew' });
    expect(parseRoute('#/recipe/rC8mWq2Lp5Zx1Vb7Nk3T')).toEqual({ name: 'recipe', id: 'rC8mWq2Lp5Zx1Vb7Nk3T' });
    expect(parseRoute('#/recipe/rC8mWq2Lp5Zx1Vb7Nk3T/edit')).toEqual({ name: 'recipeEdit', id: 'rC8mWq2Lp5Zx1Vb7Nk3T' });
    expect(parseRoute('#/recipe/rC8mWq2Lp5Zx1Vb7Nk3T/layout')).toEqual({ name: 'layoutEdit', id: 'rC8mWq2Lp5Zx1Vb7Nk3T' });
    expect(parseRoute('#/trash')).toEqual({ name: 'trash' });
    expect(parseRoute('#/categories')).toEqual({ name: 'categories' });
    expect(parseRoute('#/calculators')).toEqual({ name: 'calculators' });
    expect(parseRoute('#/help')).toEqual({ name: 'help' });
    expect(parseRoute('#/help/x')).toEqual({ name: 'notFound' });
    expect(parseRoute('#/shabbat')).toEqual({ name: 'shabbat' });
    expect(parseRoute('#/recipe/rC8mWq2Lp5Zx1Vb7Nk3T/cook')).toEqual({ name: 'cook', id: 'rC8mWq2Lp5Zx1Vb7Nk3T' });
    expect(parseRoute('#/recipe/x/cook/y')).toEqual({ name: 'notFound' });
  });
  it('UX C5: cook mode takes the chosen servings as ?s=<n>, 1 to 200; anything else falls back to the recipe\'s own', () => {
    const id = 'rC8mWq2Lp5Zx1Vb7Nk3T';
    const cook = (q: string) => parseRoute(`#/recipe/${id}/cook${q}`);
    expect(cook('?s=12')).toEqual({ name: 'cook', id, servings: 12 });
    expect(cook('?s=1')).toEqual({ name: 'cook', id, servings: 1 });
    expect(cook('?s=200')).toEqual({ name: 'cook', id, servings: 200 });
    expect(cook('?s=12&x=7')).toEqual({ name: 'cook', id, servings: 12 });
    expect(cook('?x=7&s=6')).toEqual({ name: 'cook', id, servings: 6 });
    expect(cook('?s=012')).toEqual({ name: 'cook', id, servings: 12 });
    for (const bad of ['?s=0', '?s=201', '?s=-3', '?s=1.5', '?s=abc', '?s=', '?s', '?', '?s=12abc', '?s=1e2', '?s=%20', '?s=9999999999', '?s=12&s=13']) {
      expect(cook(bad), bad).toEqual({ name: 'cook', id });
    }
    // The same path without a query is the plain route; another page never takes the parameter.
    expect(cook('')).toEqual({ name: 'cook', id });
    expect(parseRoute(`#/recipe/${id}?s=12`)).toEqual({ name: 'notFound' });
  });
  it('parses the Phase 6 advisor and shopping-list routes', () => {
    expect(parseRoute('#/advisor')).toEqual({ name: 'advisor' });
    expect(parseRoute('#/shopping')).toEqual({ name: 'shopping', listId: null, addRecipeId: null });
    expect(parseRoute('#/shopping/lWeek7Kq2LmZ0aTqXy12')).toEqual({ name: 'shopping', listId: 'lWeek7Kq2LmZ0aTqXy12', addRecipeId: null });
    expect(parseRoute('#/shopping/add/rC8mWq2Lp5Zx1Vb7Nk3T')).toEqual({ name: 'shopping', listId: null, addRecipeId: 'rC8mWq2Lp5Zx1Vb7Nk3T' });
    expect(parseRoute('#/shopping/../x')).toEqual({ name: 'notFound' });
    expect(parseRoute('#/shopping/add/a/b')).toEqual({ name: 'notFound' });
  });
  it('parses the Phase 7 routes', () => {
    expect(parseRoute('#/planner')).toEqual({ name: 'planner', weekId: null });
    expect(parseRoute('#/planner/2026-W46')).toEqual({ name: 'planner', weekId: '2026-W46' });
    expect(parseRoute('#/planner/2026-W99')).toEqual({ name: 'notFound' });
    expect(parseRoute('#/planner/next')).toEqual({ name: 'notFound' });
    expect(parseRoute('#/book')).toEqual({ name: 'book' });
    expect(parseRoute('#/account')).toEqual({ name: 'account' });
    expect(parseRoute('#/privacy')).toEqual({ name: 'legal', doc: 'privacy' });
    expect(parseRoute('#/accessibility')).toEqual({ name: 'legal', doc: 'accessibility' });
    expect(parseRoute('#/terms')).toEqual({ name: 'legal', doc: 'terms' });
    expect(parseRoute('#/ai')).toEqual({ name: 'legal', doc: 'ai' });
    expect(parseRoute('#/legal')).toEqual({ name: 'notFound' });
    expect(parseRoute('#/usage')).toEqual({ name: 'usage' });
  });
  it('rejects junk and path tricks', () => {
    expect(parseRoute('#/recipe/../edit')).toEqual({ name: 'notFound' });
    expect(parseRoute('#/recipe/a/delete')).toEqual({ name: 'notFound' });
    expect(parseRoute('#/invite/a/b/c')).toEqual({ name: 'notFound' });
    expect(parseRoute('#/invite/../x')).toEqual({ name: 'notFound' });
    expect(parseRoute('#/מתכון')).toEqual({ name: 'notFound' });
  });
});
