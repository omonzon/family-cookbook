import { isCountUnitKey, niceQty } from '../calc';
import { normalizeText } from '../model/normalize';
import type { OptionItem } from '../model/options';
import type { IngredientGroup } from '../model/recipe';

export interface StepIngredientBadge {
  id: string;
  name: string;
  formattedQty: string;
}

const MAX_STEP_INGREDIENTS = 8;
const HEBREW_PREFIXES = new Set(['ה', 'ב', 'ל', 'מ', 'ו', 'כ']);
const STOP_WORDS = new Set(['לפי', 'ללא', 'כמו']);

function matchesWordWithPrefix(stepToken: string, word: string): boolean {
  if (stepToken === word) return true;
  if (word.length < 3) return false;
  if (stepToken.length === word.length + 1) {
    const prefix = stepToken[0];
    return prefix !== undefined && HEBREW_PREFIXES.has(prefix) && stepToken.slice(1) === word;
  }
  if (stepToken.length === word.length + 2 && stepToken[0] === 'ו') {
    const prefix = stepToken[1];
    return prefix !== undefined && HEBREW_PREFIXES.has(prefix) && stepToken.slice(2) === word;
  }
  return false;
}

function matchesPhrase(stepTokens: readonly string[], nameTokens: readonly string[]): boolean {
  if (nameTokens.length === 0 || stepTokens.length < nameTokens.length) return false;
  for (let i = 0; i <= stepTokens.length - nameTokens.length; i += 1) {
    let allMatch = true;
    for (let j = 0; j < nameTokens.length; j += 1) {
      const stepTok = stepTokens[i + j];
      const nameTok = nameTokens[j];
      if (!stepTok || !nameTok) {
        allMatch = false;
        break;
      }
      const matched = j === 0 ? matchesWordWithPrefix(stepTok, nameTok) : stepTok === nameTok;
      if (!matched) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) return true;
  }
  return false;
}

function stepMentionsIngredient(stepTokens: readonly string[], normName: string): boolean {
  if (!normName) return false;
  const nameTokens = normName.split(' ').filter(Boolean);
  if (nameTokens.length === 0) return false;

  if (matchesPhrase(stepTokens, nameTokens)) return true;

  for (const word of nameTokens) {
    if (word.length < 3 || STOP_WORDS.has(word)) continue;
    if (stepTokens.some((tok) => matchesWordWithPrefix(tok, word))) return true;
  }
  return false;
}

function formatIngredientQty(qty: number | null, unitId: string | null, factor: number, units: readonly OptionItem[]): string {
  const scaled = qty === null ? null : qty * factor;
  const qtyText = niceQty(scaled);
  const unitItem = unitId ? units.find((u) => u.id === unitId) : undefined;
  const unitLabel = unitItem && !isCountUnitKey(unitItem.systemKey) ? unitItem.label : null;
  return [qtyText, unitLabel].filter(Boolean).join(' ');
}

/**
 * Matches ingredients from `groups` mentioned in `stepText` (including common Hebrew prefixes)
 * and returns up to 8 deduplicated badges with quantities scaled by `factor`.
 */
export function matchStepIngredients(
  stepText: string,
  groups: readonly IngredientGroup[],
  factor: number,
  units: readonly OptionItem[],
): StepIngredientBadge[] {
  const normStep = normalizeText(stepText);
  if (!normStep) return [];
  const stepTokens = normStep.split(' ').filter(Boolean);
  if (stepTokens.length === 0) return [];

  const out: StepIngredientBadge[] = [];
  const seenIds = new Set<string>();
  const seenKeys = new Set<string>();

  for (const group of groups) {
    for (const item of group.items) {
      if (out.length >= MAX_STEP_INGREDIENTS) return out;
      const trimmedName = item.name.trim();
      if (trimmedName.length < 2) continue;
      if (seenIds.has(item.id)) continue;

      const normName = normalizeText(trimmedName);
      if (!stepMentionsIngredient(stepTokens, normName)) continue;

      const formattedQty = formatIngredientQty(item.qty, item.unitId, factor, units);
      const dedupeKey = `${normName}\0${formattedQty}`;
      if (seenKeys.has(dedupeKey)) continue;

      seenIds.add(item.id);
      seenKeys.add(dedupeKey);
      out.push({ id: item.id, name: trimmedName, formattedQty });
    }
  }

  return out;
}
