import { describe, expect, it } from 'vitest';
import { PRICE_LIMITS, cleanText, isChainId, isStoreId, parseJsonText, parsePriceFile, parseStoresFile } from './contract';
import { FIXTURE_STORES, MALFORMED_PRICE_FILES, fixturePriceFile, fixtureStoresFile } from './fixtures';

// The files come from a public host: the guards reject a wrong envelope, drop a bad entry, clean and
// cap every string, and never let an id that goes into a path be anything but a plain id.

describe('stores.json', () => {
  it('reads the fixture: chains, stores, the one without coordinates, and no online-only store', () => {
    const f = parseStoresFile(fixtureStoresFile());
    expect(f?.chains.map((c) => c.id)).toEqual(['shufersal', 'ramilevi', 'victory']);
    expect(f?.stores).toHaveLength(FIXTURE_STORES.length - 1);
    expect(f?.stores.some((s) => s.id === '999')).toBe(false);
    const noCoords = f?.stores.find((s) => s.chain === 'victory' && s.id === '205');
    expect(noCoords).toMatchObject({ lat: null, lng: null, city: 'חיפה' });
    expect(f?.stores.find((s) => s.id === '001')).toMatchObject({ lat: 32.1135, lng: 34.8, name: 'שופרסל דיל רמת אביב' });
  });

  it.each([
    ['not an object', 'x'],
    ['null', null],
    ['an array', []],
    ['schema 2', { ...fixtureStoresFile(), schema: 2 }],
    ['no schema', { ...fixtureStoresFile(), schema: undefined }],
    ['no updated', { ...fixtureStoresFile(), updated: undefined }],
    ['chains not a list', { ...fixtureStoresFile(), chains: {} }],
    ['stores not a list', { ...fixtureStoresFile(), stores: 'x' }],
    ['too many stores', { ...fixtureStoresFile(), stores: Array.from({ length: PRICE_LIMITS.stores + 1 }, () => ({})) }],
  ])('rejects the whole file: %s', (_name, raw) => {
    expect(parseStoresFile(raw)).toBeNull();
  });

  it('drops a store with a path in its id, an unknown chain, a missing name or city, and a duplicate', () => {
    const base = fixtureStoresFile();
    const good = { chain: 'victory', id: '17', name: 'ויקטורי דיזנגוף', city: 'תל אביב', address: 'דיזנגוף 150', lat: 32.08, lng: 34.77 };
    const f = parseStoresFile({
      ...base,
      stores: [
        good,
        { ...good, id: '../17' },
        { ...good, id: '17/2' },
        { ...good, id: '' },
        { ...good, id: '90', chain: 'nonesuch' },
        { ...good, id: '91', name: '   ' },
        { ...good, id: '92', city: 5 },
        { ...good, name: 'כפילות' },
        'junk',
        null,
      ],
    });
    expect(f?.stores.map((s) => s.id)).toEqual(['17']);
    expect(f?.stores[0]?.name).toBe('ויקטורי דיזנגוף');
  });

  it('keeps a store but forgets coordinates that are not both finite and in range', () => {
    const base = fixtureStoresFile();
    const s = { chain: 'victory', id: '17', name: 'ויקטורי', city: 'חיפה', address: '' };
    const read = (extra: Record<string, unknown>) => parseStoresFile({ ...base, stores: [{ ...s, ...extra }] })?.stores[0];
    expect(read({ lat: 32.1, lng: 34.8 })).toMatchObject({ lat: 32.1, lng: 34.8 });
    expect(read({ lat: 32.1 })).toMatchObject({ lat: null, lng: null });
    expect(read({ lat: 91, lng: 34.8 })).toMatchObject({ lat: null, lng: null });
    expect(read({ lat: 32.1, lng: 181 })).toMatchObject({ lat: null, lng: null });
    expect(read({ lat: Number.NaN, lng: 34 })).toMatchObject({ lat: null, lng: null });
    expect(read({ lat: '32.1', lng: '34.8' })).toMatchObject({ lat: null, lng: null });
    expect(read({ lat: null, lng: null })).toMatchObject({ lat: null, lng: null });
  });

  it('caps long text and strips control and bidi characters from names', () => {
    const base = fixtureStoresFile();
    const long = 'ש'.repeat(500);
    const f = parseStoresFile({
      ...base,
      stores: [{ chain: 'victory', id: '17', name: `‮ויקטורי\u0000 דיזנגוף‏`, city: long, address: long }],
    });
    expect(f?.stores[0]?.name).toBe('ויקטורי דיזנגוף');
    expect(f?.stores[0]?.city).toHaveLength(PRICE_LIMITS.city);
    expect(f?.stores[0]?.address).toHaveLength(PRICE_LIMITS.address);
  });
});

