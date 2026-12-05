import { collection, collectionGroup, deleteDoc, doc, getDocs, query, serverTimestamp, setDoc, where, type DocumentReference } from 'firebase/firestore';
import { db } from '../firebase/db';

// Firestore side of the family star ratings: families/{f}/recipes/{r}/ratings/{uid}. Writes go to
// the persistent cache first, so rating works offline. No React here (recipe purge and account
// deletion import it); the live listener is in useStarRatings.ts.

export const ratingsRef = (f: string, r: string) => collection(db, 'families', f, 'recipes', r, 'ratings');

/** My rating: the doc id and the uid field are both mine (the rules check both). */
export function setMyStars(uid: string, familyId: string, recipeId: string, stars: number): Promise<void> {
  return setDoc(doc(ratingsRef(familyId, recipeId), uid), { uid, stars, updatedAt: serverTimestamp() });
}

export function clearMyStars(uid: string, familyId: string, recipeId: string): Promise<void> {
  return deleteDoc(doc(ratingsRef(familyId, recipeId), uid));
}

/** Every rating of a recipe, for purging it (the rules let an editor remove them only with the recipe). */
export async function ratingRefsOf(familyId: string, recipeId: string): Promise<DocumentReference[]> {
  return (await getDocs(ratingsRef(familyId, recipeId))).docs.map((d) => d.ref);
}

/** My ratings in every family, for "delete my account". */
export async function myRatingRefs(uid: string): Promise<DocumentReference[]> {
  return (await getDocs(query(collectionGroup(db, 'ratings'), where('uid', '==', uid)))).docs.map((d) => d.ref);
}
