import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { seedItems, type OptionItem } from '../model/options';
import type { ShoppingItem } from '../shopping/merge';
import { createPricesClient, type PricesClient } from './client';
import { fixtureFiles } from './fixtures';
import { PriceComparison } from './PriceComparison';
import { PRICES_PREFS_KEY } from './prefs';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BASE = 'https://prices.example.test/';
const UNITS = seedItems('unit').map((s, i): OptionItem => ({ id: `u_${(i * 7919 + 4242).toString(36)}k${i}`, label: s.label, normLabel: s.normLabel, order: s.order, systemKey: s.systemKey, archived: false }));
let n = 0;
const item = (name: string, qty: number | null, key: string | null): ShoppingItem => ({
  id: `it${++n}pcZq${'x'.repeat(5)}`,
  name,
  qty,
  unitId: key ? (UNITS.find((u) => u.systemKey === key)?.id ?? null) : null,
  aisleId: null,
  fromRecipeIds: [],
  checked: false,
  addedBy: 'uPriceCard0000001',
});
const LIST = [item('קמח', 1.5, 'kg'), item('סוכר', 1.2, 'cup'), item('ביצים', 7, 'piece'), item('חמאה', 250, 'g'), item('טחינה', 1, 'cup'), item('לימון', 3, 'piece'), item('נייר אפייה', 1, 'piece')];

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  window.localStorage.clear();
});

function clientWith(files: Record<string, unknown>): { client: PricesClient; fetchFn: ReturnType<typeof vi.fn> } {
  const fetchFn = vi.fn((url: string) => {
    const f = files[url.replace(BASE, '')];
    return Promise.resolve(f === undefined ? new Response('no', { status: 404 }) : new Response(JSON.stringify(f), { status: 200 }));
  });
  return { client: createPricesClient({ fetch: fetchFn as unknown as typeof fetch, storage: () => null, baseUrl: BASE }), fetchFn };
}

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

async function mount(props: Partial<Parameters<typeof PriceComparison>[0]> & { client: PricesClient }) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<PriceComparison items={LIST} units={UNITS} {...props} />));
  return host;
}
async function open(el: HTMLElement) {
  const d = el.querySelector<HTMLDetailsElement>('[data-testid="price-card"]');
  if (!d) throw new Error('no card');
  d.open = true;
  await act(async () => {
    d.dispatchEvent(new Event('toggle'));
  });
  await flush();
}
async function chooseCity(el: HTMLElement, city: string) {
  const sel = el.querySelector<HTMLSelectElement>('[data-testid="price-city"]');
  if (!sel) throw new Error('no city picker');
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
    setter?.call(sel, city);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await flush();
  await flush();
}
const text = (el: HTMLElement, id: string) => [...el.querySelectorAll(`[data-testid="${id}"]`)].map((x) => x.textContent?.replace(/\s+/g, ' ').trim());
const chainIds = (el: HTMLElement) => [...el.querySelectorAll('[data-testid="price-chain"]')].map((x) => x.getAttribute('data-chain'));
const geo = (result: 'ok' | 'denied' | 'unavailable', at = { latitude: 32.0853, longitude: 34.7818 }) => ({
  getCurrentPosition: vi.fn((ok: PositionCallback, err?: PositionErrorCallback | null) => {
    if (result === 'ok') ok({ coords: at } as GeolocationPosition);
    else err?.({ code: result === 'denied' ? 1 : 2, message: '' } as GeolocationPositionError);
  }),
});

