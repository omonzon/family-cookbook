import { query } from 'firebase/firestore';
import { useLiveQuery, type Live } from '../families/hooks';
import { ratingsRef } from './api';
import { readStarRating, type StarRating } from './model';

/**
 * The ratings of one open recipe: a single listener, only while its page is open (never on the
 * book's list, which would cost a read per recipe). Offline it answers from the persistent cache.
 */
export function useStarRatings(familyId: string, recipeId: string): Live<(StarRating | null)[]> {
  return useLiveQuery(`${familyId}/${recipeId}/ratings`, () => query(ratingsRef(familyId, recipeId)), (id, d) => readStarRating(id, d));
}
