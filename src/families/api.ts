import type { User } from 'firebase/auth';
import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase/db';
import { normalizeEmail } from '../auth/service';
import { addAllSeedsToBatch } from '../options/api';
import { setOptimisticLastFamilyId } from '../prefs/profileStore';
import { readCachedMemberships, writeCachedFamily, writeCachedMemberships } from '../pwa/localSnapshot';
import { removeMemberIn, unblockMemberIn } from './blocking';
import { sendBookInviteIn } from './bookInvites';
import { inviteExpiry, inviteRoleFor, resendInviteIn } from './invites';
import { displayNameOf } from './whatsappInvite';

export { displayNameOf };

export type Role = 'owner' | 'editor' | 'viewer';

export interface Family {
  id: string;
  name: string;
  ownerUid: string;
  /** Whether recipes with kitniyot count as Passover recipes in this family (PLAN.md §13א). */
  kitniyotOnPassover?: boolean;
  /** Set when opened via a new-book invite (`familyInvites`): prevents chaining further new-book invites. */
  fromFamilyInviteId?: string;
}

export interface Member {
  uid: string;
  email: string;
  displayName?: string;
  role: Role;
  familyId: string;
}

export interface Invite {
  id: string;
  email: string;
  role: Exclude<Role, 'owner'>;
  familyName: string;
  expiresAt: Timestamp;
  usedBy: string | null;
}

/** `families/{f}/blocked/{uid}`: a member a manager removed, kept out of open family links. No name or email is kept. */
export interface BlockedMember {
  uid: string;
  blockedAt: Timestamp;
  by: string;
}

export const ROLE_LABELS: Record<Role, string> = { owner: 'מנהל/ת', editor: 'עורך/ת', viewer: 'צפייה בלבד' };
export { INVITE_DAYS } from './invites';

export const familyRef = (f: string) => doc(db, 'families', f);
export const memberRef = (f: string, uid: string) => doc(db, 'families', f, 'members', uid);
export const inviteRef = (f: string, id: string) => doc(db, 'families', f, 'invites', id);
export const userRef = (uid: string) => doc(db, 'users', uid);

export function inviteLink(familyId: string, inviteId: string): string {
  return `${window.location.origin}/#/invite/${familyId}/${inviteId}`;
}

/** Family + owner member + lastFamilyId in one batch (the rules require the first two together). */
export async function createFamily(user: User, rawName: string): Promise<string> {
  const name = rawName.trim();
  const ref = doc(collection(db, 'families'));
  const b = writeBatch(db);
  b.set(ref, { name, ownerUid: user.uid, createdAt: serverTimestamp(), schemaVersion: 1, kitniyotOnPassover: false });
  b.set(memberRef(ref.id, user.uid), {
    uid: user.uid,
    email: normalizeEmail(user.email ?? ''),
    displayName: displayNameOf(user),
    role: 'owner',
    joinedAt: serverTimestamp(),
  });
  b.set(userRef(user.uid), { lastFamilyId: ref.id, updatedAt: serverTimestamp(), schemaVersion: 1 }, { merge: true });
  addAllSeedsToBatch(b, ref.id); // option lists with their starting values (PLAN.md §13א)
  await b.commit();
  return ref.id;
}

export const setKitniyotOnPassover = (familyId: string, value: boolean) => updateDoc(familyRef(familyId), { kitniyotOnPassover: value });

export async function createInvite(user: User, family: Family, rawEmail: string, role: Invite['role']): Promise<string> {
  const ref = doc(collection(db, 'families', family.id, 'invites')); // random 20-char id = the token
  await setDoc(ref, {
    email: normalizeEmail(rawEmail),
    role: inviteRoleFor(rawEmail, role), // an open link (no email) is viewer-only
    familyName: family.name,
    createdBy: user.uid,
    createdAt: serverTimestamp(),
    expiresAt: inviteExpiry(),
    usedBy: null,
    usedAt: null,
  });
  return ref.id;
}

/** "שליחה מחדש": replaces an unused invite (expired ones too) by a new link for the same email and role. */
export const resendInvite = (user: User, family: Family, oldInviteId: string) => resendInviteIn(db, user, family.id, family.name, oldInviteId);

export async function readInvite(familyId: string, inviteId: string): Promise<Invite | null> {
  const snap = await getDoc(inviteRef(familyId, inviteId));
  return snap.exists() ? ({ id: snap.id, ...snap.data() } as Invite) : null;
}

/** Joins with the invited role. Personal invites are burned atomically; open invites (email === '') stay reusable until expiry/revocation. */
export async function acceptInvite(user: User, familyId: string, invite: Invite): Promise<void> {
  const email = normalizeEmail(user.email ?? '');
  const displayName = displayNameOf(user);
  const b = writeBatch(db);
  b.set(memberRef(familyId, user.uid), {
    uid: user.uid,
    email,
    displayName,
    role: invite.role,
    joinedAt: serverTimestamp(),
    inviteId: invite.id,
  });
  if (invite.email) {
    b.update(inviteRef(familyId, invite.id), { usedBy: user.uid, usedAt: serverTimestamp() });
  }
  b.set(userRef(user.uid), { lastFamilyId: familyId, updatedAt: serverTimestamp(), schemaVersion: 1 }, { merge: true });
  await b.commit();

  // Warm the local snapshot and Firestore cache immediately so navigating to `#/` never flashes NoFamilyPage.
  const prevMembers = readCachedMemberships(user.uid) ?? [];
  const nextMember: Member = { uid: user.uid, email, displayName, role: invite.role, familyId };
  writeCachedMemberships(user.uid, [...prevMembers.filter((m) => m.familyId !== familyId), nextMember]);
  try {
    const famSnap = await getDoc(familyRef(familyId));
    if (famSnap.exists()) {
      writeCachedFamily({ id: famSnap.id, ...(famSnap.data() as Omit<Family, 'id'>) });
    } else {
      writeCachedFamily({ id: familyId, name: invite.familyName, ownerUid: '' });
    }
  } catch {
    writeCachedFamily({ id: familyId, name: invite.familyName, ownerUid: '' });
  }
}

