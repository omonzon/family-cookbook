import type { User } from 'firebase/auth';
import { deleteField, doc, getDoc, getDocs, onSnapshot, serverTimestamp, setDoc, type FirestoreError } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from '../firebase/db';
import type { OptionItem } from '../model/options';
import type { Recipe } from '../model/recipe';
import { addRecipes, itemsRef } from '../shopping/api';
import type { ShoppingItem } from '../shopping/merge';
import { addToSlot, encodeCells, planRecipeIds, readPlan, slotAvailability, type Cells, type MealRefs, type SlotAvailability } from './week';

// families/{f}/plans/{weekId} (Phase 7 item 3, v2 since 1113b item 2). Live; one or two meals are
// written at a time as a merge, so two editors planning different meals never overwrite each other.

const planRef = (f: string, weekId: string) => doc(db, 'families', f, 'plans', weekId);

export type LivePlan = { status: 'loading' } | { status: 'ready'; cells: Cells; legacy: boolean } | { status: 'error'; error: FirestoreError };

export function usePlan(familyId: string, weekId: string, refs: MealRefs): LivePlan {
  const key = `${familyId}/${weekId}`;
  const [state, setState] = useState<{ key: string; data: unknown; error: FirestoreError | null; ready: boolean }>({ key: '', data: undefined, error: null, ready: false });
  useEffect(
    () =>
      onSnapshot(
        planRef(familyId, weekId),
        (snap) => setState({ key, data: snap.data(), error: null, ready: true }),
        (error) => setState({ key, data: undefined, error, ready: true }),
      ),
    [key, familyId, weekId],
  );
  if (state.key !== key || !state.ready) return { status: 'loading' };
  if (state.error) return { status: 'error', error: state.error };
  // Read with the current meal ids: a v1 week maps onto this family's lunch and dinner.
  return { status: 'ready', ...readPlan(state.data, refs) };
}

/**
 * Writes the changed meals (not awaited by the UI: the local cache applies it at once). A v1 week
 * is replaced whole by its v2 form; afterwards only the changed meals are merged (an emptied meal
 * is deleted from the map).
 */
export function writeCells(user: User, familyId: string, weekId: string, all: Cells, changed: readonly string[], legacy: boolean): Promise<void> {
  const meta = { updatedBy: user.uid, updatedAt: serverTimestamp(), schemaVersion: 2 };
  if (legacy) {
    const slots = Object.fromEntries(Object.entries(encodeCells(all)).filter((e): e is [string, string] => e[1] !== null));
    return setDoc(planRef(familyId, weekId), { slots, ...meta });
  }
  const enc = encodeCells(Object.fromEntries(changed.map((k) => [k, all[k] ?? []])));
  const slots = Object.fromEntries(Object.entries(enc).map(([k, v]) => [k, v ?? deleteField()]));
  return setDoc(planRef(familyId, weekId), { slots, ...meta }, { merge: true });
}

/**
 * The recipe ids planned in some weeks (the automatic planner avoids the previous two). Read once,
 * from the server or the local cache; a week that can't be read counts as empty.
 */
export async function readWeeksRecipeIds(familyId: string, weekIds: readonly string[], refs: MealRefs): Promise<string[]> {
  const snaps = await Promise.all(weekIds.map((w) => getDoc(planRef(familyId, w)).catch(() => null)));
  return [...new Set(snaps.flatMap((s) => (s?.exists() ? planRecipeIds(readPlan(s.data(), refs).cells) : [])))];
}

/**
 * UX C4: adds one recipe to one meal of a week from outside the planner (the recipe page). Reads
 * the week once (the server, or the local cache offline), checks the limits, and merges that meal
 * only, like the planner does. The write is not awaited here: `written` is its answer.
 */
export async function addRecipeToWeek(
  user: User,
  familyId: string,
  weekId: string,
  key: string,
  recipeId: string,
  refs: MealRefs,
): Promise<{ verdict: SlotAvailability; written: Promise<void> | null }> {
  const snap = await getDoc(planRef(familyId, weekId));
  const { cells, legacy } = readPlan(snap.exists() ? snap.data() : undefined, refs);
  const verdict = slotAvailability(cells, key, recipeId);
  if (verdict !== 'ok') return { verdict, written: null };
  // `written` settles when the server answers; the caller reports a refusal (it is not swallowed here).
  return { verdict, written: writeCells(user, familyId, weekId, addToSlot(cells, key, recipeId), [key], legacy) };
}

/**
 * "Add the week to a shopping list": every planned recipe once, at its own servings, merged with
 * the Phase 6 rules (into a new list, or into an existing list's unchecked items).
 */
export async function addWeekToShopping(
  user: User,
  familyId: string,
  cells: Cells,
  recipes: readonly Recipe[],
  target: { listId: string } | { newListName: string },
  units: readonly OptionItem[],
  aisles: readonly OptionItem[],
): Promise<{ listId: string; added: number; merged: number }> {
  const byId = new Map(recipes.map((r) => [r.id, r]));
  const picks = planRecipeIds(cells)
    .map((id) => byId.get(id))
    .filter((r): r is Recipe => !!r && !r.deletedAt)
    .map((recipe) => ({ recipe, servings: recipe.servings }));
  let existing: ShoppingItem[] = [];
  if ('listId' in target) {
    const snap = await getDocs(itemsRef(familyId, target.listId));
    existing = snap.docs.map((d) => {
      const x = d.data();
      return {
        id: d.id,
        name: typeof x.name === 'string' ? x.name : '',
        qty: typeof x.qty === 'number' ? x.qty : null,
        unitId: typeof x.unitId === 'string' ? x.unitId : null,
        aisleId: typeof x.aisleId === 'string' ? x.aisleId : null,
        checked: x.checked === true,
        fromRecipeIds: Array.isArray(x.fromRecipeIds) ? x.fromRecipeIds.filter((v): v is string => typeof v === 'string') : [],
        addedBy: typeof x.addedBy === 'string' ? x.addedBy : '',
      };
    });
  }
  const res = addRecipes(user, familyId, target, existing, picks, units, aisles);
  // The list page shows the result live; offline the batch is queued and syncs later.
  res.done.catch(() => {});
  return { listId: res.listId, added: res.added, merged: res.merged };
}
