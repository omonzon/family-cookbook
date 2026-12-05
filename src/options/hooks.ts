import { collection, getDocs, getDocsFromCache, type FirestoreError } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from '../firebase/db';
import type { Live } from '../families/hooks';
import { LIST_IDS, parseOptionItem, sortItems, type ListId, type OptionItem } from '../model/options';
import { readCachedOptions, writeCachedOptions } from '../pwa/localSnapshot';
import { itemsRef, onOptionsChanged, seedLists } from './api';

export type OptionLists = Record<ListId, OptionItem[]>;

const seededSession = new Set<string>();

async function readListsFromCache(familyId: string): Promise<OptionLists | null> {
  const local = readCachedOptions(familyId);
  if (local) return local;
  try {
    const markerSnap = await getDocsFromCache(collection(db, 'families', familyId, 'options'));
    const markerIds = new Set(markerSnap.docs.map((d) => d.id));
    if (!LIST_IDS.every((l) => markerIds.has(l))) return null;
    const snaps = await Promise.all(LIST_IDS.map((l) => getDocsFromCache(itemsRef(familyId, l))));
    if (snaps.some((s) => s.empty)) return null;
    const out = {} as OptionLists;
    LIST_IDS.forEach((list, i) => {
      const s = snaps[i];
      const items = (s ? s.docs.map((d) => parseOptionItem(d.id, d.data())) : []).filter((x): x is OptionItem => x !== null);
      out[list] = sortItems(items);
    });
    writeCachedOptions(familyId, out);
    return out;
  } catch {
    return null;
  }
}

async function fetchAndSeedLists(familyId: string, canEdit: boolean): Promise<OptionLists> {
  const cached = await readListsFromCache(familyId);
  if (cached) return cached;

  const [markerSnap, ...itemSnaps] = await Promise.all([
    getDocs(collection(db, 'families', familyId, 'options')),
    ...LIST_IDS.map((l) => getDocs(itemsRef(familyId, l))),
  ]);
  const markerIds = new Set(markerSnap.docs.map((d) => d.id));

  if (canEdit) {
    const missing = LIST_IDS.filter((l, i) => {
      if (markerIds.has(l)) return false;
      if ((itemSnaps[i]?.size ?? 0) > 0) return false;
      const key = `${familyId}/${l}`;
      if (seededSession.has(key)) return false;
      seededSession.add(key);
      return true;
    });
    if (missing.length > 0) {
      await seedLists(familyId, missing).catch(() => {});
      const afterSeed = await readListsFromCache(familyId);
      if (afterSeed) return afterSeed;
    }
  }

  const out = {} as OptionLists;
  LIST_IDS.forEach((list, i) => {
    const s = itemSnaps[i];
    const items = (s ? s.docs.map((d) => parseOptionItem(d.id, d.data())) : []).filter((x): x is OptionItem => x !== null);
    out[list] = sortItems(items);
  });
  writeCachedOptions(familyId, out);
  return out;
}

/**
 * All seven option lists, loaded synchronously from local snapshot cache on first render (0ms)
 * or from IndexedDB cache when available, saving ~105 document reads per tab/reconnect.
 */
export function useOptions(familyId: string | null, canEdit: boolean): Live<OptionLists> {
  const [version, setVersion] = useState(0);
  const key = familyId ? `${familyId}#${canEdit ? 1 : 0}#${version}` : null;
  const [state, setState] = useState<{ key: string | null; familyId: string | null; live: Live<OptionLists>; last: OptionLists | null }>(() => {
    const snap = familyId ? readCachedOptions(familyId) : null;
    return {
      key: snap ? key : null,
      familyId,
      live: snap ? { status: 'ready', data: snap } : { status: 'loading' },
      last: snap,
    };
  });

  useEffect(() => onOptionsChanged(() => setVersion((v) => v + 1)), []);

  useEffect(() => {
    if (!familyId || !key) return;
    let cancelled = false;
    fetchAndSeedLists(familyId, canEdit)
      .then((data) => {
        if (!cancelled) setState({ key, familyId, live: { status: 'ready', data }, last: data });
      })
      .catch((error: FirestoreError) => {
        if (cancelled) return;
        const fallback = readCachedOptions(familyId);
        if (fallback) {
          setState({ key, familyId, live: { status: 'ready', data: fallback }, last: fallback });
        } else {
          setState((s) => {
            const sameFamilyLast = s.familyId === familyId ? s.last : null;
            return { key, familyId, live: sameFamilyLast ? { status: 'ready', data: sameFamilyLast } : { status: 'error', error }, last: sameFamilyLast };
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [familyId, canEdit, key]);

  if (!familyId || !key) return { status: 'loading' };
  if (state.key === key) return state.live;
  const snap = readCachedOptions(familyId);
  if (snap) return { status: 'ready', data: snap };
  if (state.familyId === familyId && state.last) return { status: 'ready', data: state.last };
  return { status: 'loading' };
}

/** Label for an ID; unknown IDs (deleted items) show nothing rather than a raw ID. */
export function labelOf(items: readonly OptionItem[] | undefined, id: string | null | undefined): string | null {
  if (!id || !items) return null;
  return items.find((i) => i.id === id)?.label ?? null;
}
