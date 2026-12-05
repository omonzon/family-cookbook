import { deleteUser, reauthenticateWithPopup, GoogleAuthProvider, type User } from 'firebase/auth';
import { collection, collectionGroup, doc, getDocs, getDocsFromServer, query, where, writeBatch, type DocumentReference } from 'firebase/firestore';
import { db } from '../firebase/db';
import { idToken, photoConfig } from '../images/config';
import { destroyImage } from '../images/upload';
import { parseRecipe } from '../model/recipe';
import { clearDeviceData } from '../auth/deviceData';
import { purgeRecipe, trashRecipe } from '../recipes/api';
import { leaveFamily, type Member } from '../families/api';
import { assertAlone, docsOrNoneIfDenied, type FamilyAction } from './plan';
import { deleteMyTransferDataIn } from '../transfers/api';
import { myRatingRefs } from '../stars/api';

// "Delete my account" (Phase 7 item 6). Every step is a write the rules allow for exactly this:
// my own entries, my favourites, my membership (after handing over or deleting a family I own),
// my profile, and finally the Auth user. Re-running it after an interruption is safe.

async function deleteRefs(refs: readonly DocumentReference[]): Promise<void> {
  for (let i = 0; i < refs.length; i += 400) {
    const b = writeBatch(db);
    for (const r of refs.slice(i, i + 400)) b.delete(r);
    await b.commit();
  }
}

const familyOfPath = (path: string) => /^families\/([^/]+)\//.exec(path)?.[1] ?? '';

/** My "הכנתי את זה" entries (with their photos), comments and star ratings, in every family. */
async function deleteMyEntries(uid: string): Promise<number> {
  const [made, comments, bookInvites, ratings] = await Promise.all([
    getDocs(query(collectionGroup(db, 'madeIt'), where('uid', '==', uid))),
    getDocs(query(collectionGroup(db, 'comments'), where('uid', '==', uid))),
    // The "open a book of your own" invites I sent hold other people's email addresses.
    getDocs(query(collection(db, 'familyInvites'), where('createdBy', '==', uid))),
    myRatingRefs(uid),
  ]);
  await deleteRefs([...made.docs.map((d) => d.ref), ...comments.docs.map((d) => d.ref), ...bookInvites.docs.map((d) => d.ref), ...ratings]);
  if (photoConfig) {
    for (const d of made.docs) {
      const imageId = d.data().imageId;
      if (typeof imageId === 'string') void destroyImage(photoConfig.workerUrl, idToken, familyOfPath(d.ref.path), imageId).catch(() => {});
    }
  }
  return made.size + comments.size;
}

/** The creator hands the book to `to` (made a manager first if they are not one) and leaves: one batch. */
async function handOverAndLeave(f: string, uid: string, to: { uid: string; role: Member['role'] }): Promise<void> {
  await leaveFamily(f, uid, { newOwnerUid: to.uid, promote: to.role !== 'owner' });
}

