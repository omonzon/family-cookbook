import { describe, expect, it } from 'vitest';
import { SEED } from '../model/options';
import {
  ISRAELI_CUP_ML,
  TBSP_ML,
  TSP_ML,
  bestVolume,
  convertMass,
  convertVolume,
  isCountUnitKey,
  isMassKey,
  isVolumeKey,
} from './units';
import type { MassKey, VolumeKey } from './units';

const VOLUME_KEYS: VolumeKey[] = ['cup', 'tbsp', 'tsp', 'ml', 'l'];
const MASS_KEYS: MassKey[] = ['g', 'kg'];

describe('constants', () => {
  it('uses the Israeli kitchen measures', () => {
    expect(ISRAELI_CUP_ML).toBe(240);
    expect(TBSP_ML).toBe(15);
    expect(TSP_ML).toBe(5);
  });
});

describe('convertVolume', () => {
  it('converts between kitchen measures', () => {
    expect(convertVolume(1, 'cup', 'ml')).toBe(240);
    expect(convertVolume(3, 'tbsp', 'tsp')).toBe(9);
    expect(convertVolume(2, 'cup', 'tbsp')).toBe(32);
    expect(convertVolume(1, 'l', 'cup')).toBeCloseTo(1000 / 240, 10);
    expect(convertVolume(250, 'ml', 'l')).toBe(0.25);
  });

  it('is the identity for the same key', () => {
    for (const k of VOLUME_KEYS) expect(convertVolume(3.7, k, k)).toBeCloseTo(3.7, 10);
  });

  it('round-trips between every pair of keys', () => {
    for (const a of VOLUME_KEYS) {
      for (const b of VOLUME_KEYS) {
        expect(convertVolume(convertVolume(2.5, a, b), b, a)).toBeCloseTo(2.5, 9);
      }
    }
  });

  it('handles zero, negative, NaN and huge values without throwing', () => {
    expect(convertVolume(0, 'cup', 'ml')).toBe(0);
    expect(convertVolume(-1, 'cup', 'ml')).toBe(-240);
    expect(convertVolume(Number.NaN, 'cup', 'ml')).toBeNaN();
    expect(convertVolume(Number.POSITIVE_INFINITY, 'cup', 'ml')).toBe(Number.POSITIVE_INFINITY);
    expect(convertVolume(1e300, 'cup', 'ml')).toBeCloseTo(2.4e302, -290);
  });
});

describe('convertMass', () => {
  it('converts grams and kilograms', () => {
    expect(convertMass(1, 'kg', 'g')).toBe(1000);
    expect(convertMass(250, 'g', 'kg')).toBe(0.25);
    expect(convertMass(500, 'g', 'g')).toBe(500);
  });

  it('handles zero, negative and NaN', () => {
    expect(convertMass(0, 'kg', 'g')).toBe(0);
    expect(convertMass(-2, 'kg', 'g')).toBe(-2000);
    expect(convertMass(Number.NaN, 'g', 'kg')).toBeNaN();
  });
});

describe('isVolumeKey and isMassKey', () => {
  it('recognise their own keys', () => {
    for (const k of VOLUME_KEYS) {
      expect(isVolumeKey(k)).toBe(true);
      expect(isMassKey(k)).toBe(false);
    }
    for (const k of MASS_KEYS) {
      expect(isMassKey(k)).toBe(true);
      expect(isVolumeKey(k)).toBe(false);
    }
  });

  it('the plain-count unit is recognised by systemKey only', () => {
    expect(isCountUnitKey('piece')).toBe(true);
    for (const k of ['', 'יחידה', 'pieces', 'cup', null, undefined]) expect(isCountUnitKey(k)).toBe(false);
  });

  it('reject everything else', () => {
    for (const k of ['', 'piece', 'pinch', 'כוס', 'CUP', 'constructor', '__proto__', 'toString']) {
      expect(isVolumeKey(k)).toBe(false);
      expect(isMassKey(k)).toBe(false);
    }
  });

  it('classify every seeded unit systemKey consistently', () => {
    const keys = SEED.unit.map((u) => u.systemKey).filter((k): k is string => typeof k === 'string');
    expect(keys.length).toBeGreaterThan(10);
    for (const k of ['cup', 'tbsp', 'tsp', 'ml', 'l']) {
      expect(keys).toContain(k);
      expect(isVolumeKey(k)).toBe(true);
    }
    for (const k of ['g', 'kg']) {
      expect(keys).toContain(k);
      expect(isMassKey(k)).toBe(true);
    }
    for (const k of ['piece', 'pinch', 'clove', 'bunch', 'slice', 'package', 'can', 'to-taste']) {
      expect(keys).toContain(k);
      expect(isVolumeKey(k)).toBe(false);
      expect(isMassKey(k)).toBe(false);
    }
  });
});

