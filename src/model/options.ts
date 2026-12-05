import { labelKey } from './normalize';

// Family-editable option lists (PLAN.md §13א): families/{f}/options/{listId}/items/{itemId}.
// Items are referenced by generated ID. Code recognises seeded items only by `systemKey`,
// never by label, because the family can rename anything.

export const LIST_IDS = ['course', 'mainIngredient', 'cuisine', 'diet', 'occasion', 'unit', 'aisle', 'meal'] as const;
export type ListId = (typeof LIST_IDS)[number];
export const OPTIONS_SCHEMA_VERSION = 1;
export const LABEL_MAX = 40;

export const LIST_LABELS: Record<ListId, string> = {
  course: 'סוג מנה',
  mainIngredient: 'מרכיב עיקרי',
  cuisine: 'מטבח',
  diet: 'תזונה',
  occasion: 'שבת וחג',
  unit: 'יחידות מידה',
  aisle: 'מחלקות בסופר',
  meal: 'ארוחות בתכנון השבועי',
};

/** Lists whose ids recipes carry as tags (units live on ingredient rows; aisles on shopping items; meals on plans). */
export type TagListId = Exclude<ListId, 'unit' | 'aisle' | 'meal'>;

/** Which recipe field holds IDs from each list (units live on ingredient rows). */
export const RECIPE_FIELD: Record<TagListId,'courseIds' | 'mainIngredientIds' | 'cuisineIds' | 'dietIds' | 'occasionIds'> = {
  course: 'courseIds',
  mainIngredient: 'mainIngredientIds',
  cuisine: 'cuisineIds',
  diet: 'dietIds',
  occasion: 'occasionIds',
};

export const SYSTEM_KEY_RE = /^[a-z][a-z0-9-]{0,39}$/;

export interface OptionItem {
  id: string;
  label: string;
  normLabel: string;
  order: number;
  systemKey: string | null;
  archived: boolean;
  /** 1113b: a meal the weekly planner doesn't show (stays in the list, unlike archived). */
  hidden?: boolean;
}

/** Reads a stored item; null when its required fields are missing (it is then not shown). */
export function parseOptionItem(id: string, data: unknown): OptionItem | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as Record<string, unknown>;
  if (typeof d.label !== 'string' || typeof d.normLabel !== 'string' || typeof d.order !== 'number') return null;
  return {
    id,
    label: d.label,
    normLabel: d.normLabel,
    order: d.order,
    systemKey: typeof d.systemKey === 'string' && SYSTEM_KEY_RE.test(d.systemKey) ? d.systemKey : null,
    archived: d.archived === true,
    ...(d.hidden === true ? { hidden: true } : {}),
  };
}

interface Seed {
  label: string;
  systemKey?: string;
}

