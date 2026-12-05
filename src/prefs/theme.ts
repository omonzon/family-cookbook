import { readPref, writePref } from './storage';

export const THEME_PREFS = ['system', 'light', 'dark'] as const;
export type ThemePref = (typeof THEME_PREFS)[number];
export type ResolvedTheme = 'light' | 'dark';

/** Keep in sync with public/prefs-boot.js, which applies prefs before first paint. */
export const THEME_STORAGE_KEY = 'cookbook.theme';

const DARK_QUERY = '(prefers-color-scheme: dark)';

function isThemePref(v: unknown): v is ThemePref {
  return typeof v === 'string' && (THEME_PREFS as readonly string[]).includes(v);
}

export function loadThemePref(): ThemePref {
  const v = readPref(THEME_STORAGE_KEY);
  return isThemePref(v) ? v : 'system';
}

export function saveThemePref(pref: ThemePref): void {
  writePref(THEME_STORAGE_KEY, pref);
}

export function systemPrefersDark(): boolean {
  return typeof matchMedia === 'function' && matchMedia(DARK_QUERY).matches;
}

export function resolveTheme(pref: ThemePref): ResolvedTheme {
  if (pref === 'system') return systemPrefersDark() ? 'dark' : 'light';
  return pref;
}

/** "system" leaves the attribute off so the CSS media query decides; explicit choices pin it. */
export function applyTheme(pref: ThemePref, root: HTMLElement = document.documentElement): void {
  if (pref === 'system') root.removeAttribute('data-theme');
  else root.dataset.theme = pref;
}

export function watchSystemTheme(onChange: () => void): () => void {
  if (typeof matchMedia !== 'function') return () => {};
  const mql = matchMedia(DARK_QUERY);
  mql.addEventListener('change', onChange);
  return () => mql.removeEventListener('change', onChange);
}
