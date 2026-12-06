import { MapPin, Tags } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Button, Notice, SelectField } from '../components/ui';
import type { OptionItem } from '../model/options';
import type { ShoppingItem } from '../shopping/merge';
import { pricesClient, type Loaded, type PricesClient } from './client';
import type { PriceFile, Store, StoresFile } from './contract';
import { chainRows, costList, formatIls, type ChainRow, type CostLine, type StoreCost } from './cost';
import { formatUpdated, oldestUpdated } from './format';
import { citiesOf, nearestPerChain, storesInCity, type Position } from './nearest';
import { readPrefs, writePrefs, type PricesPrefs } from './prefs';

// "השוואת מחירים": the open shopping list priced in the nearest store of each chain. Closed by default and
// nothing is requested until it is opened (a visit to the shopping page contacts no one). The browser's
// position is asked for only on a click, lives in this component's state and is never sent or stored; a
// city picked from stores.json is the other way in (it is remembered on this device, nothing else is).

interface Props {
  /** The open (unchecked) items, in the order the list shows them. */
  items: readonly ShoppingItem[];
  units: readonly OptionItem[];
  client?: PricesClient;
  /** The browser's geolocation; null when it has none. Injected only by tests. */
  geolocation?: Pick<Geolocation, 'getCurrentPosition'> | null;
}

type StoresState = { status: 'idle' } | { status: 'loading' } | { status: 'error' } | { status: 'ready'; file: StoresFile };
type FileState = Loaded<PriceFile> | 'loading';
type Source = 'none' | 'city' | 'geo';
interface Target {
  store: Store;
  km: number | null;
  /** The branches of this chain in the chosen city (several only when picked by city). */
  choices: Store[];
}

const NO_DATA = 'אין כרגע נתוני מחירים';
const NOTE_TAIL = 'מבצעים ומחירי מועדון לא כלולים. המחיר בחנות עשוי להיות שונה.';
const GEO_TIMEOUT_MS = 10_000;

const key = (s: Store) => `${s.chain}/${s.id}`;
const packsText = (n: number) => (n === 1 ? 'אריזה אחת' : `${n} אריזות`);