// Starting values from PLAN.md §13א. "Other" carries systemKey `other` so it can be found
// without comparing labels.
export const SEED: Record<ListId, readonly Seed[]> = {
  course: [
    { label: 'ארוחת בוקר' },
    { label: 'מנות ראשונות' },
    { label: 'מרקים' },
    { label: 'סלטים' },
    { label: 'עיקריות' },
    { label: 'תוספות' },
    { label: 'לחמים ומאפים מלוחים' },
    { label: 'עוגות' },
    { label: 'עוגיות' },
    { label: 'קינוחים' },
    { label: 'רטבים וממרחים' },
    { label: 'משקאות' },
    { label: 'שימורים וכבושים' },
    { label: 'נשנושים' },
    { label: 'אחר', systemKey: 'other' },
  ],
  mainIngredient: [
    { label: 'בקר' },
    { label: 'עוף והודו' },
    { label: 'טלה' },
    { label: 'דגים' },
    { label: 'ירקות' },
    { label: 'קטניות' },
    { label: 'אורז ודגנים' },
    { label: 'פסטה ואטריות' },
    { label: 'ביצים' },
    { label: 'גבינות ומוצרי חלב' },
    { label: 'אחר', systemKey: 'other' },
  ],
  cuisine: [
    { label: 'ישראלי' },
    { label: 'מרוקאי' },
    { label: 'עיראקי' },
    { label: 'תימני' },
    { label: 'פרסי' },
    { label: 'כורדי' },
    { label: 'טורקי ובלקני' },
    { label: 'אשכנזי' },
    { label: 'ים-תיכוני' },
    { label: 'איטלקי' },
    { label: 'צרפתי' },
    { label: 'אסיאתי' },
    { label: 'מקסיקני' },
    { label: 'אמריקאי' },
    { label: 'אחר', systemKey: 'other' },
  ],
  diet: [
    { label: 'טבעוני', systemKey: 'vegan' },
    { label: 'צמחוני', systemKey: 'vegetarian' },
    { label: 'ללא גלוטן', systemKey: 'gluten-free' },
    { label: 'ללא לקטוז', systemKey: 'lactose-free' },
    { label: 'דל סוכר', systemKey: 'low-sugar' },
    { label: 'דל פחמימות', systemKey: 'low-carb' },
  ],
  occasion: [
    { label: 'ערב שבת', systemKey: 'shabbat-eve' },
    { label: 'צהרי שבת וחמין', systemKey: 'shabbat-lunch' },
    { label: 'סעודה שלישית', systemKey: 'shabbat-third-meal' },
    { label: 'ראש השנה', systemKey: 'rosh-hashana' },
    { label: 'סעודה מפסקת', systemKey: 'yom-kippur-pre' },
    { label: 'שבירת צום', systemKey: 'yom-kippur-break' },
    { label: 'סוכות', systemKey: 'sukkot' },
    { label: 'חנוכה', systemKey: 'hanukkah' },
    { label: 'ט״ו בשבט', systemKey: 'tu-bishvat' },
    { label: 'פורים', systemKey: 'purim' },
    { label: 'פסח', systemKey: 'passover' },
    { label: 'מימונה', systemKey: 'mimouna' },
    { label: 'שבועות', systemKey: 'shavuot' },
    { label: 'יום העצמאות', systemKey: 'independence-day' },
    { label: 'ברית ובר/בת מצווה', systemKey: 'celebration' },
  ],
  unit: [
    { label: 'כוס', systemKey: 'cup' },
    { label: 'כף', systemKey: 'tbsp' },
    { label: 'כפית', systemKey: 'tsp' },
    { label: 'גרם', systemKey: 'g' },
    { label: 'ק״ג', systemKey: 'kg' },
    { label: 'מ״ל', systemKey: 'ml' },
    { label: 'ליטר', systemKey: 'l' },
    { label: 'יחידה', systemKey: 'piece' },
    { label: 'קורט', systemKey: 'pinch' },
    { label: 'שן', systemKey: 'clove' },
    { label: 'צרור', systemKey: 'bunch' },
    { label: 'פרוסה', systemKey: 'slice' },
    { label: 'חבילה', systemKey: 'package' },
    { label: 'קופסה', systemKey: 'can' },
    { label: 'לפי הטעם', systemKey: 'to-taste' },
  ],
  // Phase 6: shopping-list departments, in a typical walk through an Israeli supermarket. The
  // shopping list sorts by the family's order and finds a default aisle by systemKey.
  aisle: [
    { label: 'ירקות ופירות', systemKey: 'produce' },
    { label: 'לחם ומאפים', systemKey: 'bakery' },
    { label: 'מוצרי חלב וביצים', systemKey: 'dairy' },
    { label: 'בשר ועוף', systemKey: 'meat' },
    { label: 'דגים', systemKey: 'fish' },
    { label: 'קטניות, אורז ופסטה', systemKey: 'dry' },
    { label: 'אפייה', systemKey: 'baking' },
    { label: 'תבלינים', systemKey: 'spices' },
    { label: 'שמנים ורטבים', systemKey: 'oils' },
    { label: 'שימורים וממרחים', systemKey: 'canned' },
    { label: 'קפואים', systemKey: 'frozen' },
    { label: 'חטיפים ומתוקים', systemKey: 'snacks' },
    { label: 'משקאות', systemKey: 'drinks' },
    { label: 'ניקיון ובית', systemKey: 'household' },
    { label: 'אחר', systemKey: 'other' },
  ],
  // 1113b: the weekly planner's meals, every day. Friday's dinner and Shabbat lunch get their Shabbat
  // names in the planner by systemKey. The family adds its own ("ארוחת עשר", "הפסקת ארבע").
  meal: [
    { label: 'ארוחת בוקר', systemKey: 'breakfast' },
    { label: 'ארוחת צהריים', systemKey: 'lunch' },
    { label: 'ארוחת ערב', systemKey: 'dinner' },
  ],
};

export const ORDER_STEP = 1000;

export interface SeedItem {
  label: string;
  normLabel: string;
  order: number;
  systemKey: string | null;
  archived: false;
  schemaVersion: number;
}

export function seedItems(listId: ListId): SeedItem[] {
  return SEED[listId].map((s, i) => ({
    label: s.label,
    normLabel: labelKey(s.label),
    order: (i + 1) * ORDER_STEP,
    systemKey: s.systemKey ?? null,
    archived: false,
    schemaVersion: OPTIONS_SCHEMA_VERSION,
  }));
}

export function sortItems<T extends Pick<OptionItem, 'order' | 'label'>>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, 'he'));
}

export function findBySystemKey(items: readonly OptionItem[], key: string): OptionItem | undefined {
  return items.find((i) => i.systemKey === key);
}

export type LabelProblem = 'empty' | 'too-long' | 'duplicate';

/** Validates a new or renamed label against the list (archived items count as duplicates too). */
export function checkLabel(items: readonly OptionItem[], label: string, exceptId?: string): { problem: LabelProblem; clash?: OptionItem } | null {
  const trimmed = label.trim();
  if (!trimmed || !labelKey(trimmed)) return { problem: 'empty' };
  if (trimmed.length > LABEL_MAX) return { problem: 'too-long' };
  const key = labelKey(trimmed);
  const clash = items.find((i) => i.id !== exceptId && i.normLabel === key);
  return clash ? { problem: 'duplicate', clash } : null;
}

export const LABEL_PROBLEM_TEXT: Record<LabelProblem, string> = {
  empty: 'צריך לכתוב שם.',
  'too-long': `עד ${LABEL_MAX} תווים.`,
  duplicate: 'כבר יש ברשימה ערך כזה',
};

/** Order value for moving an item to `index` among `sorted` (without it). Midpoint, or renumber. */
export function orderAt(sorted: readonly Pick<OptionItem, 'order'>[], index: number): number | null {
  const before = sorted[index - 1]?.order;
  const after = sorted[index]?.order;
  if (before === undefined && after === undefined) return ORDER_STEP;
  if (before === undefined) return (after as number) - ORDER_STEP;
  if (after === undefined) return before + ORDER_STEP;
  const mid = (before + after) / 2;
  return mid > before && mid < after && Number.isFinite(mid) && Math.abs(after - before) > 1e-6 ? mid : null;
}
