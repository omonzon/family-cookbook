import { imageIdsOf, type Recipe } from '../model/recipe';

// The owner's "שימוש ומכסות" page (Phase 7 item 7). Spark gives the app no usage API, and the
// Worker has no storage to count AI calls in, so these are client-side estimates; the page links
// to the Firebase and Cloudinary dashboards for the real numbers.

/** Known free limits (Firebase Spark, Cloudinary Free, Gemini free tier). Review when plans change. */
export const FREE_LIMITS = {
  firestoreStorageBytes: 1024 ** 3, // 1 GiB stored
  firestoreReadsPerDay: 50_000,
  firestoreWritesPerDay: 20_000,
  cloudinaryCredits: 25, // per month; 1 credit ≈ 1 GB stored or delivered
  /** An assumption for the configured Flash model; Google changes free-tier quotas. */
  geminiRequestsPerDay: 250,
  emailLinksPerDay: 5, // sign-in emails for the whole project
} as const;
export const WARN_AT = 0.7;

/** A compressed WebP photo (≤1600 px) is about this big; Cloudinary stores the original once. */
const PHOTO_BYTES = 350_000;
/** Firestore's stored size is a little above the JSON size (field names, indexes). */
const DOC_OVERHEAD = 1.3;

export interface Meter {
  id: 'firestoreStorage' | 'cloudinaryStorage' | 'ai';
  label: string;
  value: number;
  limit: number;
  share: number;
  warn: boolean;
  unit: 'bytes' | 'count';
}

function meter(id: Meter['id'], label: string, value: number, limit: number, unit: Meter['unit']): Meter {
  const share = limit > 0 ? value / limit : 0;
  return { id, label, value, limit, share, warn: share >= WARN_AT, unit };
}

export function estimateUsage({ recipes, members, aiToday }: { recipes: readonly Recipe[]; members: number; aiToday: number }) {
  const live = recipes.filter((r) => !r.deletedAt);
  const photos = recipes.reduce((n, r) => n + imageIdsOf(r).length, 0);
  const bytes = Math.round(recipes.reduce((n, r) => n + JSON.stringify({ ...r, createdAtRaw: null }).length * 2, 0) * DOC_OVERHEAD);
  return {
    recipes: live.length,
    inTrash: recipes.length - live.length,
    photos,
    members,
    meters: [
      meter('firestoreStorage', 'נפח הנתונים ב-Firestore', bytes, FREE_LIMITS.firestoreStorageBytes, 'bytes'),
      meter('cloudinaryStorage', 'נפח התמונות ב-Cloudinary', photos * PHOTO_BYTES, FREE_LIMITS.cloudinaryCredits * 1e9, 'bytes'),
      meter('ai', 'שימושים ב-AI היום', aiToday, FREE_LIMITS.geminiRequestsPerDay, 'count'),
    ],
  };
}

// ---- AI calls made from this device, per local day (the Worker keeps no counts) ----

export interface SmallStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
const KEY = 'cookbook.aiUses';
const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

function read(s: SmallStore): { day: string; n: number } {
  try {
    const v = JSON.parse(s.getItem(KEY) ?? 'null') as { day?: unknown; n?: unknown } | null;
    return typeof v?.day === 'string' && typeof v.n === 'number' ? { day: v.day, n: v.n } : { day: '', n: 0 };
  } catch {
    return { day: '', n: 0 };
  }
}

export function countAiUse(s: SmallStore, now: Date = new Date()): void {
  try {
    const cur = read(s);
    const day = dayKey(now);
    s.setItem(KEY, JSON.stringify({ day, n: cur.day === day ? cur.n + 1 : 1 }));
  } catch {
    /* storage blocked: the count is only an estimate */
  }
}

export function aiUsesToday(s: SmallStore, now: Date = new Date()): number {
  const cur = read(s);
  return cur.day === dayKey(now) ? cur.n : 0;
}

/** Recipes the family imported with AI on this local day (every import made at least one AI call). */
export function recipesImportedOn(recipes: readonly Recipe[], day: Date): number {
  return recipes.filter((r) => {
    const at = r.source.importedAt;
    const d = typeof at === 'object' && at !== null && typeof (at as { toDate?: unknown }).toDate === 'function' ? (at as { toDate: () => Date }).toDate() : null;
    return d !== null && dayKey(d) === dayKey(day);
  }).length;
}
