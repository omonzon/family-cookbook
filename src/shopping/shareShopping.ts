import { niceQty } from '../calc/fractions';
import { isCountUnitKey } from '../calc/units';
import { labelOf, type OptionLists } from '../options/hooks';
import { shareText } from '../share/shareText';
import { capShareText, plainForWhatsApp } from '../share/whatsappText';
import { groupByAisle, type ShoppingItem } from './merge';

/**
 * Formats unchecked shopping list items grouped by aisle into a readable Hebrew WhatsApp message.
 * `url` (the list's page) is where a message that had to be cut tells the reader to find the rest.
 */
export function formatShoppingListForWhatsApp(
  listName: string,
  openItems: readonly ShoppingItem[],
  options: OptionLists,
  url?: string,
): string {
  const title = plainForWhatsApp(listName.trim()) || 'רשימת קניות';
  const unchecked = openItems.filter((i) => !i.checked);
  if (unchecked.length === 0) {
    return `🛒 *${title}*\n\nהרשימה ריקה — הכל כבר נקנה!`;
  }

  const lines: string[] = [`🛒 *${title}*`];
  for (const g of groupByAisle(unchecked, options.aisle)) {
    const aisleLabel = plainForWhatsApp((g.aisleId && labelOf(options.aisle, g.aisleId)) || 'בלי מחלקה');
    lines.push('', `*${aisleLabel}:*`);
    for (const it of g.items) {
      const amount = it.qty !== null ? niceQty(it.qty) : '';
      const unitLabel = isCountUnitKey(options.unit.find((u) => u.id === it.unitId)?.systemKey)
        ? null
        : labelOf(options.unit, it.unitId);
      const unit = unitLabel === null ? null : plainForWhatsApp(unitLabel);
      const qtySummary = [amount, unit].filter(Boolean).join(' ');
      const qtyPart = qtySummary ? ` — ${qtySummary}` : '';
      lines.push(`• ${plainForWhatsApp(it.name)}${qtyPart}`);
    }
  }

  return capShareText(lines.join('\n'), { url });
}

/** Shares the shopping list message: the native share sheet when there is one, else WhatsApp with the text filled in. */
export function openShoppingWhatsAppShare(text: string): void {
  void shareText(text);
}
