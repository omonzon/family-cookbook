import { describe, expect, it } from 'vitest';
import { INGREDIENTS } from './ingredients';
import { normalizeText } from './normalize';

describe('INGREDIENTS dictionary', () => {
  it('has at least 140 entries', () => {
    expect(INGREDIENTS.length).toBeGreaterThanOrEqual(140);
  });

  it('has unique kebab-case ids', () => {
    const ids = INGREDIENTS.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
  });

  it('gives every entry at least one non-blank Hebrew form', () => {
    for (const e of INGREDIENTS) {
      expect(e.he.length, e.id).toBeGreaterThanOrEqual(1);
      for (const f of e.he) {
        expect(normalizeText(f), `${e.id}: "${f}"`).not.toBe('');
        expect(f, `${e.id}: "${f}"`).toMatch(/[א-ת]/);
      }
    }
  });

  it('gives every entry at least one English form', () => {
    for (const e of INGREDIENTS) {
      expect(e.en.length, e.id).toBeGreaterThanOrEqual(1);
      for (const f of e.en) expect(normalizeText(f), `${e.id}: "${f}"`).not.toBe('');
    }
  });

  it('never maps one normalised form to two entries with different animal classes', () => {
    const seen = new Map<string, { id: string; animal: string }>();
    for (const e of INGREDIENTS) {
      for (const f of [...e.he, ...e.en]) {
        const key = normalizeText(f);
        const prev = seen.get(key);
        if (prev && prev.id !== e.id) {
          expect(prev.animal, `"${f}" in ${prev.id} and ${e.id}`).toBe(e.animal);
        }
        seen.set(key, { id: e.id, animal: e.animal });
      }
    }
  });

  it('uses only known animal classes and covers every class', () => {
    const allowed = ['none', 'dairy', 'egg', 'meat', 'fish', 'honey'];
    for (const e of INGREDIENTS) expect(allowed).toContain(e.animal);
    for (const a of allowed) expect(INGREDIENTS.some((e) => e.animal === a), a).toBe(true);
  });

  it('classifies the tricky look-alikes as plant-based', () => {
    const animalOf = (id: string) => INGREDIENTS.find((e) => e.id === id)?.animal;
    expect(animalOf('coconut-milk')).toBe('none');
    expect(animalOf('peanut-butter')).toBe('none');
    expect(animalOf('margarine')).toBe('none');
    expect(animalOf('soy-milk')).toBe('none');
    expect(animalOf('silan')).toBe('none');
    expect(animalOf('tahini')).toBe('none');
    expect(animalOf('gelatin')).toBe('meat');
    expect(animalOf('honey')).toBe('honey');
  });
});
