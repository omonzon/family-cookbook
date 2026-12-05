import { describe, expect, it } from 'vitest';
import type { Member } from '../families/api';
import { FamilyNotEmptyError, RECENT_LOGIN_MS, assertAlone, docsOrNoneIfDenied, needsRecentLogin, planAccountDeletion } from './plan';

const m = (uid: string, role: Member['role'], displayName: string, familyId: string): Member => ({ uid, role, displayName, email: `${uid}@example.com`, familyId });

describe('what "delete my account" does in each family', () => {
  const memberships = [
    { familyId: 'fCohen', familyName: 'משפחת כהן', role: 'owner' as const },
    { familyId: 'fLevi', familyName: 'משפחת לוי', role: 'viewer' as const },
    { familyId: 'fSolo', familyName: 'הספר שלי', role: 'owner' as const },
    { familyId: 'fViewers', familyName: 'הצד של אבא', role: 'owner' as const },
  ];
  const others = {
    fCohen: [m('uDana', 'viewer', 'דנה', 'fCohen'), m('uYossi', 'editor', 'יוסי', 'fCohen'), m('uAvi', 'editor', 'אבי', 'fCohen')],
    fLevi: [m('uOwner', 'owner', 'רחל', 'fLevi')],
    fSolo: [],
    fViewers: [m('uSaba', 'viewer', 'סבא', 'fViewers')],
  };
  const plan = planAccountDeletion(memberships, others);

  it('a viewer or editor simply leaves', () => {
    expect(plan.find((p) => p.familyId === 'fLevi')).toMatchObject({ action: 'leave' });
  });
  it('an owner with other members hands the family to an editor first (alphabetical), offering everyone else too', () => {
    const cohen = plan.find((p) => p.familyId === 'fCohen');
    expect(cohen?.action).toBe('transfer');
    if (cohen?.action !== 'transfer') return;
    expect(cohen.to.uid).toBe('uAvi');
    expect(cohen.candidates.map((c) => c.uid)).toEqual(['uAvi', 'uYossi', 'uDana']);
  });
  it('with only viewers left, a viewer becomes the owner', () => {
    const v = plan.find((p) => p.familyId === 'fViewers');
    expect(v).toMatchObject({ action: 'transfer', to: { uid: 'uSaba' } });
  });
  it('a sole owner deletes the family', () => {
    expect(plan.find((p) => p.familyId === 'fSolo')).toMatchObject({ action: 'delete', familyName: 'הספר שלי' });
  });
  it('keeps the order of the memberships', () => {
    expect(plan.map((p) => p.familyId)).toEqual(['fCohen', 'fLevi', 'fSolo', 'fViewers']);
  });
});

describe('several managers', () => {
  const mgr = [
    { familyId: 'fTwo', familyName: 'משפחת לוי', role: 'owner' as const, isCreator: false },
    { familyId: 'fMine', familyName: 'משפחת כהן', role: 'owner' as const, isCreator: true },
    { familyId: 'fOnly', familyName: 'הספר שלי', role: 'owner' as const, isCreator: true },
  ];
  const others = {
    fTwo: [m('uCreator', 'owner', 'רחל', 'fTwo'), m('uEd', 'editor', 'אבי', 'fTwo')],
    fMine: [m('uEd2', 'editor', 'אבי', 'fMine'), m('uMgr', 'owner', 'ארין', 'fMine'), m('uMgr2', 'owner', 'דנה', 'fMine')],
    fOnly: [m('uEd3', 'editor', 'גיל', 'fOnly')],
  };
  const plan = planAccountDeletion(mgr, others);

  it('a manager who did not create the book just leaves: another manager stays', () => {
    expect(plan.find((p) => p.familyId === 'fTwo')).toMatchObject({ action: 'leave' });
  });
  it('the creator hands the book to another manager (first by name), with managers listed before everyone else', () => {
    const p = plan.find((x) => x.familyId === 'fMine');
    expect(p?.action).toBe('transfer');
    if (p?.action !== 'transfer') return;
    expect(p.to.uid).toBe('uMgr');
    expect(p.candidates.map((c) => c.uid)).toEqual(['uMgr', 'uMgr2', 'uEd2']);
  });
  it('the only manager still hands over to an editor (who becomes a manager)', () => {
    expect(plan.find((x) => x.familyId === 'fOnly')).toMatchObject({ action: 'transfer', to: { uid: 'uEd3' } });
  });
});

describe('deleting a family only while I am alone in it', () => {
  it('passes when only my own member doc is left', () => {
    expect(() => assertAlone('fSolo', 'הספר שלי', ['uMe00000000000000001'], 'uMe00000000000000001')).not.toThrow();
    expect(() => assertAlone('fSolo', 'הספר שלי', [], 'uMe00000000000000001')).not.toThrow();
  });
  it('stops with a Hebrew message when someone joined in the meantime', () => {
    let caught: unknown;
    try {
      assertAlone('fSolo', 'הספר שלי', ['uMe00000000000000001', 'uNew00000000000000001'], 'uMe00000000000000001');
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(FamilyNotEmptyError);
    expect((caught as Error).message).toContain('הספר שלי');
    expect((caught as Error).message).toMatch(/הצטרף/);
  });
});

describe('recent sign-in', () => {
  const now = new Date('2026-11-07T12:00:00Z');
  it('asks to sign in again when the last sign-in is older than five minutes or unknown', () => {
    expect(needsRecentLogin(new Date(now.getTime() - RECENT_LOGIN_MS + 30_000), now)).toBe(false);
    expect(needsRecentLogin(new Date(now.getTime() - RECENT_LOGIN_MS - 1), now)).toBe(true);
    expect(needsRecentLogin(null, now)).toBe(true);
  });
});

describe('the blocked list while deleting a book: a refusal reads as empty', () => {
  // Rules without `blocked/{uid}` (not yet deployed, or rolled back) refuse the list; deleting the
  // account must go on, since there is nothing of the book's to delete there.
  const denied = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
  it('a permission refusal gives no docs', async () => {
    await expect(docsOrNoneIfDenied(Promise.reject(denied))).resolves.toEqual([]);
  });
  it('the docs come through when allowed', async () => {
    const docs = [{ id: 'uDod7hNc4Ye2UbQ5' }, { id: 'uRemoved9Lm2Zx7Qw' }];
    await expect(docsOrNoneIfDenied(Promise.resolve({ docs }))).resolves.toEqual(docs);
  });
  it('any other failure (offline) still stops the deletion', async () => {
    const offline = Object.assign(new Error('Failed to get documents from server.'), { code: 'unavailable' });
    await expect(docsOrNoneIfDenied(Promise.reject(offline))).rejects.toBe(offline);
  });
});
