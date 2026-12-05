// localStorage can throw (Safari private mode, blocked cookies); prefs must never crash the app.
// Phase 1 moves these prefs to users/{uid}; localStorage stays as the pre-login fallback.
export function readPref(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writePref(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore: the choice still applies for this page view */
  }
}
