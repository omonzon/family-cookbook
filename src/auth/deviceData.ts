import { clearAiKeyConfig } from '../ai/keyStore';
import { PRIVACY_NOTE_KEY } from '../advisor/privacyNote';
import { clearAllBulkUndo } from '../advisor/bulkUndoKey';
import { deleteBookDatabase, purgeOldWindows } from '../import/bookStore';
import { clearLocalSnapshots } from '../pwa/localSnapshot';
import { resetToasts } from '../components/toastStore';
import { clearEditorDrafts, pruneEditorDrafts } from '../recipes/editorDraftKey';

/**
 * Removes what belongs to the signed-in person from this device: the offline snapshot of their
 * families' data and their personal Gemini key (audit A01-3). Runs on sign-out and on account
 * deletion, so the next person on a shared device can neither use nor read the key. Display
 * preferences (theme, text size) stay: they are not personal data. The advisor's "what is sent
 * to the AI" note is per person: the next person on the device reads it open once as well.
 * Unsaved recipe drafts (`cookbook.editorDraft.*`, UX C2) are the person's own text and go too, and so does the
 * book scan database (`cookbook-import-book`, IMPORT_PLAN F7: the recipes the AI read from a cookbook PDF, kept
 * so a reload does not lose a long scan). Deleting a database is asynchronous; nothing waits for it.
 */
export function clearDeviceData(): void {
  clearLocalSnapshots();
  clearAiKeyConfig();
  clearEditorDrafts();
  clearAllBulkUndo(); // "ביטול השינויים האחרונים" of a bulk update belongs to the person who ran it
  void deleteBookDatabase();
  resetToasts(); // a bar (an error about someone's save) is not shown to the next person on the device
  try {
    localStorage.removeItem(PRIVACY_NOTE_KEY);
    localStorage.removeItem(WAS_SIGNED_IN_KEY);
  } catch {
    /* no storage: nothing is kept either */
  }
}

/**
 * UX D2: a hint, never an identity: "this device had a signed-in person" (`"1"`, nothing else). It
 * lets `src/main.tsx` start fetching the signed-in chunk while Firebase Auth is still checking the
 * saved session, instead of after. It is set when a person is signed in and removed on sign-out,
 * with the rest of the device data, and on account deletion. A wrong hint only costs a download.
 */
export const WAS_SIGNED_IN_KEY = 'cookbook.wasSignedIn';

export function wasSignedIn(): boolean {
  try {
    return localStorage.getItem(WAS_SIGNED_IN_KEY) === '1';
  } catch {
    return false;
  }
}

const OWNER_KEY = 'cookbook.deviceOwner';

/**
 * Called on every auth state change (AuthContext). The device's personal data belongs to one uid:
 * when the signed-in person changes without a sign-out (an email link opened while someone else
 * is signed in) or the session ends on its own (revoked, account disabled), it is cleared before
 * the new person's app reads it (audit A01-3b). A reload by the same person keeps everything.
 * An install from before this marker existed belongs to its first signed-in user.
 */
export function syncDeviceOwner(uid: string | null): void {
  let owner: string | null = null;
  try {
    owner = localStorage.getItem(OWNER_KEY);
  } catch {
    /* no storage: nothing is kept either */
  }
  if (uid === null || (owner !== null && owner !== uid)) clearDeviceData();
  try {
    if (uid === null) {
      localStorage.removeItem(OWNER_KEY);
      localStorage.removeItem(WAS_SIGNED_IN_KEY);
    } else {
      localStorage.setItem(OWNER_KEY, uid);
      localStorage.setItem(WAS_SIGNED_IN_KEY, '1');
    }
  } catch {
    /* ignore */
  }
  // The privacy text promises drafts go after 14 days: do it at every app start by a signed-in person (the owner
  // is settled above), not only when an editor opens. It removes expired or unreadable drafts and nothing else.
  if (uid !== null) {
    pruneEditorDrafts(Date.now());
    // The same for the book scan database (`cookbook-import-book`): the privacy policy ("מה נשמר", the book scan line) says
    // its entries are kept at most 7 days, so that holds even if the book screen is never opened. Best effort, never waited for.
    void purgeOldWindows(Date.now());
  }
}
