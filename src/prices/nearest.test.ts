import { describe, expect, it } from 'vitest';
import { parseStoresFile, type Store } from './contract';
import { fixtureStoresFile } from './fixtures';
import { citiesOf, haversineKm, nearestPerChain, storesInCity } from './nearest';

const STORES: Store[] = parseStoresFile(fixtureStoresFile())?.stores ?? [];
const TEL_AVIV = { lat: 32.0853, lng: 34.7818 };
const JERUSALEM = { lat: 31.7683, lng: 35.2137 };

describe('haversineKm', () => {
  it('Tel Aviv to Jerusalem is about 54 km, and zero to itself', () => {
    expect(haversineKm(TEL_AVIV, JERUSALEM)).toBeGreaterThan(52);
    expect(haversineKm(TEL_AVIV, JERUSALEM)).toBeLessThan(56);
    expect(haversineKm(TEL_AVIV, TEL_AVIV)).toBe(0);
    expect(haversineKm(TEL_AVIV, JERUSALEM)).toBeCloseTo(haversineKm(JERUSALEM, TEL_AVIV), 9);
  });
  it('handles the date line and the poles without NaN', () => {
    expect(haversineKm({ lat: 0, lng: 179.9 }, { lat: 0, lng: -179.9 })).toBeLessThan(30);
    expect(Number.isFinite(haversineKm({ lat: 90, lng: 0 }, { lat: -90, lng: 0 }))).toBe(true);
  });
});

describe('nearestPerChain', () => {
  it('one store per chain, the nearest, nearest chain first; a store without coordinates is never picked', () => {
    const r = nearestPerChain(STORES, TEL_AVIV);
    expect(r.map((x) => `${x.store.chain}/${x.store.id}`)).toEqual(['victory/17', 'ramilevi/031', 'shufersal/001']);
    expect(r.every((x) => x.km >= 0)).toBe(true);
    expect(r.some((x) => x.store.id === '205')).toBe(false);
  });
  it('from Jerusalem the Jerusalem store is nearest for Rami Levy, and Haifa-only chains still answer', () => {
    const r = nearestPerChain(STORES, JERUSALEM);
    expect(r.find((x) => x.store.chain === 'ramilevi')?.store.id).toBe('078');
    expect(r.find((x) => x.store.chain === 'shufersal')?.store.id).toBe('001');
  });
  it('a chain whose stores all lack coordinates is absent, and bad positions give nothing', () => {
    expect(nearestPerChain(STORES.filter((s) => s.chain !== 'victory' || s.id === '205'), TEL_AVIV).some((x) => x.store.chain === 'victory')).toBe(false);
    expect(nearestPerChain(STORES, { lat: Number.NaN, lng: 34 })).toEqual([]);
    expect(nearestPerChain(STORES, { lat: 95, lng: 34 })).toEqual([]);
    expect(nearestPerChain([], TEL_AVIV)).toEqual([]);
  });
});

describe('cities', () => {
  it('lists each city once in Hebrew order, including the one reachable only by its city', () => {
    expect(citiesOf(STORES)).toEqual(['חיפה', 'ירושלים', 'תל אביב']);
  });
  it('stores in a city: all chains, the one without coordinates too', () => {
    expect(storesInCity(STORES, 'חיפה').map((s) => `${s.chain}/${s.id}`)).toEqual(['shufersal/412', 'victory/205']);
    expect(storesInCity(STORES, 'אילת')).toEqual([]);
  });
});
