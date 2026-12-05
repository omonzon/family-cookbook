import { describe, expect, it } from 'vitest';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ILLUSTRATIONS } from './illustrations';

const EXPECTED_IDS = [
  'challah',
  'olive-branch',
  'lemon',
  'pomegranate',
  'wheat',
  'teapot',
  'rolling-pin',
  'whisk',
  'pot',
  'cutlery',
  'layer-cake',
  'cupcake',
  'pita',
  'tomato',
  'garlic',
  'chili',
  'apple-honey',
  'shabbat-candles',
  'herb-sprig',
  'coffee-cup',
];

const markupOf = (body: ReactNode): string =>
  renderToStaticMarkup(<svg viewBox="0 0 64 64">{body}</svg>);

const numbersIn = (s: string): number[] => (s.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);

describe('ILLUSTRATIONS', () => {
  it('has the 20 expected items in order', () => {
    expect(ILLUSTRATIONS).toHaveLength(20);
    expect(ILLUSTRATIONS.map((i) => i.id)).toEqual(EXPECTED_IDS);
  });

  it('has unique, well-formed ids', () => {
    const ids = ILLUSTRATIONS.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9-]*$/);
  });

  it('has non-empty Hebrew labels', () => {
    for (const i of ILLUSTRATIONS) {
      expect(i.label.trim()).not.toBe('');
      expect(i.label).toMatch(/^[֐-׿ ]+$/);
      expect(i.label).toMatch(/[א-ת]/);
    }
  });

  describe.each(ILLUSTRATIONS.map((i) => [i.id, i] as const))('%s', (_id, i) => {
    const markup = markupOf(i.body);

    it('renders real shapes', () => {
      expect(markup).toMatch(/<(path|circle|ellipse|rect|line|polyline|polygon)\b/);
    });

    it('has no forbidden constructs', () => {
      for (const bad of ['#', 'rgb', 'hsl', 'style=', '<text', 'id=', 'url(', '<image', 'href']) {
        expect(markup, bad).not.toContain(bad);
      }
    });

    it('uses only currentColor or none for fill and stroke', () => {
      const values = [...markup.matchAll(/\s(?:fill|stroke)="([^"]*)"/g)].map((m) => m[1]);
      expect(values.length).toBeGreaterThan(0);
      for (const v of values) expect(['currentColor', 'none']).toContain(v);
    });

    it('keeps soft fills at or below 0.35 opacity', () => {
      for (const m of markup.matchAll(/\sfill-opacity="([^"]*)"/g)) {
        expect(Number(m[1])).toBeLessThanOrEqual(0.35);
      }
    });

    it('keeps every coordinate inside the 64x64 box', () => {
      const nums: number[] = [];
      for (const m of markup.matchAll(/\sd="([^"]*)"/g)) nums.push(...numbersIn(m[1] ?? ''));
      for (const m of markup.matchAll(/\s(?:cx|cy|x|y|x1|x2|y1|y2)="([^"]*)"/g)) {
        nums.push(...numbersIn(m[1] ?? ''));
      }
      expect(nums.length).toBeGreaterThan(0);
      for (const v of nums) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(64);
      }
    });
  });
});
