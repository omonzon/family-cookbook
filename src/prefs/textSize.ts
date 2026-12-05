import { readPref, writePref } from './storage';

/** Root font-size steps in percent. All app sizes are rem, so this scales everything. */
export const TEXT_SIZES = [87.5, 100, 112.5, 125, 150] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
export const DEFAULT_TEXT_SIZE: TextSize = 100;

/** Keep in sync with public/prefs-boot.js. */
export const TEXT_SIZE_STORAGE_KEY = 'cookbook.textSize';

function isTextSize(n: number): n is TextSize {
  return (TEXT_SIZES as readonly number[]).includes(n);
}

export function loadTextSize(): TextSize {
  const raw = readPref(TEXT_SIZE_STORAGE_KEY);
  if (!raw) return DEFAULT_TEXT_SIZE;
  const n = Number(raw);
  return isTextSize(n) ? n : DEFAULT_TEXT_SIZE;
}

export function saveTextSize(size: TextSize): void {
  writePref(TEXT_SIZE_STORAGE_KEY, String(size));
}

export function stepTextSize(current: TextSize, delta: 1 | -1): TextSize {
  const i = TEXT_SIZES.indexOf(current);
  const next = Math.min(TEXT_SIZES.length - 1, Math.max(0, i + delta));
  return TEXT_SIZES[next] ?? current;
}

export function applyTextSize(size: TextSize, root: HTMLElement = document.documentElement): void {
  root.style.fontSize = `${size}%`;
}