describe('the price card', () => {
  it('is closed and asks no one until it is opened', async () => {
    const { client, fetchFn } = clientWith(fixtureFiles());
    const el = await mount({ client });
    expect(el.querySelector('summary')?.textContent).toContain('השוואת מחירים');
    expect(el.querySelector('details')?.hasAttribute('open')).toBe(false);
    await flush();
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('says there is no price data when the host answers 404, and "נסו שוב" asks again', async () => {
    const files = fixtureFiles();
    const { client, fetchFn } = clientWith({});
    const el = await mount({ client });
    await open(el);
    expect(text(el, 'price-empty')[0]).toContain('אין כרגע נתוני מחירים');
    expect(el.querySelector('[data-testid="price-geo"]')).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    const retry = [...el.querySelectorAll('button')].find((b) => b.textContent === 'נסו שוב');
    expect(retry).toBeDefined();
    // The same client now gets data: swap what the stub serves.
    fetchFn.mockImplementation((url: string) => Promise.resolve(new Response(JSON.stringify(files[String(url).replace(BASE, '')]), { status: 200 })));
    await act(async () => retry?.click());
    await flush();
    expect(el.querySelector('[data-testid="price-empty"]')).toBeNull();
    expect(el.querySelector('[data-testid="price-city"]')).not.toBeNull();
  });

  it('a stores file that is malformed is the same as no data', async () => {
    const { client } = clientWith({ 'stores.json': { schema: 1, updated: 'x', chains: 7, stores: [] } });
    const el = await mount({ client });
    await open(el);
    expect(text(el, 'price-empty')[0]).toContain('אין כרגע נתוני מחירים');
  });

  it('by city: one card per chain with the total, "found X of Y", the cheapest marked in words, and the note with the date', async () => {
    const { client } = clientWith(fixtureFiles());
    const el = await mount({ client, geolocation: null });
    await open(el);
    expect(el.querySelector('[data-testid="price-geo"]')).toBeNull(); // no geolocation in this browser
    const options = [...(el.querySelectorAll('[data-testid="price-city"] option') ?? [])].map((o) => o.textContent);
    expect(options).toEqual(['בחרו עיר', 'חיפה', 'ירושלים', 'תל אביב']);
    await chooseCity(el, 'תל אביב');
    expect(chainIds(el)).toEqual(['shufersal', 'ramilevi', 'victory']);
    const totals = text(el, 'price-total');
    expect(totals).toEqual(['81.47 ₪', '73.32 ₪', '57.07 ₪']);
    expect(text(el, 'price-found')).toEqual(['נמצאו 6 מתוך 7', 'נמצאו 6 מתוך 7', 'נמצאו 5 מתוך 7']);
    // Victory is cheaper on paper but found fewer items: it is not "cheapest"; Rami Levy is.
    expect(text(el, 'price-cheapest')).toEqual(['הכי זולה']);
    expect(el.querySelector('[data-chain="ramilevi"] [data-testid="price-cheapest"]')).not.toBeNull();
    expect(el.querySelector('[data-chain="victory"]')?.textContent).toContain('לא להשוואה');
    // Per item, the unpriced one listed.
    expect(text(el.querySelector('[data-chain="shufersal"]') as HTMLElement, 'price-missing')[0]).toContain('נייר אפייה');
    expect(el.querySelector('[data-chain="shufersal"] table tbody')?.querySelectorAll('tr')).toHaveLength(6);
    // The permanent note and the date of the file.
    expect(text(el, 'price-note')[0]).toBe('מחירי מדף מהרשתות, מעודכנים ל-6.12.2026. מבצעים ומחירי מועדון לא כלולים. המחיר בחנות עשוי להיות שונה.');
    // The city is remembered on this device, and nothing else.
    expect(JSON.parse(window.localStorage.getItem(PRICES_PREFS_KEY) ?? '{}')).toEqual({ city: 'תל אביב', stores: {} });
  });

  it('opens straight on the remembered city, and ignores a remembered city that no longer exists', async () => {
    window.localStorage.setItem(PRICES_PREFS_KEY, JSON.stringify({ city: 'חיפה', stores: { victory: '205' } }));
    const { client } = clientWith(fixtureFiles());
    const el = await mount({ client });
    await open(el);
    await flush();
    expect(chainIds(el)).toEqual(['shufersal', 'victory']);
    expect(el.querySelector('[data-chain="victory"]')?.textContent).toContain('ויקטורי קריית אליעזר'); // the store without coordinates, through its city
    root?.unmount();
    host.remove();
    window.localStorage.setItem(PRICES_PREFS_KEY, JSON.stringify({ city: 'אילת', stores: {} }));
    const el2 = await mount({ client });
    await open(el2);
    expect(text(el2, 'price-chain')).toEqual([]);
    expect(el2.textContent).toContain('בחרו עיר');
  });

  it('with the location allowed: the nearest store of each chain, with its distance; the position is not stored', async () => {
    const { client } = clientWith(fixtureFiles());
    const g = geo('ok');
    const el = await mount({ client, geolocation: g });
    await open(el);
    await act(async () => el.querySelector<HTMLButtonElement>('[data-testid="price-geo"]')?.click());
    await flush();
    await flush();
    expect(g.getCurrentPosition).toHaveBeenCalledTimes(1);
    expect((g.getCurrentPosition.mock.calls[0] as unknown[] | undefined)?.[2]).toMatchObject({ timeout: 10_000 });
    const chains = text(el, 'price-chain');
    expect(chains[0]).toContain('ויקטורי דיזנגוף'); // nearest first
    expect(chains.some((c) => c?.includes('שופרסל דיל רמת אביב'))).toBe(true);
    expect(chains.some((c) => c?.includes('ק״מ'))).toBe(true);
    expect(window.localStorage.getItem(PRICES_PREFS_KEY)).toBeNull();
    expect(JSON.stringify(window.localStorage)).not.toContain('32.08');
  });

  it('with the location refused: says so and leaves the city picker', async () => {
    const { client } = clientWith(fixtureFiles());
    const el = await mount({ client, geolocation: geo('denied') });
    await open(el);
    await act(async () => el.querySelector<HTMLButtonElement>('[data-testid="price-geo"]')?.click());
    await flush();
    expect(el.textContent).toContain('לא קיבלנו הרשאה למיקום. אפשר לבחור עיר.');
    expect(el.querySelector('[data-testid="price-city"]')).not.toBeNull();
    expect(text(el, 'price-chain')).toEqual([]);
    await chooseCity(el, 'תל אביב');
    expect(text(el, 'price-total')).toHaveLength(3);
  });

  it('a chain whose store file is missing says so, the others are still compared', async () => {
    const files = fixtureFiles();
    delete files['prices/ramilevi/031.json'];
    const { client } = clientWith(files);
    const el = await mount({ client, geolocation: null });
    await open(el);
    await chooseCity(el, 'תל אביב');
    expect(text(el, 'price-total')).toHaveLength(2);
    expect(text(el, 'price-chain-empty')[0]).toContain('אין כרגע נתוני מחירים');
    // Shufersal (6 found) and Victory (5) cannot be compared, so neither is called cheapest.
    expect(text(el, 'price-cheapest')).toEqual([]);
  });

  it('a long list of long Hebrew names does not break it, and an empty list says so', async () => {
    const long = Array.from({ length: 60 }, (_v, i) => item(`קמח ${'מיוחד '.repeat(20)}${i}`, 1, 'kg'));
    const { client } = clientWith(fixtureFiles());
    const el = await mount({ client, items: long, geolocation: null });
    await open(el);
    await chooseCity(el, 'תל אביב');
    expect(text(el, 'price-found')[0]).toBe('נמצאו 60 מתוך 60');
    root?.unmount();
    host.remove();
    const el2 = await mount({ client, items: [], geolocation: null });
    await open(el2);
    await chooseCity(el2, 'תל אביב');
    expect(el2.textContent).toContain('אין פריטים ברשימה להשוואה');
  });
});
