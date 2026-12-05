import {
  collection,
  collectionGroup,
  getDoc,
  getDocFromCache,
  doc,
  onSnapshot,
  orderBy,
  query,
  where,
  type DocumentData,
  type FirestoreError,
  type Query,
} from 'firebase/firestore';
import { useEffect, useRef, useState } from 'react';
import { db } from '../firebase/db';
import { isTransientListenError, nextRetryDelay } from '../firebase/listenRetry';
import { readCachedFamilies, readCachedFamily, readCachedMemberships, writeCachedFamily, writeCachedMemberships } from '../pwa/localSnapshot';
import { familyRef, type BlockedMember, type BookInvite, type Family, type Invite, type Member } from './api';

export type Live<T> = { status: 'loading' } | { status: 'ready'; data: T } | { status: 'error'; error: FirestoreError };

export interface LiveCacheHooks<T> {
  initial?: (key: string) => T[] | null;
  onData?: (key: string, data: T[]) => void;
}

/**
 * Live query keyed by `key`; a null key means "nothing to load yet".
 * `confirmedOnly` skips docs with pending local writes, for data that other reads depend on
 * (a membership the server hasn't accepted yet doesn't grant access yet).
 */
export function useLiveQuery<T>(
  key: string | null,
  build: () => Query<DocumentData>,
  map: (id: string, d: DocumentData, path: string) => T,
  confirmedOnly = false,
  cache?: LiveCacheHooks<T>,
): Live<T[]> {
  const [retryCount, setRetryCount] = useState(0);
  const backoff = useRef<{ key: string | null; attempt: number }>({ key: null, attempt: 0 });
  const [state, setState] = useState<{ key: string | null; live: Live<T[]> }>(() => {
    const snap = key && cache?.initial ? cache.initial(key) : null;
    return snap ? { key, live: { status: 'ready', data: snap } } : { key: null, live: { status: 'loading' } };
  });
  useEffect(() => {
    if (!key) return;
    let alive = true;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    // The attempt count outlives the re-run a retry causes, but starts over for another key
    // (another book) and after any snapshot.
    if (backoff.current.key !== key) backoff.current = { key, attempt: 0 };
    const stop = onSnapshot(
      build(),
      { includeMetadataChanges: confirmedOnly },
      (snap) => {
        backoff.current.attempt = 0;
        const docs = confirmedOnly ? snap.docs.filter((d) => !d.metadata.hasPendingWrites) : snap.docs;
        const data = docs.map((d) => map(d.id, d.data(), d.ref.path));
        cache?.onData?.(key, data);
        setState({ key, live: { status: 'ready', data } });
      },
      (error) => {
        // Data this listener (or the snapshot) already showed stays: the local snapshot is only a
        // stand-in until Firestore answers, and may be older than what Firestore delivered.
        setState((s) => {
          if (s.key === key && s.live.status === 'ready') return s;
          const fallback = cache?.initial ? cache.initial(key) : null;
          return { key, live: fallback ? { status: 'ready', data: fallback } : { status: 'error', error } };
        });
        // Re-subscribe after a transient snapshot error so switching back never stays stuck (v0.17.1),
        // with a growing delay. Not after permission-denied and the like (removed from the book):
        // that answer won't change by asking again; the next key or sign-in subscribes afresh.
        if (alive && retryTimer === null && isTransientListenError(error)) {
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (alive) setRetryCount((n) => n + 1);
          }, nextRetryDelay(backoff.current.attempt++));
        }
      },
    );
    return () => {
      alive = false;
      if (retryTimer !== null) clearTimeout(retryTimer);
      stop();
    };
    // build/map are recreated each render; key captures everything they depend on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, retryCount]);
  if (state.key === key) return state.live;
  const snap = key && cache?.initial ? cache.initial(key) : null;
  return snap ? { status: 'ready', data: snap } : { status: 'loading' };
}

/** All my memberships, across families (collection-group query on my own member docs). */
export function useMyMemberships(uid: string | null): Live<Member[]> {
  return useLiveQuery(
    uid,
    () => query(collectionGroup(db, 'members'), where('uid', '==', uid)),
    (_id, d, path) => ({ ...(d as Omit<Member, 'familyId'>), familyId: path.split('/')[1] ?? '' }),
    true,
    {
      initial: (k) => readCachedMemberships(k),
      onData: (k, data) => writeCachedMemberships(k, data),
    },
  );
}

