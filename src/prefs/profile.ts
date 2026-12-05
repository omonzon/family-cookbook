import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { useEffect } from 'react';
import { db } from '../firebase/db';
import { isTransientListenError, nextRetryDelay } from '../firebase/listenRetry';
import { readCachedProfile, writeCachedProfile } from '../pwa/localSnapshot';
import { publishProfile, type UserProfile } from './profileStore';
import { TEXT_SIZES, type TextSize } from './textSize';
import { THEME_PREFS, type ThemePref } from './theme';

export type { UserProfile };

/**
 * users/{uid} as the app sees it. Consent counts only once the server has stored it: while the
 * write is pending, `legal.acceptedAt` (a serverTimestamp) reads as null, so the consent gate
 * stays up until Firestore confirms (and shows its error if the write is refused).
 */
export function parseProfile(d: Record<string, unknown> | undefined): UserProfile {
  if (!d) return {};
  const out: UserProfile = {};
  if (typeof d.theme === 'string' && (THEME_PREFS as readonly string[]).includes(d.theme)) out.theme = d.theme as ThemePref;
  if (typeof d.textScale === 'number' && (TEXT_SIZES as readonly number[]).includes(d.textScale)) out.textScale = d.textScale as TextSize;
  if (typeof d.lastFamilyId === 'string') out.lastFamilyId = d.lastFamilyId;
  const legal = d.legal as Record<string, unknown> | undefined;
  const stored = legal && typeof legal === 'object' && typeof legal.version === 'string' && legal.acceptedAt != null;
  out.legalVersion = stored ? (legal.version as string) : null;
  return out;
}

/**
 * Phase 8a: records that this person accepted LEGAL_VERSION. The time is the server's
 * (serverTimestamp); the rules refuse any other value, so it can't be backdated. Nothing is
 * published here: the users/{uid} listener reports the acceptance once the server stored it.
 */
export function acceptLegal(uid: string, version: string): Promise<void> {
  return setDoc(doc(db, 'users', uid), { legal: { version, acceptedAt: serverTimestamp() }, updatedAt: serverTimestamp(), schemaVersion: 1 }, { merge: true });
}

/** Keeps users/{uid} live and publishes it to the shell (prefs/profileStore). */
export function useProfileSync(uid: string | null): void {
  useEffect(() => {
    if (!uid) return;
    let alive = true;
    let stop: (() => void) | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0; // backoff step; back to 0 once a snapshot arrives
    const cached = readCachedProfile(uid);
    if (cached) publishProfile(uid, cached);

    const attach = () => {
      if (!alive) return;
      stop = onSnapshot(
        doc(db, 'users', uid),
        (snap) => {
          attempt = 0;
          const parsed = parseProfile(snap.data());
          writeCachedProfile(uid, parsed);
          publishProfile(uid, parsed);
        },
        (error) => {
          publishProfile(uid, readCachedProfile(uid) ?? {});
          if (stop) {
            stop();
            stop = null;
          }
          // Growing delay; none after permission-denied and the like (a retry can't change that
          // answer; signing in again runs this effect afresh).
          if (alive && retryTimer === null && isTransientListenError(error)) {
            retryTimer = setTimeout(() => {
              retryTimer = null;
              attach();
            }, nextRetryDelay(attempt++));
          }
        },
      );
    };
    attach();

    return () => {
      alive = false;
      if (retryTimer !== null) clearTimeout(retryTimer);
      stop?.();
      publishProfile(uid, null);
    };
  }, [uid]);
}

export function writeProfile(uid: string, patch: Partial<Pick<UserProfile, 'theme' | 'textScale'>>): Promise<void> {
  return setDoc(doc(db, 'users', uid), { ...patch, updatedAt: serverTimestamp(), schemaVersion: 1 }, { merge: true });
}