describe('a store price file', () => {
  const want = { chain: 'shufersal', store: '001' };

  it('reads the fixture: 13 known items, the unknown id dropped, weighted items without a size', () => {
    const f = parsePriceFile(fixturePriceFile('shufersal', '001'), want);
    expect(f).not.toBeNull();
    expect(Object.keys(f?.items ?? {})).toHaveLength(13);
    expect(f?.items['mystery-sauce-9000']).toBeUndefined();
    expect(f?.items.flour).toEqual({ name: 'קמח לבן אלומה 1 ק"ג', price: 5.9, unit: 'kg', unitPrice: 5.9, size: 1000, sizeUnit: 'g', weighted: false });
    expect(f?.items.lemon).toMatchObject({ weighted: true, size: null, sizeUnit: null, unit: 'kg', unitPrice: 12.9 });
    expect(f?.items.egg).toMatchObject({ unit: 'each', size: 12, sizeUnit: 'each' });
    expect(f?.updated).toBe('2026-12-06T03:00:00Z');
  });

  it.each(Object.entries(MALFORMED_PRICE_FILES))('rejects the whole file: %s', (_name, raw) => {
    expect(parsePriceFile(raw)).toBeNull();
  });

  it('rejects a file served under another chain or store than the one asked for', () => {
    expect(parsePriceFile(fixturePriceFile('shufersal', '001'), { chain: 'ramilevi', store: '001' })).toBeNull();
    expect(parsePriceFile(fixturePriceFile('shufersal', '001'), { chain: 'shufersal', store: '412' })).toBeNull();
  });

  it('rejects a file with more items than any store has', () => {
    const items = Object.fromEntries(Array.from({ length: PRICE_LIMITS.items + 1 }, (_v, i) => [`x${i}`, {}]));
    expect(parsePriceFile({ ...fixturePriceFile('shufersal', '001'), items })).toBeNull();
  });

  const withItem = (item: unknown, id = 'flour') => parsePriceFile({ ...fixturePriceFile('shufersal', '001'), items: { [id]: item } })?.items[id];
  const flour = { name: 'קמח', price: 5.9, unit: 'kg', unitPrice: 5.9, size: 1000, sizeUnit: 'g' };

  it('drops one bad item and keeps the rest of the store', () => {
    const f = parsePriceFile({ ...fixturePriceFile('shufersal', '001'), items: { flour: { ...flour, price: -3 }, sugar: { ...flour, name: 'סוכר' } } });
    expect(Object.keys(f?.items ?? {})).toEqual(['sugar']);
  });

  it.each([
    ['price 0', { price: 0 }],
    ['negative price', { price: -1 }],
    ['NaN price', { price: Number.NaN }],
    ['Infinity price', { price: Number.POSITIVE_INFINITY }],
    ['price as a string', { price: '5.9' }],
    ['absurd price', { price: PRICE_LIMITS.maxPrice + 1 }],
    ['absurd unit price', { unitPrice: PRICE_LIMITS.maxUnitPrice + 1 }],
    ['zero unit price', { unitPrice: 0 }],
    ['unknown unit', { unit: 'lb' }],
    ['size 0', { size: 0 }],
    ['negative size', { size: -5 }],
    ['absurd size', { size: PRICE_LIMITS.maxSize + 1 }],
    ['size unit that does not go with the unit', { sizeUnit: 'ml' }],
    ['unknown size unit', { sizeUnit: 'oz' }],
    ['no name', { name: '' }],
    ['name that is only control characters', { name: '\u0000‮' }],
    ['name that is not text', { name: 12 }],
  ])('drops an item with %s', (_name, patch) => {
    expect(withItem({ ...flour, ...patch })).toBeUndefined();
  });

  it('drops an item that is not an object', () => {
    for (const bad of [null, 5, 'קמח', [], true]) expect(withItem(bad)).toBeUndefined();
  });

  it('drops an id the app does not know, and ids that are prototype keys', () => {
    expect(withItem(flour, 'unobtainium')).toBeUndefined();
    const raw = JSON.parse(`{"schema":1,"chain":"shufersal","store":"001","updated":"2026-12-06T03:00:00Z","items":{"__proto__":${JSON.stringify(flour)},"constructor":${JSON.stringify(flour)},"flour":${JSON.stringify(flour)}}}`) as unknown;
    const f = parsePriceFile(raw);
    expect(Object.keys(f?.items ?? {})).toEqual(['flour']);
    expect(Object.getPrototypeOf(f?.items)).toBe(Object.prototype);
  });

  it('ignores a size on a weighted item, and keeps an item with no size at all', () => {
    expect(withItem({ name: 'לימון', price: 12.9, unit: 'kg', unitPrice: 12.9, weighted: true, size: 500, sizeUnit: 'g' }, 'lemon')).toMatchObject({ weighted: true, size: null, sizeUnit: null });
    expect(withItem({ name: 'קמח', price: 5.9, unit: 'kg', unitPrice: 5.9 })).toMatchObject({ weighted: false, size: null, sizeUnit: null });
  });

  it('caps a long Hebrew product name', () => {
    expect(withItem({ ...flour, name: 'ק'.repeat(1000) })?.name).toHaveLength(PRICE_LIMITS.itemName);
  });
});

describe('small helpers', () => {
  it('chain and store ids are plain ids, never a path', () => {
    for (const ok of ['shufersal', 'ramilevi', 'tivtaam', 'osherad']) expect(isChainId(ok)).toBe(true);
    for (const bad of ['', 'S', 'Shufersal', '../x', 'a/b', 'a b', 'x'.repeat(21), 7, null, 'שופרסל']) expect(isChainId(bad)).toBe(false);
    for (const ok of ['001', '17', '5a2', 'B12']) expect(isStoreId(ok)).toBe(true);
    for (const bad of ['', '../1', '1/2', '1.json', '1 2', '123456789012345', '%2F', 5, null]) expect(isStoreId(bad)).toBe(false);
  });

  it('cleanText: collapses spaces, strips unwanted characters, caps, and gives "" for a non-string', () => {
    expect(cleanText('  שלום \n\t עולם ', 50)).toBe('שלום עולם');
    expect(cleanText('abc', 2)).toBe('ab');
    expect(cleanText(undefined, 5)).toBe('');
    expect(cleanText(42, 5)).toBe('');
  });

  it('parseJsonText: null for a non-string, empty, too long or invalid text', () => {
    expect(parseJsonText('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonText('')).toBeNull();
    expect(parseJsonText('{oops')).toBeNull();
    expect(parseJsonText(5)).toBeNull();
    expect(parseJsonText(' '.repeat(PRICE_LIMITS.fileChars + 1))).toBeNull();
  });
});
