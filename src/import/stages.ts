// UX D1: the stages of an AI wait. A plan lists them and says which one is current while the request
// is being sent (`send`); the one after it is the AI working, the one after that the result being
// put in order. The pages move between them on real events (src/components/AiProgress.tsx).

export interface Plan {
  stages: readonly string[];
  /** Index of "שולחים": current from the moment its inputs are ready until the request is out. */
  send: number;
}

export const IMPORT_PLANS = {
  /** Photos, scan pages and PDF pages. */
  images: { stages: ['מכינים את התמונות', 'שולחים', 'ה-AI קורא את המתכון (עד דקה)', 'מסדרים את התוצאה'], send: 1 },
  /** A link: the link is checked first. */
  link: { stages: ['בודקים את הקישור', 'שולחים', 'ה-AI קורא את המתכון (עד דקה)', 'מסדרים את התוצאה'], send: 1 },
  text: { stages: ['שולחים', 'ה-AI קורא את המתכון (עד דקה)', 'מסדרים את התוצאה'], send: 0 },
  video: { stages: ['שולחים את הסרטון', 'ה-AI צופה בסרטון (עד דקה)', 'מסדרים את התוצאה'], send: 0 },
} as const satisfies Record<string, Plan>;

export const ADVISOR_PLANS = {
  /** A photo is attached: it was prepared when it was chosen, so that stage is already done. */
  withPhoto: { stages: ['מכינים את התמונה', 'שולחים', 'היועץ חושב (עד דקה)'], send: 1 },
  text: { stages: ['שולחים', 'היועץ חושב (עד דקה)'], send: 0 },
} as const satisfies Record<string, Plan>;

/** While a chosen photo is being shrunk (before any question is asked). */
export const PHOTO_PREPARING_STAGES = ['מכינים את התמונה'] as const;

/**
 * What the import's waiting screen promises. The photos of a photo import are uploaded to Cloudinary while
 * the AI reads them (UX D1) and destroyed, best effort, when the import is cancelled or finds no recipe:
 * "nothing is saved" is true of the book only. A link, a text or a video has no photos, so no such clause.
 */
export function importWaitNote(stages: readonly string[]): string {
  const photos = stages[0] === IMPORT_PLANS.images.stages[0];
  return photos
    ? 'אפשר להמשיך לחכות כאן. שום דבר לא נשמר בספר בלי שתאשרו; הצילומים עולים בינתיים ונמחקים אם תבטלו.'
    : 'אפשר להמשיך לחכות כאן. שום דבר לא נשמר בספר בלי שתאשרו.';
}
