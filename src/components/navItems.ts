import type { Route } from '../router';

// UX B1: what the bottom navigation bar shows. Pure, so it is tested without a browser; the
// "current" entry comes from the parsed route, never from string matching on the hash.

export type NavKey = 'book' | 'shopping' | 'new' | 'planner' | 'advisor';

export interface NavItem {
  key: NavKey;
  label: string;
  hash: string;
  /** True for the page the person is on (`aria-current="page"`). */
  current: boolean;
}

/** Pages that own the whole screen (or sit outside the signed-in shell): the bar is not shown. */
const HIDDEN: ReadonlySet<Route['name']> = new Set<Route['name']>([
  'cook',
  'recipeNew',
  'recipeEdit',
  'layoutEdit',
  // The import's review step is the recipe editor, with its own sticky save bar.
  'import',
  'invite',
  'demo',
  'demoRecipe',
  // Public pages that App renders outside the signed-in shell (signed out too): the bar belongs to the shell,
  // so these never show it. Listed here so that nothing changes if they are ever rendered inside it (UX_PLAN Decisions).
  'calculators',
  'legal',
  'help',
  'notFound',
]);

function currentKey(route: Route): NavKey | null {
  switch (route.name) {
    case 'home':
      return 'book';
    case 'shopping':
      return 'shopping';
    case 'planner':
      return 'planner';
    case 'advisor':
      return 'advisor';
    default:
      return null;
  }
}

/**
 * The entries from the start side (right in RTL): book, shopping, "+", planner, advisor.
 * Viewers get no "+"; `hasAdvisor` is false when no Worker is configured. Null on pages where the
 * bar is hidden.
 */
export function navItems(route: Route, canEdit: boolean, hasAdvisor = true): NavItem[] | null {
  if (HIDDEN.has(route.name)) return null;
  const now = currentKey(route);
  const all: { key: NavKey; label: string; hash: string; show: boolean }[] = [
    { key: 'book', label: 'ספר', hash: '#/', show: true },
    { key: 'shopping', label: 'קניות', hash: '#/shopping', show: true },
    { key: 'new', label: 'מתכון חדש', hash: '#/recipe/new', show: canEdit },
    { key: 'planner', label: 'תכנון', hash: '#/planner', show: true },
    { key: 'advisor', label: 'יועץ', hash: '#/advisor', show: hasAdvisor },
  ];
  return all.filter((i) => i.show).map(({ key, label, hash }) => ({ key, label, hash, current: key === now }));
}
