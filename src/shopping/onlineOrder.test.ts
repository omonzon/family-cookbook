import { afterEach, describe, expect, it } from 'vitest';
import type { OptionItem } from '../model/options';
import type { ShoppingItem } from './merge';
import { ORDER_CHAINS, ORDER_CHAIN_KEY, chainSearchUrl, chainSite, hasSearch, orderInstructions, orderListText, readOrderChain, searchTerm, writeOrderChain } from './onlineOrder';

// "הזמנה אונליין" (FEATURE_PLAN_RECIME.md, row 6א): no chain offers an API or an add-to-cart link,
// so each item opens the chain's own search, and the list can be copied. Only the search URLs checked
// in a browser on 21.11.2026 are listed (Shufersal ?text=, Rami Levy ?q=).

const units: OptionItem[] = [
  { id: 'uK3gramZq81', label: 'גרם', normLabel: 'גרם', order: 100, systemKey: 'g', archived: false },
  { id: 'uP9pieceXw2', label: 'יחידה', normLabel: 'יחידה', order: 200, systemKey: 'piece', archived: false },
];
const item = (name: string, qty: number | null, unitId: string | null): ShoppingItem => ({
  id: `i${name.length}x`,
  name,
  qty,
  unitId,
  aisleId: null,
  checked: false,
  fromRecipeIds: [],
  addedBy: 'uDana60qJr8LsPz6',
});

describe('chains: where to sign in, and what to do there', () => {
  it('five chains; each opens its own site over https, Shufersal straight on its sign-in page', () => {
    expect(ORDER_CHAINS.map((c) => c.id)).toEqual(['shufersal', 'rami-levy', 'victory', 'carrefour', 'tiv-taam']);
    expect(chainSite('shufersal')).toBe('https://www.shufersal.co.il/online/he/login');
    expect(chainSite('rami-levy')).toBe('https://www.rami-levy.co.il/he');
    expect(chainSite('victory')).toBe('https://www.victoryonline.co.il/');
    expect(chainSite('carrefour')).toBe('https://www.carrefour.co.il/');
    expect(chainSite('tiv-taam')).toBe('https://www.tivtaam.co.il/');
    for (const c of ORDER_CHAINS) expect(new URL(chainSite(c.id)).protocol).toBe('https:');
  });
  it('only Shufersal and Rami Levy have a search address; the others have no per-item link', () => {
    expect(hasSearch('shufersal')).toBe(true);
    expect(hasSearch('rami-levy')).toBe(true);
    expect(hasSearch('victory')).toBe(false);
    expect(chainSearchUrl('victory', 'קמח')).toBeNull();
    expect(chainSearchUrl('carrefour', 'קמח')).toBeNull();
  });
  it('the instructions name where to sign in and where the copied list goes', () => {
    expect(orderInstructions('shufersal')).toContain('חיפוש');
    expect(orderInstructions('rami-levy')).toContain('התחברות');
    expect(orderInstructions('victory')).toContain('חיפוש מוצר');
    expect(orderInstructions('carrefour')).toContain('הוספת מוצרים מהרשימה');
    expect(orderInstructions('tiv-taam')).toContain('הוספת מוצרים מהרשימה');
  });
});

describe('chain search links', () => {
  it('Shufersal and Rami Levy, with the Hebrew name encoded', () => {
    expect(chainSearchUrl('shufersal', 'קמח לבן')).toBe('https://www.shufersal.co.il/online/he/search?text=%D7%A7%D7%9E%D7%97%20%D7%9C%D7%91%D7%9F');
    expect(chainSearchUrl('rami-levy', 'קמח')).toBe('https://www.rami-levy.co.il/he/online/search?q=%D7%A7%D7%9E%D7%97');
  });
  it('the search term is the name only: spaces collapsed, symbols that break a search dropped, at most 60 characters', () => {
    expect(searchTerm('  שמן   זית  ')).toBe('שמן זית');
    expect(searchTerm('ביצים (L) & חלב #3%')).toBe('ביצים L חלב 3');
    expect(searchTerm('א'.repeat(90))).toHaveLength(60);
    expect(chainSearchUrl('shufersal', 'a&b=c')).toBe('https://www.shufersal.co.il/online/he/search?text=a%20b%20c');
  });
});

describe('the list to copy', () => {
  it('one line per item, the amount after the name, a count unit not named', () => {
    const text = orderListText([item('קמח לבן', 1000, 'uK3gramZq81'), item('ביצים', 7, 'uP9pieceXw2'), item('נייר אפייה', null, null)], units);
    expect(text).toBe('קמח לבן – 1000 גרם\nביצים – 7\nנייר אפייה');
  });
  it('an empty list copies nothing', () => {
    expect(orderListText([], units)).toBe('');
    expect(orderListText([], units, 'packages')).toBe('');
  });
  it('in packages mode an ingredient with a package size is written as packages, the rest stays exact', () => {
    const more: OptionItem[] = [...units, { id: 'uC7cupMn04', label: 'כוס', normLabel: 'כוס', order: 300, systemKey: 'cup', archived: false }, { id: 'uT5tspRk19', label: 'כפית', normLabel: 'כפית', order: 400, systemKey: 'tsp', archived: false }];
    const items = [
      item('סוכר חום', 1.2, 'uC7cupMn04'),
      item('תמצית וניל', 1, 'uT5tspRk19'),
      item('קמח לבן', 1500, 'uK3gramZq81'),
      item('ביצים', 7, 'uP9pieceXw2'),
      item('תבלין סודי של דודה', 2, 'uK3gramZq81'),
      item('מלח', null, null),
    ];
    expect(orderListText(items, more, 'packages')).toBe(
      ['סוכר חום – 1 שקית 1 ק״ג', 'תמצית וניל – 1 בקבוק 50 מ״ל', 'קמח לבן – 2 שקיות 1 ק״ג', 'ביצים – 1 תבנית 12 יח׳', 'תבלין סודי של דודה – 2 גרם', 'מלח'].join('\n'),
    );
    // Exact mode (the default) is unchanged.
    expect(orderListText(items, more)).toBe(orderListText(items, more, 'exact'));
    expect(orderListText(items, more, 'exact').split('\n')[0]).toBe('סוכר חום – 1.2 כוס');
  });
});

describe('the chosen chain is remembered on the device', () => {
  afterEach(() => window.localStorage.clear());
  it('defaults to the first chain, keeps a valid one, ignores junk', () => {
    expect(readOrderChain()).toBe('shufersal');
    writeOrderChain('rami-levy');
    expect(readOrderChain()).toBe('rami-levy');
    writeOrderChain('tiv-taam');
    expect(readOrderChain()).toBe('tiv-taam');
    window.localStorage.setItem(ORDER_CHAIN_KEY, 'javascript:alert(1)');
    expect(readOrderChain()).toBe('shufersal');
  });
});
