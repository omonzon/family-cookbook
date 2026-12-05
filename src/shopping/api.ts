import type { User } from 'firebase/auth';
import { Timestamp, collection, doc, orderBy, query, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../firebase/db';
import { useLiveQuery, type Live } from '../families/hooks';
import type { OptionItem } from '../model/options';
import { SHOPPING_LIMITS, aisleIdFor, collectLines, mergeIntoList, type RecipePick, type ShoppingItem, type ShoppingLine } from './merge';

// Shopping lists in Firestore (Phase 6): families/{f}/shoppingLists/{listId} and its items/{id}.
// Real-time through onSnapshot. Writes are not awaited by the UI: with the persistent cache they
// apply locally at once and reach the server when the device is back online.

export interface ShoppingList {
  id: string;
  name: string;
  createdBy: string;
}

export const listsRef = (f: string) => collection(db, 'families', f, 'shoppingLists');
export const listRef = (f: string, l: string) => doc(db, 'families', f, 'shoppingLists', l);
export const itemsRef = (f: string, l: string) => collection(db, 'families', f, 'shoppingLists', l, 'items');
export const itemRef = (f: string, l: string, id: string) => doc(db, 'families', f, 'shoppingLists', l, 'items', id);

export function useShoppingLists(familyId: string | null): Live<ShoppingList[]> {
  return useLiveQuery(
    familyId,
    () => query(listsRef(familyId ?? '-'), orderBy('createdAt', 'desc')),
    (id, d) => ({ id, name: typeof d.name === 'string' ? d.name : '', createdBy: typeof d.createdBy === 'string' ? d.createdBy : '' }),
  );
}

const ids = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const strOrNull = (v: unknown) => (typeof v === 'string' ? v : null);

export function useShoppingItems(familyId: string | null, listId: string | null): Live<ShoppingItem[]> {
  return useLiveQuery(
    familyId && listId ? `${familyId}/${listId}` : null,
    () => itemsRef(familyId ?? '-', listId ?? '-'),
    (id, d) => ({
      id,
      name: typeof d.name === 'string' ? d.name : '',
      qty: typeof d.qty === 'number' && Number.isFinite(d.qty) ? d.qty : null,
      unitId: strOrNull(d.unitId),
      aisleId: strOrNull(d.aisleId),
      checked: d.checked === true,
      fromRecipeIds: ids(d.fromRecipeIds),
      addedBy: typeof d.addedBy === 'string' ? d.addedBy : '',
      addedAtMs: d.addedAt instanceof Timestamp ? d.addedAt.toMillis() : null,
    }),
  );
}

const itemBody = (user: User, line: ShoppingLine) => ({
  name: line.name.slice(0, SHOPPING_LIMITS.itemName),
  qty: line.qty,
  unitId: line.unitId,
  aisleId: line.aisleId,
  checked: false,
  fromRecipeIds: line.fromRecipeIds.slice(0, SHOPPING_LIMITS.fromRecipes),
  addedBy: user.uid,
  addedAt: serverTimestamp(),
  schemaVersion: 1,
});

const listBody = (user: User, name: string) => ({ name: name.trim().slice(0, SHOPPING_LIMITS.name), createdBy: user.uid, createdAt: serverTimestamp(), schemaVersion: 1 });

/** A new, empty list. Returns its id right away (the write may still be on its way). */
export function createList(user: User, familyId: string, name: string): { id: string; done: Promise<void> } {
  const ref = doc(listsRef(familyId));
  const b = writeBatch(db);
  b.set(ref, listBody(user, name));
  return { id: ref.id, done: b.commit() };
}

export const renameList = (familyId: string, listId: string, name: string) => updateDoc(listRef(familyId, listId), { name: name.trim().slice(0, SHOPPING_LIMITS.name) });

/** Deletes a list with its items (one batch; lists hold at most a few hundred items). */
export function deleteList(familyId: string, listId: string, items: readonly ShoppingItem[]): Promise<void> {
  const b = writeBatch(db);
  for (const it of items.slice(0, 450)) b.delete(itemRef(familyId, listId, it.id));
  b.delete(listRef(familyId, listId));
  return b.commit();
}

/**
 * Adds the ingredients of the picked recipes, scaled and merged (with each other and with the
 * list's unchecked items). `listId` null creates a list in the same batch. Returns the list id.
 */
export function addRecipes(
  user: User,
  familyId: string,
  target: { listId: string } | { newListName: string },
  existing: readonly ShoppingItem[],
  picks: readonly RecipePick[],
  units: readonly OptionItem[],
  aisles: readonly OptionItem[],
): { listId: string; added: number; merged: number; waterSkipped: number; done: Promise<void> } {
  const b = writeBatch(db);
  let listId: string;
  if ('listId' in target) {
    listId = target.listId;
  } else {
    const ref = doc(listsRef(familyId));
    listId = ref.id;
    b.set(ref, listBody(user, target.newListName));
  }
  const { lines, waterSkipped } = collectLines(picks, units, aisles);
  const plan = mergeIntoList(existing, lines, units);
  const room = Math.max(0, SHOPPING_LIMITS.items - existing.length);
  const creates = plan.creates.slice(0, room);
  for (const u of plan.updates) b.update(itemRef(familyId, listId, u.id), { qty: u.qty, unitId: u.unitId, fromRecipeIds: u.fromRecipeIds });
  for (const line of creates) b.set(doc(itemsRef(familyId, listId)), itemBody(user, line));
  return { listId, added: creates.length, merged: plan.updates.length, waterSkipped, done: b.commit() };
}

export function addManualItem(user: User, familyId: string, listId: string, name: string, aisleId: string | null | 'auto', aisles: readonly OptionItem[]): Promise<void> {
  const clean = name.trim().slice(0, SHOPPING_LIMITS.itemName);
  const b = writeBatch(db);
  b.set(doc(itemsRef(familyId, listId)), itemBody(user, { name: clean, qty: null, unitId: null, aisleId: aisleId === 'auto' ? aisleIdFor(clean, aisles) : aisleId, fromRecipeIds: [] }));
  return b.commit();
}

/** "Already have it" / bought: the one change viewers may make too. */
export const setChecked = (familyId: string, listId: string, itemId: string, checked: boolean) => updateDoc(itemRef(familyId, listId, itemId), { checked });

export function deleteItems(familyId: string, listId: string, items: readonly Pick<ShoppingItem, 'id'>[]): Promise<void> {
  const b = writeBatch(db);
  for (const it of items.slice(0, 450)) b.delete(itemRef(familyId, listId, it.id));
  return b.commit();
}