export const revokeInvite = (familyId: string, inviteId: string) => deleteDoc(inviteRef(familyId, inviteId));
/** Editor, viewer or manager ('owner'). Turning a manager back is `editor` only (the Rules). */
export const setMemberRole = (familyId: string, uid: string, role: Role) =>
  updateDoc(memberRef(familyId, uid), { role });
/** A manager removes a member and, in the same batch, blocks them from open family links (blocking.ts). */
export const removeMember = (familyId: string, uid: string, byUid: string) => removeMemberIn(db, familyId, uid, byUid);
/** A manager lets a removed member join through open links again. */
export const unblockMember = (familyId: string, uid: string) => unblockMemberIn(db, familyId, uid);

/**
 * I leave a family book: my favourites and my membership go in one batch. When I am the creator
 * (`ownerUid`), `newOwnerUid` takes over in the same batch, and is made a manager first if they are
 * not one (`promote`); the Rules accept the creator leaving only with another manager in place.
 */
export async function leaveFamily(familyId: string, uid: string, hand?: { newOwnerUid: string; promote: boolean }): Promise<void> {
  const b = writeBatch(db);
  if (hand) {
    b.update(familyRef(familyId), { ownerUid: hand.newOwnerUid });
    if (hand.promote) b.update(memberRef(familyId, hand.newOwnerUid), { role: 'owner' });
  }
  b.delete(doc(db, 'families', familyId, 'favorites', uid));
  b.delete(memberRef(familyId, uid));
  await b.commit();
}

function scrollPageToTop(): void {
  if (typeof window === 'undefined') return;
  try {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  } catch {
    window.scrollTo(0, 0);
  }
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
}

export function selectFamily(uid: string, familyId: string) {
  setOptimisticLastFamilyId(uid, familyId);
  if (typeof window !== 'undefined') {
    if (window.location.hash && window.location.hash !== '#/' && window.location.hash !== '#') {
      window.location.hash = '#/';
    }
    scrollPageToTop();
  }
  return setDoc(userRef(uid), { lastFamilyId: familyId, updatedAt: serverTimestamp(), schemaVersion: 1 }, { merge: true });
}


// ---- "Open a book of your own" (familyInvites): a manager invites a person to a NEW book ----

export interface BookInvite {
  id: string;
  email: string;
  viaFamilyId: string;
  createdAt: Timestamp;
  expiresAt: Timestamp;
  usedBy: string | null;
  familyId: string | null;
}

export const bookInviteLink = (inviteId: string) => `${window.location.origin}/#/book-invite/${inviteId}`;
export const bookInviteRef = (id: string) => doc(db, 'familyInvites', id);

export const sendBookInvite = (user: User, viaFamilyId: string, rawEmail: string) =>
  sendBookInviteIn(db, { uid: user.uid, email: user.email }, viaFamilyId, rawEmail);
/** "שליחה מחדש": a new link for the same address; the old one stops working. */
export const resendBookInvite = (user: User, viaFamilyId: string, oldInviteId: string) =>
  sendBookInviteIn(db, { uid: user.uid, email: user.email }, viaFamilyId, '', { replace: oldInviteId });
export const revokeBookInvite = (inviteId: string) => deleteDoc(bookInviteRef(inviteId));

export async function readBookInvite(inviteId: string): Promise<BookInvite | null> {
  const snap = await getDoc(bookInviteRef(inviteId));
  return snap.exists() ? ({ id: snap.id, ...snap.data() } as BookInvite) : null;
}

/** I open my own book with the invite: the book, me as its manager, the seeds and the used invite in one batch. */
export async function redeemBookInvite(user: User, invite: BookInvite, rawName: string): Promise<string> {
  const ref = doc(collection(db, 'families'));
  const b = writeBatch(db);
  b.set(ref, { name: rawName.trim(), ownerUid: user.uid, createdAt: serverTimestamp(), schemaVersion: 1, kitniyotOnPassover: false, fromFamilyInviteId: invite.id });
  b.set(memberRef(ref.id, user.uid), {
    uid: user.uid,
    email: normalizeEmail(user.email ?? ''),
    displayName: displayNameOf(user),
    role: 'owner',
    joinedAt: serverTimestamp(),
  });
  b.set(userRef(user.uid), { lastFamilyId: ref.id, updatedAt: serverTimestamp(), schemaVersion: 1 }, { merge: true });
  addAllSeedsToBatch(b, ref.id);
  b.update(bookInviteRef(invite.id), { usedBy: user.uid, usedAt: serverTimestamp(), familyId: ref.id });
  await b.commit();
  return ref.id;
}
