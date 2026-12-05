import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'home' }
  | { name: 'family' }
  /** 1113b: open another family book (creators only; others get an explanation). */
  | { name: 'familyNew' }
  | { name: 'invite'; familyId: string; inviteId: string }
  | { name: 'bookInvite'; inviteId: string }
  | { name: 'demo' }
  | { name: 'demoRecipe'; id: string }
  | { name: 'recipe'; id: string }
  | { name: 'recipeEdit'; id: string }
  | { name: 'layoutEdit'; id: string }
  /** `?d=<pendingId>`: the draft of a new recipe whose save failed (editorDraft.ts `pendingDraftSlot`). */
  | { name: 'recipeNew'; draftId?: string }
  | { name: 'trash' }
  | { name: 'categories' }
  | { name: 'calculators' }
  | { name: 'cook'; id: string; /** The servings chosen on the recipe page, 1 to 200 (UX C5). */ servings?: number }
  | { name: 'shabbat' }
  | { name: 'import' }
  | { name: 'advisor' }
  | { name: 'shopping'; listId: string | null; addRecipeId: string | null }
  | { name: 'planner'; weekId: string | null }
  | { name: 'book' }
  | { name: 'account' }
  /** Phase 8a: public legal documents (src/legal/content.ts). */
  | { name: 'legal'; doc: 'terms' | 'privacy' | 'ai' | 'accessibility' }
  | { name: 'usage' }
  /** The help page (src/help/content.ts): public, readable signed out too. */
  | { name: 'help' }
  | { name: 'notFound' };

const ID = '([A-Za-z0-9_-]{1,128})';

export function parseRoute(hash: string): Route {
  const h = hash.replace(/^#/, '') || '/';
  if (h === '/') return { name: 'home' };
  if (h === '/family') return { name: 'family' };
  if (h === '/family/new') return { name: 'familyNew' };
  if (h === '/demo') return { name: 'demo' };
  if (h === '/trash') return { name: 'trash' };
  if (h === '/categories') return { name: 'categories' };
  if (h === '/calculators') return { name: 'calculators' };
  if (h === '/shabbat') return { name: 'shabbat' };
  if (h === '/import') return { name: 'import' };
  if (h === '/advisor') return { name: 'advisor' };
  if (h === '/shopping') return { name: 'shopping', listId: null, addRecipeId: null };
  if (h === '/planner') return { name: 'planner', weekId: null };
  const week = /^\/planner\/(20\d{2}-W(?:0[1-9]|[1-4]\d|5[0-3]))$/.exec(h);
  if (week?.[1]) return { name: 'planner', weekId: week[1] };
  if (h === '/book') return { name: 'book' };
  if (h === '/account') return { name: 'account' };
  if (h === '/privacy' || h === '/accessibility' || h === '/terms' || h === '/ai') return { name: 'legal', doc: h.slice(1) as 'terms' | 'privacy' | 'ai' | 'accessibility' };
  if (h === '/usage') return { name: 'usage' };
  if (h === '/help') return { name: 'help' };
  let s = new RegExp(`^/shopping/add/${ID}$`).exec(h);
  if (s?.[1]) return { name: 'shopping', listId: null, addRecipeId: s[1] };
  s = new RegExp(`^/shopping/${ID}$`).exec(h);
  if (s?.[1]) return { name: 'shopping', listId: s[1], addRecipeId: null };
  if (h === '/recipe/new') return { name: 'recipeNew' };
  const fresh = /^\/recipe\/new\?(.*)$/.exec(h);
  if (fresh) {
    const values = new URLSearchParams(fresh[1] ?? '').getAll('d');
    const raw = values.length === 1 ? (values[0] ?? '') : '';
    return /^[A-Za-z0-9_-]{1,128}$/.test(raw) ? { name: 'recipeNew', draftId: raw } : { name: 'recipeNew' };
  }
  let m = new RegExp(`^/recipe/${ID}$`).exec(h);
  if (m?.[1]) return { name: 'recipe', id: m[1] };
  m = new RegExp(`^/recipe/${ID}/edit$`).exec(h);
  if (m?.[1]) return { name: 'recipeEdit', id: m[1] };
  m = new RegExp(`^/recipe/${ID}/layout$`).exec(h);
  if (m?.[1]) return { name: 'layoutEdit', id: m[1] };
  // UX C5: `?s=<n>` carries the servings chosen on the recipe page (1 to 200; anything else is ignored).
  m = new RegExp(`^/recipe/${ID}/cook(?:\\?(.*))?$`).exec(h);
  if (m?.[1]) {
    const values = new URLSearchParams(m[2] ?? '').getAll('s');
    const raw = values.length === 1 ? (values[0] ?? '') : '';
    const servings = /^\d{1,3}$/.test(raw) ? Number(raw) : 0;
    return { name: 'cook', id: m[1], ...(servings >= 1 && servings <= 200 ? { servings } : {}) };
  }
  m =new RegExp(`^/demo/recipe/${ID}$`).exec(h);
  if (m?.[1]) return { name: 'demoRecipe', id: m[1] };
  m = new RegExp(`^/invite/${ID}/${ID}$`).exec(h);
  if (m?.[1] && m[2]) return { name: 'invite', familyId: m[1], inviteId: m[2] };
  m = new RegExp(`^/book-invite/${ID}$`).exec(h);
  if (m?.[1]) return { name: 'bookInvite', inviteId: m[1] };
  return { name: 'notFound' };
}

/**
 * One page at a time may block navigation (the editor with unsaved changes). The guard runs before
 * React sees the new hash: returning false puts the old hash back, so the page never unmounts.
 */
type Guard = (nextHash: string) => boolean;
let guard: Guard | null = null;
let lastHash = typeof window === 'undefined' ? '' : window.location.hash;

export function setNavigationGuard(g: Guard | null): void {
  guard = g;
}

/** True while a page holds unsaved changes (it has set a guard): the app must not reload by itself. */
export function hasNavigationGuard(): boolean {
  return guard !== null;
}

/** Navigates even if a guard is set (after the person chose to leave). */
export function forceNavigate(hash: string): void {
  guard = null;
  window.location.hash = hash;
}

const listeners = new Set<() => void>();
function onHashChange() {
  const next = window.location.hash;
  if (guard && next !== lastHash && !guard(next)) {
    window.history.replaceState(null, '', lastHash || '#/');
    return;
  }
  lastHash = next;
  for (const cb of listeners) cb();
}

function subscribe(cb: () => void) {
  if (!listeners.size) {
    lastHash = window.location.hash;
    window.addEventListener('hashchange', onHashChange);
  }
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
    if (!listeners.size) window.removeEventListener('hashchange', onHashChange);
  };
}

export function useHash(): string {
  return useSyncExternalStore(subscribe, () => window.location.hash, () => '');
}
