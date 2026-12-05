import { isCountUnitKey, niceQty } from '../calc';
import type { Recipe } from '../model/recipe';
import { labelOf, type OptionLists } from '../options/hooks';
import { shareText } from '../share/shareText';
import { capShareText, plainForWhatsApp } from '../share/whatsappText';

/**
 * Formats a single recipe into a warm, readable Hebrew WhatsApp message, scaling ingredient
 * quantities when `servings` differs from `recipe.servings`.
 */
export function formatRecipeForWhatsApp(
  recipe: Recipe,
  options: OptionLists,
  servings: number | null,
  url: string,
): string {
  // `*...*` and `_..._` below are this message's own bold/italic; whatever a person wrote goes
  // through `p` so it can't add or break any.
  const p = (s: string) => plainForWhatsApp(s.trim());
  const title = p(recipe.title) || 'ללא שם';
  const lines: string[] = [`🍲 *${title}*`];

  if (recipe.fromPerson.trim()) {
    lines.push(`מאת: ${p(recipe.fromPerson)}`);
  }

  const effectiveServings = servings ?? recipe.servings;
  const meta: string[] = [];
  if (effectiveServings !== null && effectiveServings > 0) {
    meta.push(`מנות: ${effectiveServings}`);
  }
  if (recipe.prepMin !== null && recipe.prepMin > 0) {
    meta.push(`הכנה: ${recipe.prepMin} דק׳`);
  }
  if (recipe.cookMin !== null && recipe.cookMin > 0) {
    meta.push(`בישול: ${recipe.cookMin} דק׳`);
  }
  if (meta.length > 0) {
    lines.push(meta.join(' | '));
  }

  const factor = servings && recipe.servings ? servings / recipe.servings : 1;
  const nonEmptyGroups = recipe.ingredientGroups.filter((g) => g.items.length > 0);
  if (nonEmptyGroups.length > 0) {
    lines.push('', '*מצרכים:*');
    for (const group of nonEmptyGroups) {
      if (group.title.trim()) {
        lines.push(`_${p(group.title)}_`);
      }
      for (const item of group.items) {
        const unitKey = options.unit.find((u) => u.id === item.unitId)?.systemKey ?? '';
        const unitLabel = isCountUnitKey(unitKey) ? null : labelOf(options.unit, item.unitId);
        const unit = unitLabel === null ? null : plainForWhatsApp(unitLabel);
        const scaled = item.qty === null ? null : item.qty * factor;
        const qty = niceQty(scaled);
        const main = [qty, unit, p(item.name)].filter(Boolean).join(' ');
        const note = item.note.trim() ? ` (${p(item.note)})` : '';
        const optional = item.optional ? ' (אופציונלי)' : '';
        lines.push(`• ${main}${note}${optional}`);
      }
    }
  }

  const steps = recipe.steps.map((s) => p(s.text)).filter(Boolean);
  if (steps.length > 0) {
    lines.push('', '*אופן ההכנה:*');
    steps.forEach((text, i) => {
      lines.push(`${i + 1}. ${text}`);
    });
  }

  lines.push('', `למתכון המלא בספר המשפחתי:\n${url}`);
  // Too long for one message: the cut text ends with "…ההמשך באתר:" and the same link.
  return capShareText(lines.join('\n'), { url });
}

/** Shares the recipe message: the native share sheet when there is one, else WhatsApp with the text filled in. */
export function openRecipeWhatsAppShare(text: string): void {
  void shareText(text);
}
