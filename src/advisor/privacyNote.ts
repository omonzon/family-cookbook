// The advisor's "what is sent to the AI" note is a <details>: open the first time on a device so the
// full text is read once, folded afterwards so it doesn't push the form down on every visit.
// Seen-once is per person: clearDeviceData() (sign-out, another person signing in) removes the flag.

export const PRIVACY_NOTE_KEY = 'cookbook.advisorPrivacySeen';

/** True until the note has been shown once on this device (also when storage is blocked: the safe side for a legal text). */
export function privacyNoteStartsOpen(): boolean {
  try {
    return localStorage.getItem(PRIVACY_NOTE_KEY) !== '1';
  } catch {
    return true;
  }
}

export function markPrivacyNoteSeen(): void {
  try {
    localStorage.setItem(PRIVACY_NOTE_KEY, '1');
  } catch {
    /* no storage: it simply opens again next time */
  }
}
