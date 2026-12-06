// Realistic price fixtures for tests and e2e (never imported by the app): 3 chains x 2 stores, 13 items
// each, written the way the pipeline writes them (schema 1). Hebrew product names, prices in ILS.
// Deliberate cases: a store without coordinates (victory/205, reachable only through its city), an
// online-only store (filtered out), weighted items (lemon, tomato, onion), an id the app's dictionary
// does not know (dropped), items a chain does not carry (no price), and malformed files.

export const FIXTURE_UPDATED = '2026-12-06T03:00:00Z';
export const FIXTURE_STORES_UPDATED = '2026-12-06T04:10:00Z';

type Row = [id: string, name: string, price: number, unit: 'kg' | 'l' | 'each', size: number | null, sizeUnit: 'g' | 'ml' | 'each' | null];

const PACKAGED: readonly Row[] = [
  ['flour', 'קמח לבן אלומה 1 ק"ג', 5.9, 'kg', 1000, 'g'],
  ['sugar', 'סוכר לבן סוגת 1 ק"ג', 6.9, 'kg', 1000, 'g'],
  ['egg', "ביצים L תנובה 12 יח'", 17.9, 'each', 12, 'each'],
  ['milk', 'חלב טרי 3% תנובה 1 ליטר', 6.9, 'l', 1000, 'ml'],
  ['butter', 'חמאה תנובה 200 גרם', 9.5, 'kg', 200, 'g'],
  ['oil', 'שמן קנולה 1 ליטר', 12.9, 'l', 1000, 'ml'],
  ['rice', 'אורז בסמטי סוגת 1 ק"ג', 12.9, 'kg', 1000, 'g'],
  ['pasta', 'ספגטי אסם 500 גרם', 5.9, 'kg', 500, 'g'],
  ['honey', 'דבש טבעי 500 גרם', 24.9, 'kg', 500, 'g'],
  ['tahini', 'טחינה גולמית 500 גרם', 22, 'kg', 500, 'g'],
];
/** Weighted: the price is per kg and there is no pack size. */
const WEIGHTED: readonly Row[] = [
  ['lemon', 'לימון', 12.9, 'kg', null, null],
  ['tomato', 'עגבנייה', 7.9, 'kg', null, null],
  ['onion', 'בצל יבש', 4.9, 'kg', null, null],
];

/** How much cheaper each chain is than the base prices above; two stores of one chain are 1-2% apart. */
const CHAIN_FACTOR: Record<string, number> = { shufersal: 1, ramilevi: 0.9, victory: 0.96 };
const STORE_FACTOR: Record<string, number> = { '001': 1, '412': 1.02, '031': 1, '078': 1.02, '17': 1, '205': 1.01 };
/** Items a chain does not carry at all (a list with them finds fewer prices there). */
const MISSING: Record<string, readonly string[]> = { shufersal: [], ramilevi: [], victory: ['tahini', 'honey'] };

const round2 = (n: number) => Math.round(n * 100) / 100;

export interface FixtureStore {
  chain: string;
  id: string;
  name: string;
  city: string;
  address: string;
  lat?: number;
  lng?: number;
  online?: boolean;
}

export const FIXTURE_STORES: readonly FixtureStore[] = [
  { chain: 'shufersal', id: '001', name: 'שופרסל דיל רמת אביב', city: 'תל אביב', address: 'איינשטיין 40', lat: 32.1135, lng: 34.8 },
  { chain: 'shufersal', id: '412', name: 'שופרסל שלי הדר', city: 'חיפה', address: 'הנביאים 12', lat: 32.8101, lng: 34.9982 },
  { chain: 'ramilevi', id: '031', name: 'רמי לוי שיווק השקמה יגאל אלון', city: 'תל אביב', address: 'יגאל אלון 98', lat: 32.0704, lng: 34.7945 },
  { chain: 'ramilevi', id: '078', name: 'רמי לוי תלפיות', city: 'ירושלים', address: 'פינחס רוזן 7', lat: 31.7451, lng: 35.2098 },
  { chain: 'victory', id: '17', name: 'ויקטורי דיזנגוף', city: 'תל אביב', address: 'דיזנגוף 150', lat: 32.0801, lng: 34.7742 },
  // No coordinates: the address could not be placed, so it is offered only under its city.
  { chain: 'victory', id: '205', name: 'ויקטורי קריית אליעזר', city: 'חיפה', address: 'רחוב הגיבורים 3' },
  // Online-only "store": the app never offers it.
  { chain: 'shufersal', id: '999', name: 'שופרסל אונליין', city: 'תל אביב', address: 'אונליין', online: true },
];

export const FIXTURE_CHAINS = [
  { id: 'shufersal', name: 'שופרסל' },
  { id: 'ramilevi', name: 'רמי לוי' },
  { id: 'victory', name: 'ויקטורי' },
];

export function fixtureStoresFile(): Record<string, unknown> {
  return { schema: 1, updated: FIXTURE_STORES_UPDATED, chains: FIXTURE_CHAINS, stores: FIXTURE_STORES };
}

/** One store's price file, as the pipeline writes it. It also holds one id the app does not know (dropped on read). */
export function fixturePriceFile(chain: string, store: string, updated: string = FIXTURE_UPDATED): Record<string, unknown> {
  const factor = (CHAIN_FACTOR[chain] ?? 1) * (STORE_FACTOR[store] ?? 1);
  const items: Record<string, unknown> = {};
  for (const [id, name, base, unit, size, sizeUnit] of [...PACKAGED, ...WEIGHTED]) {
    if (MISSING[chain]?.includes(id)) continue;
    const price = round2(base * factor);
    if (size === null || sizeUnit === null) {
      items[id] = { name, price, unit, unitPrice: price, weighted: true };
    } else {
      items[id] = { name, price, unit, unitPrice: round2(unit === 'each' ? price / size : (price / size) * 1000), size, sizeUnit };
    }
  }
  items['mystery-sauce-9000'] = { name: 'רוטב סודי', price: 9.9, unit: 'each', unitPrice: 9.9, size: 1, sizeUnit: 'each' };
  return { schema: 1, chain, store, updated, items };
}

/** Where a price file is served, relative to the base address. */
export const fixturePath = (chain: string, store: string) => `prices/${chain}/${store}.json`;

/** Every fixture file by path (the online-only store has none). */
export function fixtureFiles(): Record<string, unknown> {
  const out: Record<string, unknown> = { 'stores.json': fixtureStoresFile() };
  for (const s of FIXTURE_STORES) if (!s.online) out[fixturePath(s.chain, s.id)] = fixturePriceFile(s.chain, s.id);
  return out;
}

/** Price files that must be rejected whole. */
export const MALFORMED_PRICE_FILES: Record<string, unknown> = {
  'not an object': 'שלום',
  null: null,
  'wrong schema': { ...fixturePriceFile('shufersal', '001'), schema: 2 },
  'no updated': { ...fixturePriceFile('shufersal', '001'), updated: undefined },
  'bad date': { ...fixturePriceFile('shufersal', '001'), updated: 'אתמול בלילה' },
  'items is a list': { ...fixturePriceFile('shufersal', '001'), items: [] },
  'chain with a path in it': { ...fixturePriceFile('shufersal', '001'), chain: '../shufersal' },
  'store with a slash': { ...fixturePriceFile('shufersal', '001'), store: '001/../002' },
};
