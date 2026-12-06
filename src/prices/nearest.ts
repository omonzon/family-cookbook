import type { Store } from './contract';

// Which store of each chain is nearest, from the coordinates in stores.json. Pure; the person's position
// lives only in the caller's memory. A store without coordinates is never "nearest": it is reachable
// only through its city.

export interface Position {
  lat: number;
  lng: number;
}

const EARTH_KM = 6371;
const rad = (deg: number) => (deg * Math.PI) / 180;

/** Great-circle distance in kilometres. */
export function haversineKm(a: Position, b: Position): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

export interface Nearest {
  store: Store;
  km: number;
}

/** The nearest located store of every chain that has one, nearest chain first. A bad position gives []. */
export function nearestPerChain(stores: readonly Store[], pos: Position): Nearest[] {
  if (!Number.isFinite(pos.lat) || !Number.isFinite(pos.lng) || Math.abs(pos.lat) > 90 || Math.abs(pos.lng) > 180) return [];
  const best = new Map<string, Nearest>();
  for (const store of stores) {
    if (store.lat === null || store.lng === null) continue;
    const km = haversineKm(pos, { lat: store.lat, lng: store.lng });
    const have = best.get(store.chain);
    if (!have || km < have.km) best.set(store.chain, { store, km });
  }
  return [...best.values()].sort((a, b) => a.km - b.km);
}

const he = (a: string, b: string) => a.localeCompare(b, 'he');

/** Every city that has a store, in Hebrew order. */
export function citiesOf(stores: readonly Store[]): string[] {
  return [...new Set(stores.map((s) => s.city))].sort(he);
}

/** The stores in a city, by chain and then name. */
export function storesInCity(stores: readonly Store[], city: string): Store[] {
  return stores.filter((s) => s.city === city).sort((a, b) => he(a.chain, b.chain) || he(a.name, b.name));
}
