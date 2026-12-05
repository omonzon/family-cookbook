import type { User } from 'firebase/auth';
import { Timestamp } from 'firebase/firestore';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BlockedMember, Family, Invite, Member } from '../families/api';

// Open family links (no email, shared on WhatsApp) are viewer-only: the form fixes the role to
// viewer while the email is empty and says why; a personal invite keeps the editor/viewer choice.

const created: { email: string; role: string }[] = [];
let mockInvites: Invite[] = [];
const removed: { familyId: string; uid: string; by: string }[] = [];
const unblocked: { familyId: string; uid: string }[] = [];
let mockMembers: Member[] = [];
let mockBlocked: BlockedMember[] = [];

vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../families/api', () => ({
  INVITE_DAYS: 7,
  ROLE_LABELS: { owner: 'מנהל/ת', editor: 'עורך/ת', viewer: 'צפייה בלבד' },
  createInvite: vi.fn(async (_u: unknown, _f: unknown, email: string, role: string) => {
    created.push({ email, role });
    return `iNew${created.length}aB1cD2eF3gH4iJ5k`;
  }),
  inviteLink: (f: string, id: string) => `https://cook.example/#/invite/${f}/${id}`,
  bookInviteLink: (id: string) => `https://cook.example/#/book-invite/${id}`,
  leaveFamily: vi.fn(),
  removeMember: vi.fn(async (familyId: string, uid: string, by: string) => {
    removed.push({ familyId, uid, by });
  }),
  unblockMember: vi.fn(async (familyId: string, uid: string) => {
    unblocked.push({ familyId, uid });
  }),
  resendBookInvite: vi.fn(),
  resendInvite: vi.fn(),
  revokeBookInvite: vi.fn(),
  sendBookInvite: vi.fn(),
  revokeInvite: vi.fn(),
  setKitniyotOnPassover: vi.fn(),
  setMemberRole: vi.fn(),
}));
vi.mock('../families/bookInvites', () => ({ BOOK_INVITE_LIMIT: 10, BookInviteLimitError: class extends Error {}, BookInviteSelfError: class extends Error {} }));
vi.mock('../families/hooks', () => ({
  useInvites: () => ({ status: 'ready', data: mockInvites }),
  useMembers: () => ({ status: 'ready', data: mockMembers }),
  useMyBookInvites: () => ({ status: 'ready', data: [] }),
  useBlockedMembers: () => ({ status: 'ready', data: mockBlocked }),
}));
vi.mock('../transfers/TransferPanels', () => ({ OutboxPanel: () => null, BlockedSendersPanel: () => null }));
vi.mock('../backup/BackupPanel', () => ({ default: () => null }));
const { FamilySettingsPage } = await import('./FamilySettingsPage');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const user = { uid: 'uAlice8f2LmZ0aTqXy12', email: 'ima.cohen@example.com', displayName: 'אמא כהן' } as User;
const family: Family = { id: 'fCohen7kQ2mZ9xLp3Rt8', name: 'משפחת כהן מחיפה', ownerUid: user.uid };

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  created.length = 0;
  mockInvites = [];
  removed.length = 0;
  unblocked.length = 0;
  mockMembers = [];
  mockBlocked = [];
});

async function render() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => {
    root?.render(<FamilySettingsPage user={user} family={family} role="owner" onFamilyChanged={() => {}} />);
  });
}
const roleSelect = () => host.querySelector<HTMLSelectElement>('select[name="inviteRole"]');
const emailInput = () => host.querySelector<HTMLInputElement>('input[name="inviteEmail"]');
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);

/** Types into a React-controlled field (React listens for the native input event). */
function setField(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')?.set?.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
}

// A member the manager removes is blocked from open links (one batch, in removeMember); the manager
// sees whom they removed and may let them in again.
describe('removing a member blocks them from open links; the manager may unblock', () => {
  const dod: Member = { uid: 'uDod7hNc4Ye2UbQ5Ab12', email: 'dod.moshe@example.com', displayName: 'דוד משה', role: 'viewer', familyId: family.id };
  it('"הסרה" removes the member as me (the manager)', async () => {
    mockMembers = [{ uid: user.uid, email: 'ima.cohen@example.com', displayName: 'אמא כהן', role: 'owner', familyId: family.id }, dod];
    await render();
    await act(async () => button('הסרה')?.click());
    expect(removed).toEqual([{ familyId: family.id, uid: dod.uid, by: user.uid }]);
  });
  it('lists the removed members (no names are kept) with the date, and unblocks one', async () => {
    mockBlocked = [{ uid: dod.uid, blockedAt: Timestamp.fromMillis(Date.parse('2026-11-15T10:00:00Z')), by: user.uid }];
    await render();
    const panel = [...host.querySelectorAll('section')].find((s) => s.querySelector('h2')?.textContent === 'הוסרו מהספר');
    expect(panel?.textContent).toContain('לא יוכלו להצטרף שוב דרך קישור פתוח');
    expect(panel?.textContent).toContain('15 בנובמבר');
    const unblock = [...(panel?.querySelectorAll('button') ?? [])].find((b) => b.textContent?.trim() === 'ביטול החסימה');
    await act(async () => unblock?.click());
    expect(unblocked).toEqual([{ familyId: family.id, uid: dod.uid }]);
  });
  it('shows no such panel when nobody is blocked', async () => {
    await render();
    expect([...host.querySelectorAll('h2')].some((h) => h.textContent === 'הוסרו מהספר')).toBe(false);
  });
});

describe('the invite form: open links are viewer-only', () => {
  it('with no email the role is fixed to viewer, explained, and the link is created as viewer', async () => {
    await render();
    expect(roleSelect()?.value).toBe('viewer');
    expect(roleSelect()?.disabled).toBe(true);
    expect(host.textContent).toContain('קישור פתוח מצרף בהרשאת צפייה בלבד');
    await act(async () => button('יצירת קישור הזמנה')?.click());
    expect(created).toEqual([{ email: '', role: 'viewer' }]);
  });
  it('a personal invite offers editor, and clearing the email falls back to viewer', async () => {
    await render();
    const email = emailInput();
    const select = roleSelect();
    if (!email || !select) throw new Error('form not rendered');
    await act(async () => setField(email, 'savta.rivka@example.com'));
    expect(roleSelect()?.disabled).toBe(false);
    expect(roleSelect()?.value).toBe('editor');
    await act(async () => button('יצירת קישור הזמנה')?.click());
    expect(created.at(-1)).toEqual({ email: 'savta.rivka@example.com', role: 'editor' });
    // The email field empties after creating; the next (open) link is viewer even though editor was chosen.
    await act(async () => button('יצירת קישור הזמנה')?.click());
    expect(created.at(-1)).toEqual({ email: '', role: 'viewer' });
  });
  it('an open link made as editor before the change is marked as no longer working, without a WhatsApp button', async () => {
    mockInvites = [
      { id: 'iOldOpen8f2LmZ0aTqXy1', email: '', role: 'editor', familyName: family.name, expiresAt: Timestamp.fromMillis(Date.now() + 86_400_000), usedBy: null },
    ];
    await render();
    expect(host.textContent).toContain('הקישור הפתוח הזה כבר לא פעיל');
    const pending = [...host.querySelectorAll('section')].find((s) => s.textContent?.includes('הזמנות שעדיין לא נוצלו'));
    expect([...(pending?.querySelectorAll('button') ?? [])].some((b) => b.textContent?.includes('WhatsApp'))).toBe(false);
  });
});
