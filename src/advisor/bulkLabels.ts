import { BULK_TAG_LIST, type BulkField, type BulkValues } from '../model/bulkSchema';
import { LIST_LABELS, type OptionItem } from '../model/options';
import { ALLERGEN_LABELS, DIFFICULTY_LABELS, EQUIPMENT_LABELS, PROFILE_FIELD_LABELS, SPICE_LABELS, type Allergen, type Difficulty, type Equipment, type Spice } from '../model/profile';
import { KASHRUT_LABELS, PASSOVER_LABELS, type Kashrut, type Passover } from '../model/recipe';

// "עדכון כל המתכונים": the review screen's Hebrew words for each field and value ("כשרות: לא צוין ← בשרי").
// Tag ids are shown by their label in the family's lists (never compared by label); an id the lists no longer
// have shows as "קטגוריה שנמחקה". Pure.

export const BULK_FIELD_LABELS: Record<BulkField, string> = {
  kashrut: 'כשרות',
  courseIds: LIST_LABELS.course,
  mainIngredientIds: LIST_LABELS.mainIngredient,
  cuisineIds: LIST_LABELS.cuisine,
  dietIds: LIST_LABELS.diet,
  occasionIds: LIST_LABELS.occasion,
  shabbatKeepWarm: 'מתאים לפלטה',
  makeAhead: 'אפשר להכין מראש',
  servedCold: 'מוגש קר',
  passover: 'פסח',
  servings: 'מנות',
  prepMin: 'זמן הכנה',
  cookMin: 'זמן בישול',
  difficulty: PROFILE_FIELD_LABELS.difficulty,
  kidsCanHelp: PROFILE_FIELD_LABELS.kidsCanHelp,
  waitMin: PROFILE_FIELD_LABELS.waitMin,
  spice: PROFILE_FIELD_LABELS.spice,
  freezable: PROFILE_FIELD_LABELS.freezable,
  allergens: PROFILE_FIELD_LABELS.allergens,
  equipment: PROFILE_FIELD_LABELS.equipment,
};

export const NOT_SET = 'לא צוין';
export const NONE = 'אין';
export const GONE_OPTION = 'קטגוריה שנמחקה';

type Lists = Partial<Record<'course' | 'mainIngredient' | 'cuisine' | 'diet' | 'occasion', readonly OptionItem[]>>;

const minutes = (n: number) => (n === 1 ? 'דקה אחת' : `${n} דקות`);
const yesNo = (b: boolean) => (b ? 'כן' : 'לא');

/** One value in Hebrew, as the review shows it. */
export function formatBulkValue<K extends BulkField>(field: K, value: BulkValues[K] | undefined, lists: Lists): string {
  if (value === null || value === undefined) return NOT_SET;
  switch (field) {
    case 'kashrut':
      return KASHRUT_LABELS[value as Kashrut];
    case 'passover':
      return PASSOVER_LABELS[value as Passover];
    case 'courseIds':
    case 'mainIngredientIds':
    case 'cuisineIds':
    case 'dietIds':
    case 'occasionIds': {
      const ids = value as string[];
      if (!ids.length) return NONE;
      const items = lists[BULK_TAG_LIST[field as keyof typeof BULK_TAG_LIST]] ?? [];
      return ids.map((id) => items.find((i) => i.id === id)?.label ?? GONE_OPTION).join(', ');
    }
    case 'shabbatKeepWarm':
    case 'makeAhead':
    case 'servedCold':
    case 'kidsCanHelp':
    case 'freezable':
      return yesNo(value as boolean);
    case 'servings':
      return String(value);
    case 'prepMin':
    case 'cookMin':
    case 'waitMin':
      return minutes(value as number);
    case 'difficulty':
      return DIFFICULTY_LABELS[value as Difficulty].label;
    case 'spice':
      return SPICE_LABELS[value as Spice];
    case 'allergens': {
      const list = value as Allergen[];
      return list.length ? list.map((a) => ALLERGEN_LABELS[a]).join(', ') : NONE;
    }
    case 'equipment': {
      const list = value as Equipment[];
      return list.length ? list.map((e) => EQUIPMENT_LABELS[e]).join(', ') : NONE;
    }
    default:
      return String(value);
  }
}
