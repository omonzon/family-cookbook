import type { User } from 'firebase/auth';
import { Timestamp } from 'firebase/firestore';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BookInvite } from '../families/api';

// The "return to" address that survives the sign-in round trip (App remembers it for every
// #/book-invite/ route). Once a signed-in person is on the page it is used up: otherwise "לספר" (#/)
// sends them straight back to the invite, which after opening the book reads "ההזמנה לא זמינה".
const store = vi.hoisted(() => ({ returnTo: null as string | null }));
const redeemed: { inviteId: string; name: string }[] = [];
let mockInvite: BookInvite | null = null;

vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../auth/service', () => ({
  rememberReturnTo: vi.fn((h: string) => {
    store.returnTo = h;
  }),
  takeReturnTo: vi.fn(() => {
    const v = store.returnTo;
    store.returnTo = null;
    return v;
  }),
  signOut: vi.fn(),
}));
vi.mock('../auth/SignInPage', () => ({ SignInPage: () => null }));
vi.mock('../families/api', () => ({
  readBookInvite: vi.fn(async () => mockInvite),
  redeemBookInvite: vi.fn(async (_u: unknown, inv: BookInvite, name: string) => {
    redeemed.push({ inviteId: inv.id, name: name.trim() });
    return 'fNewBookSara7Qw2Lm9Xa';
  }),
}));
const { BookInvitePage } = await import('./BookInvitePage');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const INVITE_ID = 'kQ8mZ2pLx7Vb4Nc9Rt1Wy';
const user = { uid: 'uSaraHadasha4Pq7Lm2Zx', email: 'sara.hadasha@example.com', emailVerified: true } as User;
const inv = (over: Partial<BookInvite> = {}): BookInvite => ({
  id: INVITE_ID,
  email: 'sara.hadasha@example.com',
  viaFamilyId: 'fNogaBook3Kd8Pq1Zx7Lm',
  createdAt: Timestamp.fromMillis(Date.now() - 60_000),
  expiresAt: Timestamp.fromMillis(Date.now() + 3 * 86_400_000),
  usedBy: null,
  familyId: null,
  ...over,
});

let root: Root | null = null;
let host: HTMLElement;
beforeEach(() => {
  // As App does on the #/book-invite/ route, before the page's own effects run.
  store.returnTo = `#/book-invite/${INVITE_ID}`;
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  redeemed.length = 0;
  mockInvite = null;
  store.returnTo = null;
});

async function render(invite: BookInvite | null, who: User | null = user) {
  mockInvite = invite;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(<BookInvitePage user={who} inviteId={INVITE_ID} />);
  });
}
function typeName(value: string) {
  const input = host.querySelector<HTMLInputElement>('input[name="familyName"]');
  if (!input) throw new Error('no family name field');
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);

describe('BookInvitePage and the remembered return address', () => {
  it('opening the book leaves no return address, so "לספר" goes to the new book and not back to the used invite', async () => {
    await render(inv());
    await act(async () => typeName('  משפחת שרה  '));
    await act(async () => button('פתיחת הספר')?.click());
    expect(redeemed).toEqual([{ inviteId: INVITE_ID, name: 'משפחת שרה' }]);
    expect(host.textContent).toContain('הספר משפחת שרה נפתח');
    expect(store.returnTo).toBeNull();
  });
  it('an unavailable invite does not trap the person either', async () => {
    await render(inv({ usedBy: 'uSomeoneElse9Lm2Zx7Qw' }));
    expect(host.textContent).toContain('ההזמנה לא זמינה');
    expect(store.returnTo).toBeNull();
  });
  it('signed out, the address is kept for after the sign-in', async () => {
    store.returnTo = null;
    await render(inv(), null);
    expect(store.returnTo).toBe(`#/book-invite/${INVITE_ID}`);
  });
});
