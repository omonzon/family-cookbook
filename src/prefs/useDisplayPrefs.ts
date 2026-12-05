import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { UserProfile } from './profileStore';

/** Firestore lives in the signed-in chunk, so the profile writer is loaded on demand. */
const writeProfile = (uid: string, patch: Partial<Pick<UserProfile, 'theme' | 'textScale'>>) =>
  import('./profile').then((m) => m.writeProfile(uid, patch));
import { applyTextSize, loadTextSize, saveTextSize, type TextSize } from './textSize';
import { applyTheme, loadThemePref, saveThemePref, systemPrefersDark, watchSystemTheme, type ThemePref } from './theme';

/**
 * Theme + text size. Signed in: users/{uid} is the source of truth across devices, and
 * localStorage mirrors it so public/prefs-boot.js paints the right theme before React loads.
 * Signed out: localStorage only. Choices apply instantly; the profile write follows.
 */
export function useDisplayPrefs(uid: string | null, profile: UserProfile | null) {
  const [theme, setThemeState] = useState<ThemePref>(loadThemePref);
  const [textSize, setTextSizeState] = useState<TextSize>(loadTextSize);

  // Writes of this device still in flight. While one is pending, a profile value is only the echo
  // of an earlier local choice (quick clicks: 112.5 can arrive after the user moved on to 125),
  // so it is noted but not adopted; the last write's own echo then matches the local value.
  const [pending, setPending] = useState({ theme: 0, textScale: 0 });

  // Adopt a profile value when it changes (another device, or first load after sign-in).
  // "Adjust state while rendering" pattern: no effect, no extra paint.
  const [seen, setSeen] = useState<{ theme?: ThemePref; textScale?: TextSize }>({});
  const remoteTheme = uid ? profile?.theme : undefined;
  const remoteSize = uid ? profile?.textScale : undefined;
  if (remoteTheme !== seen.theme || remoteSize !== seen.textScale) {
    setSeen({ theme: remoteTheme, textScale: remoteSize });
    if (remoteTheme && remoteTheme !== seen.theme && pending.theme === 0) setThemeState(remoteTheme);
    if (remoteSize && remoteSize !== seen.textScale && pending.textScale === 0) setTextSizeState(remoteSize);
  }

  const systemDark = useSyncExternalStore(watchSystemTheme, systemPrefersDark, () => false);
  const resolvedTheme = theme === 'system' ? (systemDark ? 'dark' : 'light') : theme;

  useEffect(() => {
    applyTheme(theme);
    saveThemePref(theme);
  }, [theme]);
  useEffect(() => {
    applyTextSize(textSize);
    saveTextSize(textSize);
  }, [textSize]);

  // First sign-in on this account: carry the choices made before login into the profile.
  const seeded = useRef<string | null>(null);
  useEffect(() => {
    if (!uid || !profile || seeded.current === uid) return;
    seeded.current = uid;
    if (profile.theme === undefined && profile.textScale === undefined) {
      void writeProfile(uid, { theme, textScale: textSize }).catch(() => {});
    }
  }, [uid, profile, theme, textSize]);

  const track = useCallback((field: 'theme' | 'textScale', write: Promise<void>) => {
    setPending((p) => ({ ...p, [field]: p[field] + 1 }));
    void write
      .catch(() => {})
      .finally(() => setPending((p) => ({ ...p, [field]: Math.max(0, p[field] - 1) })));
  }, []);
  const setTheme = useCallback(
    (next: ThemePref) => {
      setThemeState(next);
      if (uid) track('theme', writeProfile(uid, { theme: next }));
    },
    [uid, track],
  );
  const setTextSize = useCallback(
    (next: TextSize) => {
      setTextSizeState(next);
      if (uid) track('textScale', writeProfile(uid, { textScale: next }));
    },
    [uid, track],
  );

  return { theme, resolvedTheme, setTheme, textSize, setTextSize } as const;
}
