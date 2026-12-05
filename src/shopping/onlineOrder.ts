import { niceQty } from '../calc/fractions';
import { isCountUnitKey } from '../calc/units';
import type { OptionItem } from '../model/options';
import type { ShoppingItem } from './merge';
import { formatPackages, toPackages, type AmountsMode } from './packages';

// "הזמנה אונליין" (FEATURE_PLAN_RECIME.md, row 6א). No Israeli chain offers a public API, a partner
// program or an add-to-cart link (research of 21.11.2026), so the app only opens the chain's own
// search for each item and lets the list be copied. The person signs in, fills the cart and pays on
// the chain's site; the app never touches their account. Only addresses checked in a browser are
// listed here (22.11.2026): Shufersal has a sign-in page of its own; the others sign in from a button
// on the home page. Victory, Carrefour and Tiv Taam search without changing the address, so they get
// no per-item link, only "open the site and copy the list". Osher Ad has no online shop.

export type OrderChainId = 'shufersal' | 'rami-levy' | 'victory' | 'carrefour' | 'tiv-taam';

interface OrderChain {
  id: OrderChainId;
  name: string;
  /** Where "כניסה" goes: the sign-in page when the chain has one, otherwise the home page. */
  site: string;
  search: ((term: string) => string) | null;
  /** What to do on the chain's site after the list was copied. */
  steps: string;
}

const PER_ITEM = 'ואז חזרו לכאן ולחצו על "חיפוש" ליד כל פריט: הוא ייפתח באתר כשאתם כבר מחוברים. את הרשימה שהעתקתם אפשר גם להדביק בתיבת החיפוש של האתר, שורה אחרי שורה.';

export const ORDER_CHAINS: readonly OrderChain[] = [
  {
    id: 'shufersal',
    name: 'שופרסל',
    site: 'https://www.shufersal.co.il/online/he/login',
    search: (t) => `https://www.shufersal.co.il/online/he/search?text=${encodeURIComponent(t)}`,
    steps: `התחברו בדף שנפתח, ${PER_ITEM}`,
  },
  {
    id: 'rami-levy',
    name: 'רמי לוי',
    site: 'https://www.rami-levy.co.il/he',
    search: (t) => `https://www.rami-levy.co.il/he/online/search?q=${encodeURIComponent(t)}`,
    steps: `לחצו "התחברות" בראש האתר, ${PER_ITEM}`,
  },
  {
    id: 'victory',
    name: 'ויקטורי',
    site: 'https://www.victoryonline.co.il/',
    search: null,
    steps: 'לחצו "להתחברות" בראש האתר. באתר ויקטורי אין קישור חיפוש ישיר, אז הדביקו כל שורה מהרשימה בתיבת "חיפוש מוצר".',
  },
  {
    id: 'carrefour',
    name: 'קרפור',
    site: 'https://www.carrefour.co.il/',
    search: null,
    steps: 'לחצו "כניסה" בראש האתר. אחרי ההתחברות נסו להדביק את הרשימה ב"הוספת מוצרים מהרשימה"; אפשר גם להדביק כל שורה בתיבת החיפוש.',
  },
  {
    id: 'tiv-taam',
    name: 'טיב טעם',
    site: 'https://www.tivtaam.co.il/',
    search: null,
    steps: 'לחצו "כניסה" בראש האתר. אחרי ההתחברות נסו להדביק את הרשימה ב"הוספת מוצרים מהרשימה"; אפשר גם להדביק כל שורה בתיבת החיפוש.',
  },
];

function chainOf(id: OrderChainId): OrderChain {
  return ORDER_CHAINS.find((x) => x.id === id) ?? (ORDER_CHAINS[0] as OrderChain);
}

export function chainSite(id: OrderChainId): string {
  return chainOf(id).site;
}

export function hasSearch(id: OrderChainId): boolean {
  return chainOf(id).search !== null;
}

/** Shown after "כניסה והעתקה": the list is on the clipboard, and this is where it goes. */
export function orderInstructions(id: OrderChainId): string {
  const c = chainOf(id);
  return `הרשימה הועתקה. באתר ${c.name}: ${c.steps}`;
}

export const ORDER_CHAIN_KEY = 'cookbook.orderChain';
const MAX_TERM = 60;

/** What to search for: the item's name, letters and digits only, one space between words. */
export function searchTerm(name: string): string {
  return name
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_TERM)
    .trim();
}

/** The chain's search for one item, or null when the chain has no search address. */
export function chainSearchUrl(chain: OrderChainId, name: string): string | null {
  const search = chainOf(chain).search;
  return search ? search(searchTerm(name)) : null;
}

/**
 * The open items as plain text, one per line, to paste into a chain's "list" search or a message.
 * In 'packages' mode an item with a known package size is written as packages ("סוכר חום – 1 שקית
 * 1 ק״ג"); everything else keeps its exact amount.
 */
export function orderListText(items: readonly Pick<ShoppingItem, 'name' | 'qty' | 'unitId'>[], units: readonly OptionItem[], mode: AmountsMode = 'exact'): string {
  return items
    .map((it) => {
      const packed = mode === 'packages' ? toPackages(it, units) : null;
      if (packed) return `${it.name} – ${formatPackages(packed)}`;
      const unit = units.find((u) => u.id === it.unitId);
      const unitText = unit && !isCountUnitKey(unit.systemKey) ? ` ${unit.label}` : '';
      return it.qty !== null ? `${it.name} – ${niceQty(it.qty)}${unitText}` : it.name;
    })
    .join('\n');
}

export function readOrderChain(): OrderChainId {
  try {
    const v = window.localStorage.getItem(ORDER_CHAIN_KEY);
    return ORDER_CHAINS.some((c) => c.id === v) ? (v as OrderChainId) : 'shufersal';
  } catch {
    return 'shufersal';
  }
}

export function writeOrderChain(chain: OrderChainId): void {
  try {
    window.localStorage.setItem(ORDER_CHAIN_KEY, chain);
  } catch {
    // Blocked storage: the choice just isn't remembered.
  }
}
