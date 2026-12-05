import {
  GoogleAuthProvider,
  isSignInWithEmailLink,
  linkWithPopup,
  sendSignInLinkToEmail,
  signInWithEmailLink,
  signInWithPopup,
  signInWithRedirect,
  signOut as fbSignOut,
  type User,
} from 'firebase/auth';
import { auth } from '../firebase/app';
import { readPref, writePref } from '../prefs/storage';
import { clearDeviceData } from './deviceData';

const EMAIL_KEY = 'cookbook.emailForSignIn';
const RETURN_KEY = 'cookbook.returnTo';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function googleProvider() {
  const p = new GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  return p;
}

export async function signInWithGoogle(): Promise<void> {
  if (window.location.hash.startsWith('#/invite/') || window.location.hash.startsWith('#/book-invite/')) {
    rememberReturnTo(window.location.hash);
  }
  try {
    await signInWithPopup(auth, googleProvider());
    const back = peekReturnTo();
    if (back && window.location.hash !== back) {
      window.location.hash = back;
    }
  } catch (e) {
    // Some mobile browsers (e.g. WhatsApp in-app browser on iOS) block or cancel popups: fall back to a full-page redirect.
    const code = typeof e === 'object' && e && 'code' in e ? String((e as { code?: unknown }).code) : '';
    if (code === 'auth/popup-blocked' || code === 'auth/cancelled-popup-request') {
      await signInWithRedirect(auth, googleProvider());
      return;
    }
    throw e;
  }
}

/** Remembers where to come back to (e.g. an invite) across the email or Google OAuth round trip. */
export function rememberReturnTo(hash: string): void {
  if (hash.startsWith('#/')) {
    writePref(RETURN_KEY, hash);
    try {
      sessionStorage.setItem(RETURN_KEY, hash);
    } catch {
      /* ignore */
    }
  }
}

export function peekReturnTo(): string | null {
  let v = readPref(RETURN_KEY);
  if (!v) {
    try {
      v = sessionStorage.getItem(RETURN_KEY);
    } catch {
      /* ignore */
    }
  }
  return v && v.startsWith('#/') ? v : null;
}

export function takeReturnTo(): string | null {
  const v = peekReturnTo();
  try {
    localStorage.removeItem(RETURN_KEY);
  } catch {
    /* ignore */
  }
  try {
    sessionStorage.removeItem(RETURN_KEY);
  } catch {
    /* ignore */
  }
  return v;
}

export async function sendEmailLink(rawEmail: string): Promise<void> {
  const email = normalizeEmail(rawEmail);
  // The continue URL has no hash: Firebase appends its params to it, and a hash would swallow them.
  await sendSignInLinkToEmail(auth, email, { url: `${window.location.origin}/`, handleCodeInApp: true });
  writePref(EMAIL_KEY, email);
}

export function isEmailLinkInUrl(href = window.location.href): boolean {
  return isSignInWithEmailLink(auth, href);
}

/** The email saved on this device when the link was requested; null on another device. */
export function storedSignInEmail(): string | null {
  return readPref(EMAIL_KEY);
}

export async function completeEmailLink(rawEmail: string, href = window.location.href): Promise<User> {
  const cred = await signInWithEmailLink(auth, normalizeEmail(rawEmail), href);
  try {
    localStorage.removeItem(EMAIL_KEY);
  } catch {
    /* ignore */
  }
  // Drop oobCode/apiKey from the address bar so the one-time link isn't reused or shared.
  const back = takeReturnTo() ?? '#/';
  window.history.replaceState(null, '', `${window.location.pathname}${back}`);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  return cred.user;
}

/** One account per person: attach Google to the account that signed in by email link. */
export async function connectGoogle(): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('not signed in');
  await linkWithPopup(user, googleProvider());
}

export function hasGoogle(user: User): boolean {
  return user.providerData.some((p) => p.providerId === 'google.com');
}

export function signOut(): Promise<void> {
  clearDeviceData();
  return fbSignOut(auth);
}