export function PriceComparison({ items, units, client = pricesClient, geolocation }: Props) {
  const geo = geolocation === undefined ? (typeof navigator === 'undefined' ? null : (navigator.geolocation ?? null)) : geolocation;
  const [stores, setStores] = useState<StoresState>({ status: 'idle' });
  const [prefs, setPrefs] = useState<PricesPrefs>(readPrefs);
  const [source, setSource] = useState<Source>(() => (prefs.city ? 'city' : 'none'));
  const [position, setPosition] = useState<Position | null>(null);
  const [asking, setAsking] = useState(false);
  const [geoNote, setGeoNote] = useState<string | null>(null);
  const [files, setFiles] = useState<Record<string, FileState>>({});

  /** Asks for stores.json: only when the card is opened (or "נסו שוב"), never on a plain visit to the page. */
  function loadStores() {
    setStores({ status: 'loading' });
    void client.loadStores().then((r) => setStores(r.ok ? { status: 'ready', file: r.data } : { status: 'error' }));
  }

  const cities = useMemo(() => (stores.status === 'ready' ? citiesOf(stores.file.stores) : []), [stores]);
  const city = prefs.city && cities.includes(prefs.city) ? prefs.city : null;

  const targets = useMemo<Target[]>(() => {
    if (stores.status !== 'ready') return [];
    const all = stores.file.stores;
    if (source === 'geo' && position) return nearestPerChain(all, position).map((n) => ({ store: n.store, km: n.km, choices: [n.store] }));
    if (source === 'city' && city) {
      const here = storesInCity(all, city);
      return stores.file.chains.flatMap((c) => {
        const choices = here.filter((s) => s.chain === c.id);
        const picked = choices.find((s) => s.id === prefs.stores[c.id]) ?? choices[0];
        return picked ? [{ store: picked, km: null, choices }] : [];
      });
    }
    return [];
  }, [stores, source, position, city, prefs.stores]);

  const targetKey = targets.map((t) => key(t.store)).join('|');
  useEffect(() => {
    let live = true;
    for (const t of targets) {
      const k = key(t.store);
      void client.loadPrices(t.store.chain, t.store.id).then((r) => {
        if (live) setFiles((f) => ({ ...f, [k]: r }));
      });
    }
    return () => {
      live = false;
    };
    // `targets` is derived from targetKey's inputs; re-running on its identity would refetch on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, client]);

  const chainName = (id: string) => (stores.status === 'ready' ? stores.file.chains.find((c) => c.id === id)?.name : undefined) ?? id;
  const results = targets.map((t) => {
    const f = files[key(t.store)];
    return { target: t, file: f, cost: f && f !== 'loading' && f.ok ? costList(items, units, f.data.items) : null };
  });
  const rows = chainRows(results.map((r) => ({ chain: r.target.store.chain, cost: r.cost })));
  const loadedDates = results.flatMap((r) => (r.file && r.file !== 'loading' && r.file.ok ? [r.file.updated] : []));
  const noteDate = formatUpdated(oldestUpdated(loadedDates) ?? (stores.status === 'ready' ? stores.file.updated : '') ?? '');
  const someExcluded = rows.some((r) => r.cost !== null && !r.comparable) && rows.some((r) => r.comparable);

  function pickCity(value: string) {
    const next = { ...prefs, city: value || null };
    setPrefs(next);
    writePrefs(next);
    setSource(value ? 'city' : 'none');
  }
  function pickStore(chain: string, id: string) {
    const next = { ...prefs, stores: { ...prefs.stores, [chain]: id } };
    setPrefs(next);
    writePrefs(next);
  }
  function findNearby() {
    if (!geo) return;
    setAsking(true);
    setGeoNote(null);
    geo.getCurrentPosition(
      (p) => {
        setAsking(false);
        setPosition({ lat: p.coords.latitude, lng: p.coords.longitude });
        setSource('geo');
      },
      (e) => {
        setAsking(false);
        setGeoNote(e.code === 1 ? 'לא קיבלנו הרשאה למיקום. אפשר לבחור עיר.' : 'לא הצלחנו לקבל מיקום. אפשר לבחור עיר.');
      },
      { enableHighAccuracy: false, timeout: GEO_TIMEOUT_MS, maximumAge: 300_000 },
    );
  }

  const nothingYet = source === 'none' || (source === 'city' && !city) || (source === 'geo' && !position);
  return (
    <details className="min-w-0 rounded-2xl border border-line bg-surface p-4 shadow-card" data-testid="price-card" onToggle={(e) => e.currentTarget.open && stores.status === 'idle' && loadStores()}>
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-xl font-bold">
        <Tags aria-hidden="true" className="size-6 shrink-0" />
        השוואת מחירים
      </summary>
      <div className="mt-3 flex min-w-0 flex-col gap-3">
        {stores.status === 'loading' && (
          <p role="status" className="text-ink-muted">
            טוענים נתוני מחירים…
          </p>
        )}
        {stores.status === 'error' && (
          <div className="flex min-w-0 flex-col items-start gap-2" data-testid="price-empty">
            <Notice>{NO_DATA}</Notice>
            <Button type="button" onClick={loadStores}>
              נסו שוב
            </Button>
          </div>
        )}
        {stores.status === 'ready' && (
          <>
            <div className="flex min-w-0 flex-wrap items-end gap-3">
              {geo && (
                <Button type="button" variant="primary" onClick={findNearby} disabled={asking} data-testid="price-geo">
                  <MapPin aria-hidden="true" className="size-5 shrink-0" />
                  {asking ? 'מחפשים…' : 'מצא סניפים קרובים'}
                </Button>
              )}
              <div className="w-full min-w-0 max-w-xs">
                <SelectField label="או בחרו עיר" value={source === 'city' && city ? city : ''} onChange={(e) => pickCity(e.target.value)} data-testid="price-city">
                  <option value="">בחרו עיר</option>
                  {cities.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </SelectField>
              </div>
            </div>
            <p className="text-sm text-ink-muted">המיקום נשאר במכשיר, לא נשלח ולא נשמר.</p>
            <div aria-live="polite" className="flex min-w-0 flex-col gap-3">
              {geoNote && <Notice>{geoNote}</Notice>}
              {nothingYet && !geoNote && <p className="text-ink-muted">בחרו עיר או לחצו ״מצא סניפים קרובים״ כדי לראות כמה הרשימה עולה בכל רשת.</p>}
              {!nothingYet && targets.length === 0 && <Notice>{source === 'geo' ? 'לא נמצאו סניפים עם מיקום ידוע. אפשר לבחור עיר.' : 'אין סניפים בעיר הזאת.'}</Notice>}
              {items.length === 0 && targets.length > 0 && <p className="text-ink-muted">אין פריטים ברשימה להשוואה.</p>}
              {items.length > 0 && targets.length > 0 && (
                <ul className="flex min-w-0 flex-col gap-3" aria-label="מחיר הרשימה לפי רשת">
                  {results.map((r, i) => (
                    <ChainCard key={key(r.target.store)} row={rows[i]} target={r.target} file={r.file} cost={r.cost} chainName={chainName(r.target.store.chain)} pickable={source === 'city'} onPick={pickStore} />
                  ))}
                </ul>
              )}
              {someExcluded && <p className="text-sm text-ink-muted">ברשת שנמצאו בה פחות פריטים הסכום נמוך כי חסרים פריטים, ולכן היא לא נחשבת בהשוואה.</p>}
            </div>
          </>
        )}
        {(stores.status === 'ready' || stores.status === 'error') && (
          <p className="text-sm text-ink-muted" data-testid="price-note">
            {stores.status === 'ready' ? `מחירי מדף מהרשתות${noteDate ? `, מעודכנים ל-${noteDate}` : ''}. ` : ''}
            {stores.status === 'ready' ? NOTE_TAIL : 'מחירי מדף מהרשתות. ' + NOTE_TAIL}
          </p>
        )}
      </div>
    </details>
  );
}

function ChainCard({ row, target, file, cost, chainName, pickable, onPick }: { row: ChainRow | undefined; target: Target; file: FileState | undefined; cost: StoreCost | null; chainName: string; pickable: boolean; onPick: (chain: string, id: string) => void }) {
  const { store } = target;
  const cheapest = row?.cheapest === true;
  return (
    <li className={`flex min-w-0 flex-col gap-2 rounded-xl border p-3 ${cheapest ? 'border-2 border-olive bg-olive-soft' : 'border-line bg-paper'}`} data-testid="price-chain" data-chain={store.chain}>
      <h3 className="flex min-w-0 flex-wrap items-center gap-2 text-lg font-bold">
        <span className="min-w-0 break-words">{chainName}</span>
        {cheapest && (
          <span className="rounded-full border border-olive px-2 text-sm font-bold text-olive" data-testid="price-cheapest">
            הכי זולה
          </span>
        )}
      </h3>
      <p className="min-w-0 break-words text-ink-muted">
        סניף: <bdi>{store.name}</bdi>, <bdi>{store.city}</bdi>
        {target.km !== null && <> · <bdi>{target.km < 10 ? target.km.toFixed(1) : Math.round(target.km)}</bdi> ק״מ</>}
      </p>
      {pickable && target.choices.length > 1 && (
        <div className="max-w-xs">
          <SelectField label={`סניף ב${chainName}`} value={store.id} onChange={(e) => onPick(store.chain, e.target.value)}>
            {target.choices.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </SelectField>
        </div>
      )}
      {file === 'loading' || file === undefined ? (
        <p role="status" className="text-ink-muted">
          טוענים…
        </p>
      ) : !cost ? (
        <p data-testid="price-chain-empty">{NO_DATA} בסניף הזה.</p>
      ) : (
        <>
          <p className="text-2xl font-black" data-testid="price-total">
            <bdi>{formatIls(cost.totalAgorot)}</bdi>
          </p>
          <p data-testid="price-found">
            נמצאו <bdi>{cost.found}</bdi> מתוך <bdi>{cost.wanted}</bdi>
          </p>
          {cost.found === 0 ? <p className="text-ink-muted">אף פריט מהרשימה לא נמצא בסניף הזה.</p> : row && !row.comparable && <p className="text-sm text-ink-muted">נמצאו פחות פריטים מברשת אחרת, ולכן הסכום לא להשוואה.</p>}
          <PerItem lines={cost.lines} missing={cost.missing.map((m) => m.name)} />
        </>
      )}
    </li>
  );
}

function PerItem({ lines, missing }: { lines: CostLine[]; missing: string[] }) {
  const priced = lines.filter((l) => l.status === 'priced');
  return (
    <details className="min-w-0">
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-accent-strong">מחיר לכל פריט</summary>
      <div className="flex min-w-0 flex-col gap-2 pb-1">
        {priced.length > 0 && (
          <table className="w-full min-w-0 border-collapse text-start">
            <caption className="sr-only">מחיר לכל פריט בסניף</caption>
            <thead className="sr-only">
              <tr>
                <th scope="col">פריט</th>
                <th scope="col">מחיר</th>
              </tr>
            </thead>
            <tbody>
              {priced.map((l) => (
                <tr key={l.itemId} className="border-b border-line align-top last:border-b-0">
                  <th scope="row" className="min-w-0 py-1 pe-2 text-start font-normal break-words">
                    <span className="font-semibold">{l.name}</span>
                    <span className="block text-sm text-ink-muted break-words">
                      <bdi>{l.product}</bdi>
                      {l.packs !== null && ` · ${packsText(l.packs)}`}
                      {l.estimated && ' · לפי משקל ממוצע, הערכה'}
                    </span>
                  </th>
                  <td className="py-1 text-end font-semibold whitespace-nowrap">
                    <bdi>{formatIls(l.agorot)}</bdi>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {missing.length > 0 && (
          <div data-testid="price-missing">
            <p className="font-semibold">ללא מחיר ({missing.length})</p>
            <ul className="list-disc ps-5 text-ink-muted">
              {missing.map((name, i) => (
                <li key={`${name}-${i}`} className="break-words">
                  {name}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}