/** A family I own alone: recipes to the trash and purged, then everything else, then the family. */
async function deleteFamily(user: User, f: string, familyName: string, onStep: (s: string) => void): Promise<void> {
  // The rules can't count members, so check from the server: first revoke pending invites (nobody
  // new can join), then make sure I'm alone, before anything is deleted, and again at the end.
  const stillAlone = async () =>
    assertAlone(f, familyName, (await getDocsFromServer(collection(db, 'families', f, 'members'))).docs.map((d) => d.id), user.uid);
  await deleteRefs((await getDocs(collection(db, 'families', f, 'invites'))).docs.map((d) => d.ref));
  await stillAlone();
  const recipes = (await getDocs(collection(db, 'families', f, 'recipes'))).docs.map((d) => parseRecipe(d.id, d.data()));
  let n = 0;
  for (const r of recipes) {
    onStep(`מוחקים מתכונים… ${++n}/${recipes.length}`);
    if (!r.deletedAt) await trashRecipe(user, f, r);
    await purgeRecipe(f, r);
  }
  onStep('מוחקים תכנון, רשימות והזמנות…');
  const lists = await getDocs(collection(db, 'families', f, 'shoppingLists'));
  for (const l of lists.docs) await deleteRefs([...(await getDocs(collection(l.ref, 'items'))).docs.map((d) => d.ref), l.ref]);
  const [plans, invites, blocked] = await Promise.all([
    getDocs(collection(db, 'families', f, 'plans')),
    getDocs(collection(db, 'families', f, 'invites')),
    // Removed members (uids), kept out of open links. Rules without `blocked` refuse the list: then
    // there is nothing to delete, and the account deletion goes on.
    docsOrNoneIfDenied(getDocs(collection(db, 'families', f, 'blocked'))),
  ]);
  await deleteRefs([...plans.docs.map((d) => d.ref), ...invites.docs.map((d) => d.ref), ...blocked.map((d) => d.ref)]);
  // The last batch: the option lists (the rules allow them only together with the family), my
  // favourites, the family and my membership.
  onStep('מוחקים את הספר…');
  await stillAlone();
  const optionLists = await getDocs(collection(db, 'families', f, 'options'));
  const items = (await Promise.all(optionLists.docs.map((o) => getDocs(collection(o.ref, 'items'))))).flatMap((s) => s.docs.map((d) => d.ref));
  const last = writeBatch(db);
  for (const r of [...items, ...optionLists.docs.map((d) => d.ref)].slice(0, 490)) last.delete(r);
  last.delete(doc(db, 'families', f, 'favorites', user.uid));
  last.delete(doc(db, 'families', f));
  last.delete(doc(db, 'families', f, 'members', user.uid));
  await last.commit();
}

export const ACCOUNT_DELETED_KEY = 'cookbook.accountDeleted';

/**
 * Deletes all my data, then the Auth user. `handTo` picks the new owner per family (defaults to
 * the plan's choice). Throws the Auth error if Firebase wants a fresh sign-in at the very end;
 * the data is gone by then, and running it again only deletes the Auth user.
 */
export async function deleteAccount(user: User, plan: readonly FamilyAction[], handTo: Readonly<Record<string, string>>, onStep: (s: string) => void): Promise<void> {
  onStep('מוחקים את "הכנתי את זה", התגובות והדירוגים שלי…');
  await deleteMyEntries(user.uid);
  // Item 6: the recipes I sent to other books (they hold the addressees' emails), unclaimed ones sent to me, and my blocked senders.
  await deleteMyTransferDataIn(db, user.uid, user.email);
  for (const p of plan) {
    onStep(`${p.familyName}…`);
    if (p.action === 'leave') await leaveFamily(p.familyId, user.uid);
    else if (p.action === 'transfer') {
      const to = p.candidates.find((c) => c.uid === handTo[p.familyId]) ?? p.to;
      await handOverAndLeave(p.familyId, user.uid, to);
    } else await deleteFamily(user, p.familyId, p.familyName, onStep);
  }
  onStep('מוחקים את ההגדרות שלי…');
  const finalBatch = writeBatch(db);
  finalBatch.delete(doc(db, 'users', user.uid));
  finalBatch.delete(doc(db, 'familyInviteQuota', user.uid));
  finalBatch.delete(doc(db, 'recipeTransferQuota', user.uid));
  await finalBatch.commit();
  onStep('מוחקים את החשבון…');
  try {
    sessionStorage.setItem(ACCOUNT_DELETED_KEY, '1');
  } catch {
    /* private mode */
  }
  clearDeviceData();
  await deleteUser(user);
}

export async function reauthWithGoogle(user: User): Promise<void> {
  const p = new GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  await reauthenticateWithPopup(user, p);
}

export const isRecentLoginError = (e: unknown) => typeof e === 'object' && e !== null && 'code' in e && e.code === 'auth/requires-recent-login';
