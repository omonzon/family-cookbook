import { LABEL_PROBLEM_TEXT, ORDER_STEP, RECIPE_FIELD, orderAt, type ListId, type OptionItem, type LabelProblem } from '../model/options';

/** The slice of a recipe that decides whether an option is "in use". */
export interface UsageRecipe {
  deletedAt: Date | null;
  courseIds: readonly string[];
  mainIngredientIds: readonly string[];
  cuisineIds: readonly string[];
  dietIds: readonly string[];
  occasionIds: readonly string[];
  ingredientGroups: readonly { items: readonly { unitId: string | null }[] }[];
}

/** How many live (not in the trash) recipes use each option id of a list. A recipe counts once per id. */
export function usageCounts(recipes: readonly UsageRecipe[], list: ListId): Map<string, number> {
  const counts = new Map<string, number>();
  for (const r of recipes) {
    if (r.deletedAt) continue;
    const used = new Set<string>();
    if (list === 'unit') {
      for (const g of r.ingredientGroups) for (const i of g.items) if (i.unitId) used.add(i.unitId);
    } else if (list === 'aisle' || list === 'meal') {
      // Aisles belong to shopping-list items, meals to weekly plans, not recipes: a deleted aisle
      // leaves its items unsorted, and a deleted meal's recipes show under "ארוחה שהוסרה".
      continue;
    } else {
      for (const id of r[RECIPE_FIELD[list]]) used.add(id);
    }
    for (const id of used) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  return counts;
}

export function usageText(n: number): string {
  if (n <= 0) return 'לא בשימוש במתכונים';
  if (n === 1) return 'בשימוש במתכון אחד';
  return `בשימוש ב־${n} מתכונים`;
}

export type RemovalAction = 'delete' | 'archive-in-use' | 'archive-system';

/** Used or built-in items are archived (recipes keep pointing at them); only free, custom ones are deleted. */
export function removalAction(item: Pick<OptionItem, 'systemKey'>, usedIn: number): RemovalAction {
  if (usedIn > 0) return 'archive-in-use';
  if (item.systemKey !== null) return 'archive-system';
  return 'delete';
}

/** Order for a new item at the end of the list (archived items count, so it never lands among them). */
export function nextOrder(items: readonly Pick<OptionItem, 'order'>[]): number {
  if (items.length === 0) return ORDER_STEP;
  return Math.max(...items.map((i) => i.order)) + ORDER_STEP;
}

/** Active items in the given id order; unknown ids are dropped and items missing from `ids` follow in their own order. */
export function applyOrder<T extends Pick<OptionItem, 'id'>>(active: readonly T[], ids: readonly string[]): T[] {
  const byId = new Map(active.map((i) => [i.id, i]));
  const out: T[] = [];
  const seen = new Set<string>();
  for (const id of ids) {
    const it = byId.get(id);
    if (it && !seen.has(id)) {
      out.push(it);
      seen.add(id);
    }
  }
  for (const it of active) if (!seen.has(it.id)) out.push(it);
  return out;
}

export type MovePlan =
  | { kind: 'none' }
  | { kind: 'set'; id: string; order: number; ids: string[] }
  | { kind: 'renumber'; sorted: OptionItem[]; ids: string[] };

/**
 * What to write when `id` moves to `newIndex` in the displayed (active) list.
 * `full` is every item of the list (archived too) in stored order; `displayedIds` the active ids as shown.
 */
export function planMove(full: readonly OptionItem[], displayedIds: readonly string[], id: string, newIndex: number): MovePlan {
  const oldIndex = displayedIds.indexOf(id);
  if (oldIndex === -1 || newIndex < 0 || newIndex >= displayedIds.length || newIndex === oldIndex) return { kind: 'none' };

  const without = displayedIds.filter((x) => x !== id);
  const ids = [...without.slice(0, newIndex), id, ...without.slice(newIndex)];
  const byId = new Map(full.map((i) => [i.id, i]));
  const neighbours = without.flatMap((x) => {
    const it = byId.get(x);
    return it ? [it] : [];
  });

  // After an unconfirmed earlier move the shown order can disagree with the stored orders: renumber then.
  const monotonic = neighbours.every((n, i) => i === 0 || n.order >= (neighbours[i - 1] as OptionItem).order);
  const order = monotonic ? orderAt(neighbours, newIndex) : null;
  if (order !== null) return { kind: 'set', id, order, ids };

  // Archived items stay right after the active item that preceded them.
  const archivedAfter = new Map<string | null, OptionItem[]>();
  let anchor: string | null = null;
  for (const it of full) {
    if (it.archived) archivedAfter.set(anchor, [...(archivedAfter.get(anchor) ?? []), it]);
    else anchor = it.id;
  }
  const sorted: OptionItem[] = [...(archivedAfter.get(null) ?? [])];
  for (const x of ids) {
    const it = byId.get(x);
    if (it) sorted.push(it, ...(archivedAfter.get(x) ?? []));
  }
  return { kind: 'renumber', sorted, ids };
}

export interface FormProblem {
  text: string;
  /** Set when the clashing item sits in the archive, so the UI can offer to bring it back. */
  archivedClashId: string | null;
}

export function describeProblem(check: { problem: LabelProblem; clash?: OptionItem } | null): FormProblem | null {
  if (!check) return null;
  if (check.problem !== 'duplicate' || !check.clash) return { text: LABEL_PROBLEM_TEXT[check.problem], archivedClashId: null };
  const base = `${LABEL_PROBLEM_TEXT.duplicate}: "${check.clash.label}".`;
  return check.clash.archived
    ? { text: `${base} הוא נמצא בארכיון.`, archivedClashId: check.clash.id }
    : { text: base, archivedClashId: null };
}

/** Hebrew screen-reader messages for dragging, built from the list as currently shown. */
export function dragAnnouncements(list: readonly { id: string; label: string }[]) {
  const label = (id: string) => list.find((i) => i.id === id)?.label ?? '';
  const position = (id: string) => `במקום ${list.findIndex((i) => i.id === id) + 1} מתוך ${list.length}`;
  return {
    start: (id: string) => `הרמתם את ${label(id)}. השתמשו בחצים למעלה ולמטה כדי להזיז, ורווח כדי להניח.`,
    over: (id: string, overId: string | null) =>
      overId ? `${label(id)} נמצא כעת ${position(overId)}.` : `${label(id)} מחוץ לרשימה.`,
    end: (id: string, overId: string | null) =>
      overId ? `${label(id)} הונח ${position(overId)}.` : `${label(id)} הונח במקומו המקורי.`,
    cancel: (id: string) => `הגרירה בוטלה. ${label(id)} חזר למקומו.`,
  };
}