describe('bestVolume', () => {
  it('picks cups for whole and common fractional cups', () => {
    expect(bestVolume(720)).toEqual({ value: 3, key: 'cup' });
    expect(bestVolume(240)).toEqual({ value: 1, key: 'cup' });
    expect(bestVolume(120)).toEqual({ value: 0.5, key: 'cup' });
    expect(bestVolume(60)).toEqual({ value: 0.25, key: 'cup' });
    expect(bestVolume(180)).toEqual({ value: 0.75, key: 'cup' });
    expect(bestVolume(960)).toEqual({ value: 4, key: 'cup' });
    expect(bestVolume(80).key).toBe('cup');
    expect(bestVolume(80).value).toBeCloseTo(1 / 3, 10);
  });

  it('picks tablespoons', () => {
    expect(bestVolume(45)).toEqual({ value: 3, key: 'tbsp' });
    expect(bestVolume(15)).toEqual({ value: 1, key: 'tbsp' });
    expect(bestVolume(30)).toEqual({ value: 2, key: 'tbsp' });
    expect(bestVolume(22.5)).toEqual({ value: 1.5, key: 'tbsp' });
    expect(bestVolume(90)).toEqual({ value: 6, key: 'tbsp' });
    expect(bestVolume(105)).toEqual({ value: 7, key: 'tbsp' });
  });

  it('picks teaspoons', () => {
    expect(bestVolume(7.5)).toEqual({ value: 1.5, key: 'tsp' });
    expect(bestVolume(5)).toEqual({ value: 1, key: 'tsp' });
    expect(bestVolume(2.5)).toEqual({ value: 0.5, key: 'tsp' });
    expect(bestVolume(1.25)).toEqual({ value: 0.25, key: 'tsp' });
    expect(bestVolume(20)).toEqual({ value: 4, key: 'tsp' });
    expect(bestVolume(25)).toEqual({ value: 5, key: 'tsp' });
  });

  it('switches to litres from 1000 ml', () => {
    expect(bestVolume(1000)).toEqual({ value: 1, key: 'l' });
    expect(bestVolume(1500)).toEqual({ value: 1.5, key: 'l' });
    expect(bestVolume(1e9)).toEqual({ value: 1e6, key: 'l' });
  });

  it('falls back to ml when no kitchen measure fits', () => {
    expect(bestVolume(100)).toEqual({ value: 100, key: 'ml' });
    expect(bestVolume(500)).toEqual({ value: 500, key: 'ml' });
    expect(bestVolume(250)).toEqual({ value: 250, key: 'ml' });
    expect(bestVolume(3)).toEqual({ value: 3, key: 'ml' });
    expect(bestVolume(1)).toEqual({ value: 1, key: 'ml' });
  });

  it('snaps near-misses such as an American half cup', () => {
    const r = bestVolume(118.3);
    expect(r.key).toBe('cup');
    expect(r.value).toBeCloseTo(0.4929, 3);
    expect(bestVolume(959).key).toBe('cup');
  });

  it('handles zero, negative and NaN as plain ml', () => {
    expect(bestVolume(0)).toEqual({ value: 0, key: 'ml' });
    expect(bestVolume(-5)).toEqual({ value: -5, key: 'ml' });
    const nan = bestVolume(Number.NaN);
    expect(nan.key).toBe('ml');
    expect(nan.value).toBeNaN();
    expect(bestVolume(Number.POSITIVE_INFINITY).key).toBe('ml');
  });

  it('always returns a value that converts back to the input', () => {
    for (const ml of [1.25, 2.5, 7.5, 15, 22.5, 45, 60, 80, 100, 120, 240, 360, 720, 1000, 2500]) {
      const { value, key } = bestVolume(ml);
      expect(convertVolume(value, key, 'ml')).toBeCloseTo(ml, 9);
    }
  });
});
