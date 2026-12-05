import {
  classifyIngredientChange,
  estimateLocalNutrition,
  estimateLocalNutritionWithCoverage,
  updateNutritionLinearly,
} from '../calc/nutrition';
import { findMeatItems, kashrutAfterMeat } from '../model/kashrutDetect';
import type { OptionItem } from '../model/options';
import { parseQty, qtyToText } from '../model/qty';
import { LIMITS, newId, type Kashrut, type RecipeContent, type RecipeNutrition } from '../model/recipe';
import type { ParsedGroup } from './parseIngredientLines';

// Form state for the recipe editor: numbers stay as typed text until save.

export interface FormItem {
  id: string;
  qtyText: string;
  unitId: string | null;
  name: string;
  note: string;
  optional?: boolean;
}
export interface FormGroup {
  id: string;
  title: string;
  items: FormItem[];
}
export interface FormStep {
  id: string;
  text: string;
  timerMin: string;
  imageId: string | null;
}
export type RecipeForm = Omit<RecipeContent, 'ingredientGroups' | 'steps' | 'servings' | 'prepMin' | 'cookMin'> & {
  groups: FormGroup[];
  steps: FormStep[];
  servings: string;
  prepMin: string;
  cookMin: string;
};

export const newItem = (): FormItem => ({ id: newId(), qtyText: '', unitId: null, name: '', note: '' });
export const newGroup = (title = ''): FormGroup => ({ id: newId(), title, items: [newItem()] });
export const newStep = (): FormStep => ({ id: newId(), text: '', timerMin: '', imageId: null });

const numText = (n: number | null) => (n === null ? '' : String(n));

export function toForm(c: RecipeContent): RecipeForm {
  const { ingredientGroups, steps, servings, prepMin, cookMin, ...rest } = c;
  return {
    ...rest,
    groups: ingredientGroups.length
      ? ingredientGroups.map((g) => ({
          id: g.id,
          title: g.title,
          items: g.items.map((i) => ({
            id: i.id,
            qtyText: qtyToText(i.qty),
            unitId: i.unitId,
            name: i.name,
            note: i.note,
            ...(i.optional ? { optional: true } : {}),
          })),
        }))
      : [newGroup()],
    steps: steps.length ? steps.map((s) => ({ id: s.id, text: s.text, timerMin: s.timerSec ? String(Math.round(s.timerSec / 60)) : '', imageId: s.imageId })) : [newStep()],
    servings: numText(servings),
    prepMin: numText(prepMin),
    cookMin: numText(cookMin),
  };
}

export interface FieldError {
  /** DOM id of the field to focus. */
  fieldId: string;
  message: string;
}

function intField(text: string, min: number, max: number): number | null | undefined {
  const t = text.trim();
  if (!t) return null;
  if (!/^\d+$/.test(t)) return undefined;
  const n = Number(t);
  return n >= min && n <= max ? n : undefined;
}

