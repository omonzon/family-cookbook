// Family star ratings ("כמה טעים"): one doc per member under a recipe,
// families/{f}/recipes/{r}/ratings/{uid} = { uid, stars, updatedAt } (firestore.rules → ratings).
// Pure readers and the summary the recipe page shows: the family average, the count and my own.

export const MAX_STARS = 5;
export const STAR_VALUES = [1, 2, 3, 4, 5] as const;

export interface StarRating {
  uid: string;
  stars: number;
}

export interface StarSummary {
  count: number;
  /** Rounded to one decimal; null while nobody has rated. */
  average: number | null;
  /** My own stars, or null when I haven't rated. */
  mine: number | null;
}

const isStars = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= MAX_STARS;

/** The doc id is the rater's uid (the rules require it); a doc with bad stars counts for nothing. */
export function readStarRating(id: string, d: Record<string, unknown>): StarRating | null {
  return isStars(d.stars) ? { uid: id, stars: d.stars } : null;
}

export function summarizeStars(ratings: readonly StarRating[], myUid: string): StarSummary {
  if (ratings.length === 0) return { count: 0, average: null, mine: null };
  const sum = ratings.reduce((n, r) => n + r.stars, 0);
  return {
    count: ratings.length,
    average: Math.round((sum / ratings.length) * 10) / 10,
    mine: ratings.find((r) => r.uid === myUid)?.stars ?? null,
  };
}

export const starLabel = (n: number) => `דירוג ${n} מתוך ${MAX_STARS}`;
export const countLabel = (n: number) => (n === 1 ? 'דירוג אחד' : `${n} דירוגים`);
export const averageText = (avg: number) => (Number.isInteger(avg) ? String(avg) : avg.toFixed(1));
