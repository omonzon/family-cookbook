import { collection, deleteDoc, doc, getDocs, serverTimestamp, updateDoc, writeBatch, type WriteBatch } from 'firebase/firestore';
import { db } from '../firebase/db';
import { labelKey } from '../model/normalize';
import { LIST_IDS, OPTIONS_SCHEMA_VERSION, ORDER_STEP, parseOptionItem, seedItems, sortItems, type ListId, type OptionItem } from '../model/options';
import { clearCachedOptions, writeCachedOptions } from '../pwa/localSnapshot';
import type { OptionLists } from './hooks';

export const listRef = (f: string, list: ListId) => doc(db, 'families', f, 'options', list);
export const itemsRef = (f: string, list: ListId) => collection(db, 'families', f, 'options', list, 'items');
export const itemRef = (f: string, list: ListId, id: string) => doc(db, 'families', f, 'options', list, id ? 'items' : 'items', id);

const optionListeners = new Set<() => void>();
export function onOptionsChanged(cb: () => void): () => void {
  optionListeners.add(cb);
  return () => {
    optionListeners.delete(cb);
  };
}
function notifyOptionsChanged(familyId: string): void {
  clearCachedOptions(familyId);
  for (const cb of [...optionListeners]) cb();
}

/** Adds a list's "seeded" marker and its starting items (with system keys) to a batch. */
export function addSeedToBatch(b: WriteBatch, familyId: string, list: ListId): void {
  b.set(listRef(familyId, list), { seededAt: serverTimestamp(), schemaVersion: OPTIONS_SCHEMA_VERSION });
  for (const item of seedItems(list)) b.set(doc(itemsRef(familyId, list)), item);
}

export function addAllSeedsToBatch(b: WriteBatch, familyId: string): void {
  for (const list of LIST_IDS) addSeedToBatch(b, familyId, list);
}

/** Seeds lists that were never seeded (families created before Phase 2). */
export async function seedLists(familyId: string, lists: ListId[]): Promise<void> {
  if (!lists.length) return;
  const b = writeBatch(db);
  for (const list of lists) addSeedToBatch(b, familyId, list);
  await b.commit();
  notifyOptionsChanged(familyId);
}

export async function addOption(familyId: string, list: ListId, rawLabel: string, order: number): Promise<string> {
  const label = rawLabel.trim();
  const ref = doc(itemsRef(familyId, list));
  const b = writeBatch(db);
  b.set(ref, { label, normLabel: labelKey(label), order, systemKey: null, archived: false, schemaVersion: OPTIONS_SCHEMA_VERSION });
  await b.commit();
  notifyOptionsChanged(familyId);
  return ref.id;
}

export async function renameOption(familyId: string, list: ListId, id: string, rawLabel: string): Promise<void> {
  const label = rawLabel.trim();
  await updateDoc(itemRef(familyId, list, id), { label, normLabel: labelKey(label) });
  notifyOptionsChanged(familyId);
}

export async function setOptionOrder(familyId: string, list: ListId, id: string, order: number): Promise<void> {
  await updateDoc(itemRef(familyId, list, id), { order });
  notifyOptionsChanged(familyId);
}

export async function setOptionArchived(familyId: string, list: ListId, id: string, archived: boolean): Promise<void> {
  await updateDoc(itemRef(familyId, list, id), { archived });
  notifyOptionsChanged(familyId);
}

/** 1113b: a meal the weekly planner doesn't show (it stays in the list). */
export async function setOptionHidden(familyId: string, list: ListId, id: string, hidden: boolean): Promise<void> {
  await updateDoc(itemRef(familyId, list, id), { hidden });
  notifyOptionsChanged(familyId);
}

export async function deleteOption(familyId: string, list: ListId, id: string): Promise<void> {
  await deleteDoc(itemRef(familyId, list, id));
  notifyOptionsChanged(familyId);
}

/** Rewrites every order value (used when midpoints run out, or after a move). */
export async function renumber(familyId: string, list: ListId, sorted: readonly OptionItem[]): Promise<void> {
  const b = writeBatch(db);
  sorted.forEach((item, i) => {
    const order = (i + 1) * ORDER_STEP;
    if (item.order !== order) b.update(itemRef(familyId, list, item.id), { order });
  });
  await b.commit();
  notifyOptionsChanged(familyId);
}

/** Reads all option lists for a family book from Firestore (used when copying recipes between books). */
export async function readAllOptions(familyId: string): Promise<OptionLists> {
  const snaps = await Promise.all(LIST_IDS.map((l) => getDocs(itemsRef(familyId, l))));
  const out = {} as OptionLists;
  LIST_IDS.forEach((list, i) => {
    const s = snaps[i];
    const items = (s ? s.docs.map((d) => parseOptionItem(d.id, d.data())) : []).filter((x): x is OptionItem => x !== null);
    out[list] = sortItems(items);
  });
  writeCachedOptions(familyId, out);
  return out;
}
