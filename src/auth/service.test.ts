import { beforeEach, describe, expect, it, vi } from 'vitest';

// Audit A01-3: the personal Gemini key (and the offline snapshot of family data) belong to the
// person who signed in on this device, not to the device. A family tablet is shared: after
// "sign out" or "delete my account" the next person must not call Gemini on the previous
// person's key (and bill their paid project), nor read it from localStorage.

vi.mock('../firebase/app', () => ({ auth: { currentUser: null } }));
vi.mock('firebase/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('firebase/auth')>()),
  signOut: vi.fn(() => Promise.resolve()),
}));

const { signOut } = await import('./service');
const { clearDeviceData, syncDeviceOwner } = await import('./deviceData');
const { getAiKeyConfig, saveAiKeyConfig } = await import('../ai/keyStore');
const { hasPersonalGeminiKey } = await import('../ai/directGemini');
const { writeCachedRecipes, readCachedRecipes } = await import('../pwa/localSnapshot');

// Realistic, key-shaped but fake (39 characters, AI Studio style).
const KEY = 'AIzaSyD3m0-FakeKeyForTests_x9Lq2Rt8Wv1N';
const FAM = 'fA7kQ2mZ9xLp3Rt8Wv1N';

function storeKey() {
  saveAiKeyConfig({ geminiKey: KEY, keyTier: 'paid', chosenModels: { extract: 'gemini-3.8-flash', chat: 'gemini-3.8-flash' } });
  expect(hasPersonalGeminiKey()).toBe(true);
}