/** Converts the form back to content; collects field errors (Hebrew) instead of throwing. */
export function fromForm(f: RecipeForm): { content: RecipeContent; errors: FieldError[] } {
  const errors: FieldError[] = [];
  if (!f.title.trim()) errors.push({ fieldId: 'f-title', message: 'צריך לתת למתכון שם.' });
  if (f.title.trim().length > LIMITS.title) errors.push({ fieldId: 'f-title', message: `השם ארוך מדי (עד ${LIMITS.title} תווים).` });
  const servings = intField(f.servings, 1, LIMITS.servings);
  if (servings === undefined) errors.push({ fieldId: 'f-servings', message: `מספר מנות: מספר שלם בין 1 ל-${LIMITS.servings}.` });
  const prepMin = intField(f.prepMin, 0, LIMITS.minutes);
  if (prepMin === undefined) errors.push({ fieldId: 'f-prep', message: 'זמן הכנה: מספר דקות שלם.' });
  const cookMin = intField(f.cookMin, 0, LIMITS.minutes);
  if (cookMin === undefined) errors.push({ fieldId: 'f-cook', message: 'זמן בישול: מספר דקות שלם.' });

  let count = 0;
  const ingredientGroups = f.groups.map((g) => ({
    id: g.id,
    title: g.title,
    items: g.items
      .filter((i) => i.name.trim() || i.qtyText.trim() || i.note.trim())
      .map((i) => {
        count += 1;
        const qty = parseQty(i.qtyText);
        if (qty === undefined) errors.push({ fieldId: `qty-${i.id}`, message: `כמות לא מובנת: "${i.qtyText.trim()}". אפשר לכתוב 2, 1.5, ½ או 1 1/2.` });
        if (!i.name.trim()) errors.push({ fieldId: `name-${i.id}`, message: 'חסר שם לרכיב.' });
        return {
          id: i.id,
          qty: qty ?? null,
          unitId: i.unitId,
          name: i.name.trim(),
          note: i.note.trim(),
          ...(i.optional ? { optional: true } : {}),
        };
      }),
  }));
  if (count > LIMITS.ingredients) errors.push({ fieldId: 'add-group', message: `עד ${LIMITS.ingredients} רכיבים במתכון (יש ${count}).` });

  const steps = f.steps
    .filter((s) => s.text.trim())
    .map((s) => {
      const timer = intField(s.timerMin, 1, LIMITS.timerSec / 60);
      if (timer === undefined) errors.push({ fieldId: `timer-${s.id}`, message: 'טיימר: מספר דקות שלם (עד 24 שעות).' });
      return { id: s.id, text: s.text.trim(), timerSec: timer ? timer * 60 : null, imageId: s.imageId };
    });
  if (steps.length > LIMITS.steps) errors.push({ fieldId: 'add-step', message: `עד ${LIMITS.steps} שלבים במתכון.` });

  const content: RecipeContent = {
    title: f.title,
    story: f.story,
    fromPerson: f.fromPerson,
    servings: servings ?? null,
    prepMin: prepMin ?? null,
    cookMin: cookMin ?? null,
    kashrut: f.kashrut,
    ingredientGroups,
    steps,
    dietIds: f.dietIds,
    occasionIds: f.occasionIds,
    courseIds: f.courseIds,
    mainIngredientIds: f.mainIngredientIds,
    cuisineIds: f.cuisineIds,
    shabbatKeepWarm: f.shabbatKeepWarm,
    makeAhead: f.makeAhead,
    servedCold: f.servedCold,
    passover: f.passover,
    coverImageId: f.coverImageId,
    originalScanIds: f.originalScanIds,
    ...(f.nutrition ? { nutrition: f.nutrition } : {}),
    // Ratings (src/model/profile.ts) travel through the form untouched; a changed ingredient list or
    // step makes them stale (isProfileStale), it never deletes them or the values a person set by hand.
    ...(f.profile ? { profile: f.profile } : {}),
  };
  return { content, errors };
}

/**
 * Reconciles `content.nutrition` before saving based on how ingredients changed compared to `prevContent`:
 * - `'none'`: keeps `prevContent.nutrition` (and its stale flag, if any).
 * - `manual` values are never recomputed: on any ingredient change they are kept and marked stale.
 * - `'linear'`: scales/adjusts linearly via `updateNutritionLinearly`.
 * - otherwise a local estimate may replace the old values only if it is at least as trustworthy: the old values were
 *   local too, or the local table recognised every ingredient. If not (a typo fix, an unknown ingredient, nothing
 *   recognised) the old values are kept and marked stale (`stale: true`, shown as "דורש חישוב מחדש"), never deleted.
 * - no prior nutrition: keeps `content.nutrition` or estimates locally.
 */
export function reconcileContentNutrition(
  content: RecipeContent,
  prevContent: RecipeContent | null,
  units: readonly OptionItem[],
): RecipeContent {
  let nextNutrition: RecipeNutrition | null;
  const prev = prevContent?.nutrition ?? null;
  if (prevContent && prev) {
    const change = classifyIngredientChange(prevContent.ingredientGroups, content.ingredientGroups);
    if (change === 'none') {
      nextNutrition = prev;
    } else if (prev.source === 'manual') {
      nextNutrition = { ...prev, stale: true };
    } else {
      const scaled =
        change === 'linear' ? updateNutritionLinearly(prevContent.ingredientGroups, content.ingredientGroups, prev, units) : null;
      if (scaled) {
        nextNutrition = scaled;
      } else {
        const local = estimateLocalNutritionWithCoverage(content.ingredientGroups, units);
        nextNutrition =
          local && (prev.source === 'local' || local.matched === local.total) ? local.nutrition : { ...prev, stale: true };
      }
    }
  } else {
    nextNutrition = content.nutrition ?? estimateLocalNutrition(content.ingredientGroups, units);
  }
  if (nextNutrition) return { ...content, nutrition: nextNutrition };
  if ('nutrition' in content) {
    const rest = { ...content };
    delete rest.nutrition;
    return rest;
  }
  return content;
}

