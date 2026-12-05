import { describe, expect, it } from 'vitest';
import type { Member } from './api';
import { canDemote, checkLeave, managersOf } from './managers';

const m = (uid: string, role: Member['role'], displayName: string, f = 'fCohen'): Member => ({ uid, role, displayName, email: `${uid}@example.com`, familyId: f });

const ALICE = m('uAlice8f2LmZ0aTq', 'owner', 'אמא');
const ERIN = m('uErin5pQ8wX2nB7c', 'owner', 'ארין');
const FRANK = m('uFrank3dT6vK9mZ1', 'owner', 'פרנק');
const BOB = m('uBob9kX93pWv1RdS', 'editor', 'דוד יוסי');
const CAROL = m('uCarol7hNc4Ye2Ub', 'viewer', 'סבא משה');

describe('managersOf', () => {
  it('lists every manager, in name order', () => {
    expect(managersOf([FRANK, BOB, ALICE, CAROL, ERIN]).map((x) => x.uid)).toEqual([ALICE.uid, ERIN.uid, FRANK.uid]);
  });
  it('is empty without managers or members', () => {
    expect(managersOf([BOB, CAROL])).toEqual([]);
    expect(managersOf([])).toEqual([]);
  });
});

describe('checkLeave: who may leave a family book', () => {
  it('an editor or a viewer always may, and nothing moves', () => {
    expect(checkLeave(BOB.uid, ALICE.uid, [ALICE, BOB])).toEqual({ ok: true, newOwnerUid: null });
    expect(checkLeave(CAROL.uid, ALICE.uid, [ALICE, CAROL])).toEqual({ ok: true, newOwnerUid: null });
  });
  it('the only manager may not, and is told why', () => {
    const r = checkLeave(ALICE.uid, ALICE.uid, [ALICE, BOB, CAROL]);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/מנהל\/ת נוסף\/ת/);
  });
  it('a manager who is not the creator leaves, and ownerUid stays', () => {
    expect(checkLeave(ERIN.uid, ALICE.uid, [ALICE, ERIN, BOB])).toEqual({ ok: true, newOwnerUid: null });
  });
  it('the creator may leave when another manager exists, and ownerUid moves to the first of them by name', () => {
    expect(checkLeave(ALICE.uid, ALICE.uid, [ALICE, FRANK, ERIN, BOB])).toMatchObject({ ok: true, newOwnerUid: ERIN.uid });
  });
  it('returns sorted successor candidates when the creator leaves with multiple other managers', () => {
    expect(checkLeave(ALICE.uid, ALICE.uid, [ALICE, FRANK, ERIN, BOB])).toEqual({
      ok: true,
      newOwnerUid: ERIN.uid,
      candidates: [ERIN, FRANK],
    });
  });
  it('editors and viewers are no substitute for a second manager', () => {
    expect(checkLeave(ALICE.uid, ALICE.uid, [ALICE, BOB, CAROL]).ok).toBe(false);
  });
  it('someone who is not in the list may not', () => {
    expect(checkLeave('uMallory0000000000', ALICE.uid, [ALICE, BOB]).ok).toBe(false);
  });
});

describe('canDemote', () => {
  it('another manager who is not the creator can be demoted, by the creator or by another manager', () => {
    expect(canDemote(ERIN, ALICE.uid, ALICE.uid)).toBe(true);
    expect(canDemote(ERIN, FRANK.uid, ALICE.uid)).toBe(true);
  });
  it('is false for the creator, for myself and for people who are no manager', () => {
    expect(canDemote(ALICE, ERIN.uid, ALICE.uid)).toBe(false);
    expect(canDemote(ERIN, ERIN.uid, ALICE.uid)).toBe(false);
    expect(canDemote(BOB, ERIN.uid, ALICE.uid)).toBe(false);
  });
});
