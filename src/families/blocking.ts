import { collection, deleteDoc, doc, getDoc, getDocs, query, serverTimestamp, where, writeBatch, type Firestore } from 'firebase/firestore';

/**
 * Removing a member (a manager's action): the membership goes and `families/{f}/blocked/{uid}` is
 * written in the same batch, so the person cannot walk back in through an open family link that is
 * still valid (the Rules check it on joining through one). The unused personal invites to their
 * address are withdrawn in the same batch too, so an older invite does not undo the removal; a
 * personal invite a manager sends after the removal still works, and a manager may unblock.
 * Removing someone a second time (re-invited, rejoined) overwrites the old entry.
 * Leaving on your own (`leaveFamily`) blocks nothing.
 */
export async function removeMemberIn(db: Firestore, familyId: string, uid: string, byUid: string): Promise<void> {
  const member = await getDoc(doc(db, 'families', familyId, 'members', uid));
  const email = member.data()?.email;
  // One equality filter (no composite index); "unused" is filtered here.
  const invites =
    typeof email === 'string' && email
      ? (await getDocs(query(collection(db, 'families', familyId, 'invites'), where('email', '==', email)))).docs.filter((d) => d.data().usedBy == null)
      : [];
  const b = writeBatch(db);
  b.delete(doc(db, 'families', familyId, 'members', uid));
  b.set(doc(db, 'families', familyId, 'blocked', uid), { uid, blockedAt: serverTimestamp(), by: byUid });
  for (const inv of invites) b.delete(inv.ref);
  return b.commit();
}

/** A manager lets a removed member join through open links again. */
export function unblockMemberIn(db: Firestore, familyId: string, uid: string): Promise<void> {
  return deleteDoc(doc(db, 'families', familyId, 'blocked', uid));
}