export function move<T>(list: readonly T[], index: number, delta: -1 | 1): T[] {
  const to = index + delta;
  if (to < 0 || to >= list.length) return [...list];
  const out = [...list];
  const [x] = out.splice(index, 1);
  if (x !== undefined) out.splice(to, 0, x);
  return out;
}

/** Moves an ingredient item from one group to another (or reorders within the same group). */
export function moveItemToGroup(
  groups: readonly FormGroup[],
  fromGroupIdx: number,
  itemIdx: number,
  toGroupIdx: number,
  toItemIdx?: number,
): FormGroup[] {
  if (fromGroupIdx < 0 || fromGroupIdx >= groups.length || toGroupIdx < 0 || toGroupIdx >= groups.length) {
    return [...groups];
  }
  const sourceGroup = groups[fromGroupIdx];
  if (!sourceGroup || itemIdx < 0 || itemIdx >= sourceGroup.items.length) return [...groups];
  const item = sourceGroup.items[itemIdx];
  if (!item) return [...groups];

  if (fromGroupIdx === toGroupIdx) {
    const destIdx = toItemIdx ?? sourceGroup.items.length - 1;
    if (destIdx === itemIdx) return [...groups];
    const items = [...sourceGroup.items];
    items.splice(itemIdx, 1);
    items.splice(Math.max(0, Math.min(items.length, destIdx)), 0, item);
    return groups.map((g, gi) => (gi === fromGroupIdx ? { ...g, items } : g));
  }

  return groups.map((g, gi) => {
    if (gi === fromGroupIdx) {
      return { ...g, items: g.items.filter((_, idx) => idx !== itemIdx) };
    }
    if (gi === toGroupIdx) {
      const items = [...g.items];
      const insertAt = toItemIdx !== undefined ? Math.max(0, Math.min(items.length, toItemIdx)) : items.length;
      items.splice(insertAt, 0, item);
      return { ...g, items };
    }
    return g;
  });
}

/** Diet ticks: vegan implies vegetarian, and dropping vegetarian drops vegan. */
export function toggleDiet(ids: readonly string[], id: string, keys: { vegan?: string; vegetarian?: string }): string[] {
  const on = !ids.includes(id);
  let next = on ? [...ids, id] : ids.filter((x) => x !== id);
  if (on && id === keys.vegan && keys.vegetarian && !next.includes(keys.vegetarian)) next = [...next, keys.vegetarian];
  if (!on && id === keys.vegetarian && keys.vegan) next = next.filter((x) => x !== keys.vegan);
  return next;
}

export function ingredientNames(f: RecipeForm): string[] {
  return f.groups.flatMap((g) => g.items.map((i) => i.name)).filter((n) => n.trim());
}

/** The rows of the form whose name holds meat or poultry (see model/kashrutDetect.ts). */
export function meatItemsOf(groups: readonly FormGroup[]): FormItem[] {
  return findMeatItems(groups);
}

export interface AutoKashrut {
  /** The kashrut after the rule: 'meat' when it was parve or empty and a new meat row appeared. */
  kashrut: Kashrut | null;
  /** True when `kashrut` is not the one given (the person's field was switched for them). */
  changed: boolean;
  /** Every meat row seen so far, including the ones just found. */
  seen: ReadonlySet<string>;
  /** The new meat rows that made the switch (empty when nothing was switched): the note names them. */
  markedIds: string[];
}

