import type { User } from 'firebase/auth';
import { collection, deleteDoc, doc, getDocs, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, type FirestoreError } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from '../firebase/db';
import { useLiveQuery, type Live } from '../families/hooks';
import { idToken, photoConfig } from '../images/config';
import { destroyImage } from '../images/upload';
import {
  readCachedComments,
  readCachedFavorites,
  readCachedMadeIt,
  writeCachedComments,
  writeCachedFavorites,
  writeCachedMadeIt,
} from '../pwa/localSnapshot';
import { COMMUNITY_LIMITS, readComment, readMadeIt, toggleId, type Comment, type MadeIt } from './model';

// Firestore side of "הכנתי את זה", comments and favourites (Phase 7 item 2). Live through
// onSnapshot; writes go straight to the persistent cache, so they also work offline.

const madeItRef = (f: string, r: string) => collection(db, 'families', f, 'recipes', r, 'madeIt');
const commentsRef = (f: string, r: string) => collection(db, 'families', f, 'recipes', r, 'comments');
const favoritesRef = (f: string, uid: string) => doc(db, 'families', f, 'favorites', uid);

/** At most this many entries are listened to per recipe (the count says "100+" beyond it). */
export const ENTRY_PAGE = 100;

export function useMadeIt(familyId: string, recipeId: string): Live<MadeIt[]> {
  return useLiveQuery(
    `${familyId}/${recipeId}/madeIt`,
    () => query(madeItRef(familyId, recipeId), orderBy('createdAt', 'desc'), limit(ENTRY_PAGE)),
    (id, d) => readMadeIt(id, d),
    false,
    {
      initial: () => readCachedMadeIt(familyId, recipeId),
      onData: (_k, data) => writeCachedMadeIt(familyId, recipeId, data),
    },
  );
}

export function useComments(familyId: string, recipeId: string): Live<Comment[]> {
  return useLiveQuery(
    `${familyId}/${recipeId}/comments`,
    () => query(commentsRef(familyId, recipeId), orderBy('createdAt', 'desc'), limit(ENTRY_PAGE)),
    (id, d) => readComment(id, d),
    false,
    {
      initial: () => readCachedComments(familyId, recipeId),
      onData: (_k, data) => writeCachedComments(familyId, recipeId, data),
    },
  );
}

const clip = (s: string, n: number) => s.trim().slice(0, n);

export function addMadeIt(user: User, familyId: string, recipeId: string, e: { displayName: string; date: string; note: string; imageId: string | null }): Promise<void> {
  return setDoc(doc(madeItRef(familyId, recipeId)), {
    uid: user.uid,
    // Exactly my member doc's displayName: the rules compare it (no one posts under another name).
    displayName: e.displayName,
    date: e.date,
    note: clip(e.note, COMMUNITY_LIMITS.note),
    imageId: e.imageId,
    createdAt: serverTimestamp(),
    schemaVersion: 1,
  });
}

export const updateMadeIt = (familyId: string, recipeId: string, id: string, e: { date: string; note: string }) =>
  updateDoc(doc(madeItRef(familyId, recipeId), id), { date: e.date, note: clip(e.note, COMMUNITY_LIMITS.note) });

/** Deletes the entry, then its photo (best effort; the Worker allows the author and editors). */
export async function deleteMadeIt(familyId: string, recipeId: string, entry: Pick<MadeIt, 'id' | 'imageId'>): Promise<void> {
  await deleteDoc(doc(madeItRef(familyId, recipeId), entry.id));
  if (entry.imageId && photoConfig) void destroyImage(photoConfig.workerUrl, idToken, familyId, entry.imageId).catch(() => {});
}

export function addComment(user: User, familyId: string, recipeId: string, displayName: string, text: string): Promise<void> {
  return setDoc(doc(commentsRef(familyId, recipeId)), {
    uid: user.uid,
    displayName,
    text: clip(text, COMMUNITY_LIMITS.comment),
    createdAt: serverTimestamp(),
    editedAt: null,
    schemaVersion: 1,
  });
}

export const editComment = (familyId: string, recipeId: string, id: string, text: string) =>
  updateDoc(doc(commentsRef(familyId, recipeId), id), { text: clip(text, COMMUNITY_LIMITS.comment), editedAt: serverTimestamp() });

export const deleteComment = (familyId: string, recipeId: string, id: string) => deleteDoc(doc(commentsRef(familyId, recipeId), id));

/** All entries of a recipe (for purge and backup): ids and photos. */
export async function entriesOf(familyId: string, recipeId: string): Promise<{ madeIt: MadeIt[]; comments: Comment[] }> {
  const [m, c] = await Promise.all([getDocs(madeItRef(familyId, recipeId)), getDocs(commentsRef(familyId, recipeId))]);
  return { madeIt: m.docs.map((d) => readMadeIt(d.id, d.data())), comments: c.docs.map((d) => readComment(d.id, d.data())) };
}

// ---- favourites: families/{f}/favorites/{uid} = { recipeIds } ----

export type Favorites = { status: 'loading' } | { status: 'ready'; ids: string[] } | { status: 'error'; error: FirestoreError };

export function useFavorites(familyId: string | null, uid: string | null): Favorites {
  const key = familyId && uid ? `${familyId}/${uid}` : null;
  const [state, setState] = useState<{ key: string | null; fav: Favorites }>(() => {
    const snap = familyId && uid ? readCachedFavorites(familyId, uid) : null;
    return snap ? { key, fav: { status: 'ready', ids: snap } } : { key: null, fav: { status: 'loading' } };
  });
  useEffect(() => {
    if (!key || !familyId || !uid) return;
    return onSnapshot(
      favoritesRef(familyId, uid),
      (snap) => {
        const raw = snap.data()?.recipeIds;
        const ids = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
        writeCachedFavorites(familyId, uid, ids);
        setState({ key, fav: { status: 'ready', ids } });
      },
      (error) => {
        const fallback = readCachedFavorites(familyId, uid);
        if (fallback) {
          setState({ key, fav: { status: 'ready', ids: fallback } });
        } else {
          setState({ key, fav: { status: 'error', error } });
        }
      },
    );
  }, [key, familyId, uid]);
  if (state.key === key) return state.fav;
  const snap = familyId && uid ? readCachedFavorites(familyId, uid) : null;
  return snap ? { status: 'ready', ids: snap } : { status: 'loading' };
}

export function toggleFavorite(familyId: string, uid: string, current: readonly string[], recipeId: string): Promise<void> {
  return setDoc(favoritesRef(familyId, uid), { recipeIds: toggleId(current, recipeId), updatedAt: serverTimestamp(), schemaVersion: 1 });
}

export const deleteFavorites = (familyId: string, uid: string) => deleteDoc(favoritesRef(familyId, uid));
