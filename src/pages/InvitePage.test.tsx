import type { User } from 'firebase/auth';
import { Timestamp } from 'firebase/firestore';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Invite } from '../families/api';

// Every invite, open WhatsApp links included, asks before joining: "להצטרף לספר X בתור Y?" with join
// and cancel. Nothing is written until the person presses join.

const accepted: { familyId: string; inviteId: string; role: string }[] = [];
let mockInvite: Invite | null = null;

vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../auth/service', () => ({ rememberReturnTo: vi.fn(), takeReturnTo: vi.fn(() => null), signOut: vi.fn() }));
vi.mock('../auth/SignInPage', () => ({ SignInPage: () => null }));
vi.mock('../families/api', () => ({
  ROLE_LABELS: { owner: 'מנהל/ת', editor: 'עורך/ת', viewer: 'צפייה בלבד' },
  readInvite: vi.fn(async () => mockInvite),
  acceptInvite: vi.fn(async (_u: unknown, familyId: string, inv: Invite) => {
    accepted.push({ familyId, inviteId: inv.id, role: inv.role });
  }),
}));
const { InvitePage } = await import('./InvitePage');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FAM = 'fBenDavid4Pq7Lm2Zx9a';
const FAMILY_NAME = 'משפחת בן-דוד מירושלים';
const user = { uid: 'uNechda4Pq7Lm2Zx9Ab12', email: 'nechda@example.co.il', emailVerified: true } as User;
const inv = (over: Partial<Invite>): Invite => ({
  id: 'iOpenLink8f2LmZ0aTqXy',
  email: '',
  role: 'viewer',
  familyName: FAMILY_NAME,
  expiresAt: Timestamp.fromMillis(Date.now() + 3 * 86_400_000),
  usedBy: null,
  ...over,
});

let root: Root | null = null;
let host: HTMLElement;
let joined: string[] = [];
beforeEach(() => {
  window.location.hash = '#/invite/x/y';
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  accepted.length = 0;
  joined = [];
  mockInvite = null;
});

async function render(invite: Invite) {
  mockInvite = invite;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(<InvitePage user={user} familyId={FAM} inviteId={invite.id} memberOf={() => false} onJoined={(f) => joined.push(f)} />);
  });
}
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);

describe('InvitePage asks before joining', () => {
  it('an open WhatsApp link shows the question and does not join on its own', async () => {
    await render(inv({}));
    expect(host.textContent).toContain(`להצטרף לספר ${FAMILY_NAME} בתור צפייה בלבד?`);
    expect(accepted).toEqual([]);
    await act(async () => button('הצטרפות לספר')?.click());
    expect(accepted).toEqual([{ familyId: FAM, inviteId: 'iOpenLink8f2LmZ0aTqXy', role: 'viewer' }]);
    expect(joined).toEqual([FAM]);
    expect(host.textContent).toContain(`הצטרפתם אל ${FAMILY_NAME}`);
  });
  it('a personal editor invite asks too, naming the role', async () => {
    await render(inv({ id: 'iPersonal9kX93pWv1RdS', email: 'nechda@example.co.il', role: 'editor' }));
    expect(host.textContent).toContain(`להצטרף לספר ${FAMILY_NAME} בתור עורך/ת?`);
    expect(accepted).toEqual([]);
    await act(async () => button('הצטרפות לספר')?.click());
    expect(accepted).toEqual([{ familyId: FAM, inviteId: 'iPersonal9kX93pWv1RdS', role: 'editor' }]);
  });
  it('cancel goes back to the app without joining', async () => {
    await render(inv({}));
    await act(async () => button('ביטול')?.click());
    expect(accepted).toEqual([]);
    expect(window.location.hash).toBe('#/');
  });
  it('an open link with the editor role (made before open links became viewer-only) is unavailable', async () => {
    await render(inv({ role: 'editor' }));
    expect(host.textContent).toContain('ההזמנה לא זמינה');
    expect(button('הצטרפות לספר')).toBeUndefined();
    expect(accepted).toEqual([]);
  });
});