/**
 * The editor's kashrut rule. `seen` holds the ids of the meat rows already accounted for (those the recipe opened with,
 * and those handled earlier). A meat row NOT in `seen` is new: on a parve or empty recipe it switches kashrut to 'meat'.
 * Rows are tracked by id, never by text, so renaming "פרגיות" to "פרגיות מתובלות" is not a new ingredient, and a person
 * who then chose parve on purpose is not overruled until a genuinely new meat row appears. 'dairy' is never changed (the
 * editor warns), but the row is remembered. Null when there is nothing new.
 */
export function autoKashrut(kashrut: Kashrut | null, groups: readonly FormGroup[], seen: ReadonlySet<string>): AutoKashrut | null {
  const fresh = meatItemsOf(groups).filter((i) => !seen.has(i.id));
  if (fresh.length === 0) return null;
  const nextSeen = new Set([...seen, ...fresh.map((i) => i.id)]);
  const next = kashrutAfterMeat(kashrut, fresh.map((i) => i.name));
  const changed = next !== kashrut;
  return { kashrut: next, changed, seen: nextSeen, markedIds: changed ? fresh.map((i) => i.id) : [] };
}

const isBlankItem =(i: FormItem) => !i.name.trim() && !i.qtyText.trim() && !i.note.trim() && !i.unitId && !i.optional;

/** Rows that count toward the recipe's ingredient limit (the same ones `fromForm` keeps). */
export function ingredientCount(groups: readonly FormGroup[]): number {
  return groups.reduce((n, g) => n + g.items.filter((i) => i.name.trim() || i.qtyText.trim() || i.note.trim()).length, 0);
}

/**
 * UX C1: puts pasted rows into a form. The lines before any heading go into the group `groupId`
 * (replacing its single blank starter row, or the blank row `replaceItemId` they were pasted
 * into); each heading starts a new group right after it. The form keeps to its limits (ten
 * groups, a hundred ingredients): what doesn't fit is left out, extra groups' rows join the last one.
 */
export function appendParsedItems(
  groups: readonly FormGroup[],
  groupId: string,
  parsed: readonly ParsedGroup[],
  replaceItemId?: string,
): { groups: FormGroup[]; added: number; firstItemId: string | null } {
  const gi = groups.findIndex((g) => g.id === groupId);
  const target = groups[gi];
  if (!target) return { groups: [...groups], added: 0, firstItemId: null };
  let room = Math.max(0, LIMITS.ingredients - ingredientCount(groups));
  const take = (items: readonly FormItem[]) => {
    const kept = items.slice(0, room);
    room -= kept.length;
    return kept;
  };
  let untitled = take(parsed.filter((p) => p.title === null).flatMap((p) => p.items));
  let created: FormGroup[] = [];
  let slots = LIMITS.groups - groups.length;
  for (const p of parsed) {
    if (p.title === null) continue;
    const items = take(p.items);
    if (items.length === 0) continue;
    if (slots > 0) {
      created = [...created, { id: newId(), title: p.title, items }];
      slots -= 1;
    } else if (created.length > 0) {
      created = created.map((g, i) => (i === created.length - 1 ? { ...g, items: [...g.items, ...items] } : g));
    } else {
      untitled = [...untitled, ...items];
    }
  }
  const added = untitled.length + created.reduce((n, g) => n + g.items.length, 0);
  if (added === 0) return { groups: [...groups], added: 0, firstItemId: null };
  const firstItemId = untitled[0]?.id ?? created[0]?.items[0]?.id ?? null;

  let next: FormGroup = target;
  const onlyBlank = target.items.length === 1 && target.items[0] !== undefined && isBlankItem(target.items[0]);
  if (untitled.length > 0) {
    const at = replaceItemId ? target.items.findIndex((i) => i.id === replaceItemId && isBlankItem(i)) : -1;
    if (at >= 0) next = { ...target, items: [...target.items.slice(0, at), ...untitled, ...target.items.slice(at + 1)] };
    else if (onlyBlank) next = { ...target, items: untitled };
    else next = { ...target, items: [...target.items, ...untitled] };
  } else if (onlyBlank && !target.title.trim() && created[0]) {
    // The text starts with a heading and the group is still untouched: the heading names this group.
    const [first, ...others] = created;
    next = { ...target, title: first?.title ?? '', items: first?.items ?? target.items };
    created = others;
  }
  return { groups: [...groups.slice(0, gi), next, ...created, ...groups.slice(gi + 1)], added, firstItemId };
}