export function useFamilies(familyIds: string[], retry = 0): Live<Family[]> {
  const key = familyIds.length ? `${familyIds.join(',')}#${retry}` : null;
  // `last`: the previous list, shown while a changed set of families loads, so a new membership
  // (accepting an invite, restoring a backup) doesn't unmount the page that is still working.
  const [state, setState] = useState<{ key: string | null; live: Live<Family[]>; last: Family[] | null }>(() => {
    const snap = familyIds.length ? readCachedFamilies(familyIds) : null;
    return {
      key: snap ? key : null,
      live: snap ? { status: 'ready', data: snap } : { status: 'loading' },
      last: snap,
    };
  });
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const ids = (key.split('#')[0] ?? '').split(',');
    const useCacheFirst = key.endsWith('#0');
    const fetchOne = async (id: string): Promise<Family | null> => {
      if (useCacheFirst) {
        try {
          const cachedSnap = await getDocFromCache(familyRef(id));
          if (cachedSnap.exists()) return { id: cachedSnap.id, ...(cachedSnap.data() as Omit<Family, 'id'>) };
        } catch {
          // Cache miss: fall through to network fetch below.
        }
      }
      try {
        const liveSnap = await getDoc(familyRef(id));
        if (liveSnap.exists()) return { id: liveSnap.id, ...(liveSnap.data() as Omit<Family, 'id'>) };
      } catch (err) {
        const local = readCachedFamily(id);
        if (local) return local;
        throw err;
      }
      return readCachedFamily(id);
    };
    Promise.all(ids.map(fetchOne))
      .then((loaded) => {
        if (cancelled) return;
        const data = loaded.filter((f): f is Family => f !== null);
        data.sort((a, b) => a.name.localeCompare(b.name, 'he'));
        for (const f of data) writeCachedFamily(f);
        setState({ key, live: { status: 'ready', data }, last: data });
      })
      .catch((error: FirestoreError) => {
        if (cancelled) return;
        const fallback = readCachedFamilies(ids);
        if (fallback) {
          setState({ key, live: { status: 'ready', data: fallback }, last: fallback });
        } else {
          setState((s) => ({ key, live: s.last ? { status: 'ready', data: s.last } : { status: 'error', error }, last: s.last }));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [key]);
  if (!key) return { status: 'ready', data: [] };
  if (state.key === key) return state.live;
  const snap = readCachedFamilies(familyIds);
  if (snap) return { status: 'ready', data: snap };
  return state.last ? { status: 'ready', data: state.last } : { status: 'loading' };
}

export function useMembers(familyId: string | null): Live<Member[]> {
  return useLiveQuery(
    familyId,
    () => collection(db, 'families', familyId ?? '-', 'members'),
    (_id, d) => ({ ...(d as Omit<Member, 'familyId'>), familyId: familyId ?? '' }),
  );
}

/** Members a manager removed (blocked from open links). Managers only: pass null for anyone else. */
export function useBlockedMembers(familyId: string | null): Live<BlockedMember[]> {
  return useLiveQuery(
    familyId,
    () => collection(db, 'families', familyId ?? '-', 'blocked'),
    (id, d) => ({ ...(d as Omit<BlockedMember, 'uid'>), uid: id }),
  );
}

export function useInvites(familyId: string | null): Live<Invite[]> {
  return useLiveQuery(
    familyId,
    () => query(collection(db, 'families', familyId ?? '-', 'invites'), orderBy('createdAt', 'desc')),
    (id, d) => ({ id, ...(d as Omit<Invite, 'id'>) }),
  );
}

const creatorCache = new Map<string, boolean>();

/** Whether my email is on config/app.creators (the rules decide for real; this only shapes the UI). */
export function useIsCreator(email: string | null): boolean {
  const norm = email?.toLowerCase() ?? null;
  const [state, setState] = useState<{ email: string | null; ok: boolean }>(() => ({
    email: norm,
    ok: norm ? (creatorCache.get(norm) ?? false) : false,
  }));
  useEffect(() => {
    if (!norm || creatorCache.has(norm)) return;
    let cancelled = false;
    const ref = doc(db, 'config', 'app');
    getDocFromCache(ref)
      .catch(() => getDoc(ref))
      .then((snap) => {
        const list: unknown = snap.data()?.creators;
        const ok = Array.isArray(list) && list.some((c) => typeof c === 'string' && c.toLowerCase() === norm);
        creatorCache.set(norm, ok);
        if (!cancelled) setState({ email: norm, ok });
      })
      .catch(() => !cancelled && setState({ email: norm, ok: false }));
    return () => {
      cancelled = true;
    };
  }, [norm]);
  if (!norm) return false;
  if (creatorCache.has(norm)) return creatorCache.get(norm) ?? false;
  return state.email === norm && state.ok;
}

/** The "open a book of your own" invites I created (newest first; sorted here to need no composite index). */
export function useMyBookInvites(uid: string | null): Live<BookInvite[]> {
  const live = useLiveQuery(
    uid,
    () => query(collection(db, 'familyInvites'), where('createdBy', '==', uid ?? '-')),
    (id, d) => ({ id, ...(d as Omit<BookInvite, 'id'>) }),
  );
  if (live.status !== 'ready') return live;
  return { status: 'ready', data: [...live.data].sort((a, b) => b.createdAt.toMillis() - a.createdAt.toMillis()) };
}
