// Android share target (PLAN.md §13ב): the PWA manifest's share_target opens
// /?shared_title=…&shared_text=…&shared_url=… . The shell moves the shared link into
// sessionStorage and goes to #/import, so the query never stays in the address bar or history.

const KEY = 'cookbook.sharedImport';
export const SHARE_PARAMS = { title: 'shared_title', text: 'shared_text', url: 'shared_url' } as const;

/** The link (or text) from a share, or null. Apps put the link in `url` or inside `text`. */
export function sharedFromSearch(search: string): string | null {
  const q = new URLSearchParams(search);
  const url = q.get(SHARE_PARAMS.url)?.trim();
  const text = q.get(SHARE_PARAMS.text)?.trim();
  const out = url || text || '';
  return out ? out.slice(0, 4000) : null;
}

/** Called once at start-up (main.tsx). Returns true when it redirected to the import page. */
export function captureShare(loc: Location = window.location, hist: History = window.history): boolean {
  const shared = sharedFromSearch(loc.search);
  if (!shared) return false;
  try {
    sessionStorage.setItem(KEY, shared);
  } catch {
    // private mode: the import page simply starts empty
  }
  hist.replaceState(null, '', `${loc.pathname}#/import`);
  return true;
}

/**
 * Moved out of sessionStorage on the first read and kept for this page load until the import
 * page uses it: the page can mount twice (the current family settles once the profile loads,
 * and the page is keyed by family), and the second mount must still see the shared link.
 */
let pending: string | null = null;
export function takeSharedImport(): string | null {
  try {
    const v = sessionStorage.getItem(KEY);
    if (v) {
      sessionStorage.removeItem(KEY);
      pending = v;
    }
  } catch {
    /* private mode */
  }
  return pending;
}

/** The import page started an import (or the person cleared it): don't offer it again. */
export function forgetSharedImport(): void {
  pending = null;
}
