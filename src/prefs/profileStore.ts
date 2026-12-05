import { useSyncExternalStore } from 'react';
import { readCachedProfile, writeCachedProfile } from '../pwa/localSnapshot';
import type { TextSize } from './textSize';
import type { ThemePref } from './theme';

// The signed-in user's profile (users/{uid}) as seen by the app shell. The Firestore listener
// lives in the lazily loaded signed-in chunk (./profile → useProfileSync) and publishes here, so
// the shell (header, display prefs) never imports Firestore (bundle budget).

export interface UserProfile {
  theme?: ThemePref;
  textScale?: TextSize;
  lastFamilyId?: string | null;
  /** Phase 8a: the LEGAL_VERSION this person accepted (users/{uid}.legal.version), if any. */
  legalVersion?: string | null;
}

const OPTIMISTIC_FAMILY_TTL_MS = 10_000;
let current: { uid: string; profile: UserProfile } | null = null;
let optimisticFamily: { uid: string; familyId: string; expiresAt: number } | null = null;
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const l of listeners) l();
}

export function publishProfile(uid: string, profile: UserProfile | null): void {
  if (!profile) {
    current = null;
    notifyListeners();
    return;
  }
  if (optimisticFamily && optimisticFamily.uid === uid) {
    if (profile.lastFamilyId === optimisticFamily.familyId || Date.now() > optimisticFamily.expiresAt) {
      optimisticFamily = null;
    } else {
      profile = { ...profile, lastFamilyId: optimisticFamily.familyId };
    }
  }
  current = { uid, profile };
  notifyListeners();
}

/**
 * Optimistically switches the active book in memory + localSnapshot immediately while the
 * Firestore `users/{uid}` write commits asynchronously, preventing blocked or stale switches.
 */
export function setOptimisticLastFamilyId(uid: string, familyId: string): void {
  optimisticFamily = { uid, familyId, expiresAt: Date.now() + OPTIMISTIC_FAMILY_TTL_MS };
  const base = (current?.uid === uid ? current.profile : readCachedProfile(uid)) ?? {};
  const next: UserProfile = { ...base, lastFamilyId: familyId };
  writeCachedProfile(uid, next);
  current = { uid, profile: next };
  notifyListeners();
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** users/{uid} once the signed-in chunk has loaded it (or from local snapshot cache); null while loading or signed out. */
export function useProfile(uid: string | null): UserProfile | null {
  const snap = useSyncExternalStore(subscribe, () => current, () => null);
  if (!uid) return null;
  if (snap?.uid === uid) return snap.profile;
  return readCachedProfile(uid);
}