describe('ATTACK: a personal Gemini key outlives the person on a shared device', () => {
  beforeEach(() => localStorage.clear());

  it('sign-out removes the key from memory and from localStorage', async () => {
    storeKey();
    await signOut();
    expect(hasPersonalGeminiKey()).toBe(false);
    expect(getAiKeyConfig().geminiKey).toBe('');
    expect(JSON.stringify({ ...localStorage })).not.toContain(KEY);
  });

  it('the account-deletion clean-up removes the key and the offline family snapshot', () => {
    storeKey();
    writeCachedRecipes(FAM, []);
    clearDeviceData();
    expect(hasPersonalGeminiKey()).toBe(false);
    expect(readCachedRecipes(FAM)).toBeNull();
    expect(JSON.stringify({ ...localStorage })).not.toContain(KEY);
  });

  // Verifier follow-up (A01-3b): the user can change without signOut(): an email link opened while
  // someone else is signed in, or a session revoked elsewhere. The auth listener decides.
  it('ATTACK: another person signing in without a sign-out does not inherit the key', () => {
    syncDeviceOwner('uAlice8f2LmZ0aTqXy12');
    storeKey();
    writeCachedRecipes(FAM, []);
    syncDeviceOwner('uAlice8f2LmZ0aTqXy12'); // a reload: same person, nothing is lost
    expect(hasPersonalGeminiKey()).toBe(true);
    syncDeviceOwner('uBob9kX93pWv1RdSzz34'); // Bob finishes an email link on Alice's tablet
    expect(hasPersonalGeminiKey()).toBe(false);
    expect(readCachedRecipes(FAM)).toBeNull();
    expect(JSON.stringify({ ...localStorage })).not.toContain(KEY);
  });

  it('ATTACK: a session that ends without signOut() (revoked, disabled) clears the key', () => {
    syncDeviceOwner('uAlice8f2LmZ0aTqXy12');
    storeKey();
    syncDeviceOwner(null);
    expect(hasPersonalGeminiKey()).toBe(false);
  });

  it('a key saved before the owner was recorded (an existing install) is kept for its first user', () => {
    storeKey();
    syncDeviceOwner('uAlice8f2LmZ0aTqXy12');
    expect(hasPersonalGeminiKey()).toBe(true);
  });

  it('the advisor privacy note is shown again to the next person on the device', () => {
    localStorage.setItem('cookbook.advisorPrivacySeen', '1');
    localStorage.setItem('cookbook.theme', 'dark');
    clearDeviceData();
    expect(localStorage.getItem('cookbook.advisorPrivacySeen')).toBeNull();
    expect(localStorage.getItem('cookbook.theme')).toBe('dark');
  });

  // UX C2: an unsaved recipe draft is the person's own text. It must not outlive their session.
  describe('editor drafts (cookbook.editorDraft.*)', () => {
    const ALICE = 'uAlice8f2LmZ0aTqXy12';
    const draftKeys = () => Object.keys(localStorage).filter((k) => k.startsWith('cookbook.editorDraft.'));
    // A fresh one: sign-in prunes drafts older than 14 days (F5), and this suite runs at the real clock.
    const draft = JSON.stringify({ form: { title: 'קוגל של סבתא רחל' }, savedAt: Date.now(), baseVersion: 2 });
    function storeDrafts() {
      localStorage.setItem(`cookbook.editorDraft.${ALICE}.${FAM}.rKugelUXE2E000000001`, draft);
      localStorage.setItem(`cookbook.editorDraft.${ALICE}.${FAM}.new`, draft);
      localStorage.setItem(`cookbook.editorDraft.uBob9kX93pWv1RdSzz34.fZ3pL8wQ1xK6mR9tYv2B.new`, draft);
      // M2: a save in flight keeps its draft under its own key.
      localStorage.setItem(`cookbook.editorDraft.${ALICE}.${FAM}.new.rPendingA00000000001`, draft);
    }

    it('clearDeviceData removes every one, of every person, family and recipe', () => {
      storeDrafts();
      localStorage.setItem('cookbook.theme', 'dark');
      clearDeviceData();
      expect(draftKeys()).toEqual([]);
      expect(localStorage.getItem('cookbook.theme')).toBe('dark');
    });

    it('clearDeviceData also closes every toast bar (an error from one person is not shown to the next)', async () => {
      const { showToast, toastSnapshot } = await import('../components/toastStore');
      showToast({ message: 'השמירה נכשלה: אין לכם הרשאה לפעולה הזאת.', tone: 'error', durationMs: null });
      expect(toastSnapshot()).toHaveLength(1);
      clearDeviceData();
      expect(toastSnapshot()).toEqual([]);
    });

    it('signing out removes them', async () => {
      storeDrafts();
      await signOut();
      expect(draftKeys()).toEqual([]);
    });

    // Fable fix-release review F5: the privacy text says "up to 14 days"; the housekeeping must not wait for an editor to open.
    it('signing in removes drafts older than 14 days at once (not only when an editor opens), and keeps the fresh ones', () => {
      const day = 24 * 3600_000;
      const stale = JSON.stringify({ form: { title: 'ישן' }, savedAt: Date.now() - 15 * day, baseVersion: 1 });
      const fresh = JSON.stringify({ form: { title: 'טרי' }, savedAt: Date.now() - 2 * day, baseVersion: 1 });
      syncDeviceOwner(ALICE);
      localStorage.setItem(`cookbook.editorDraft.${ALICE}.${FAM}.rOldKugelUXE2E00001`, stale);
      localStorage.setItem(`cookbook.editorDraft.${ALICE}.${FAM}.new.rPendingA00000000001`, stale);
      localStorage.setItem(`cookbook.editorDraft.${ALICE}.${FAM}.new`, fresh);
      localStorage.setItem(`cookbook.editorDraft.${ALICE}.${FAM}.rJunkUXE2E0000000001`, '{not json');
      syncDeviceOwner(ALICE); // an app start by the same person
      expect(draftKeys()).toEqual([`cookbook.editorDraft.${ALICE}.${FAM}.new`]);
    });

    it('another person signing in without a sign-out does not find them, a reload by the same person keeps them', () => {
      syncDeviceOwner(ALICE);
      storeDrafts();
      syncDeviceOwner(ALICE);
      expect(draftKeys()).toHaveLength(4);
      syncDeviceOwner('uCarol2hT7nQ4vXe8Ys1');
      expect(draftKeys()).toEqual([]);
    });

    it('a session that ends on its own removes them', () => {
      syncDeviceOwner(ALICE);
      storeDrafts();
      syncDeviceOwner(null);
      expect(draftKeys()).toEqual([]);
    });
  });

  it('keeps display preferences (theme, text size) that are not personal data', async () => {
    localStorage.setItem('cookbook.theme', 'dark');
    storeKey();
    await signOut();
    expect(localStorage.getItem('cookbook.theme')).toBe('dark');
  });
});
