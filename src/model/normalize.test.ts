import { describe, expect, it } from 'vitest';
import { labelKey, normalizeText } from './normalize';

describe('normalizeText', () => {
  it('strips niqqud and maps final letters', () => {
    expect(normalizeText('עוּגַת שְׁמָרִים')).toBe('עוגת שמרימ');
    expect(normalizeText('מָרָק')).toBe(normalizeText('מרק'));
  });
  it('drops quotes and collapses punctuation and spaces', () => {
    expect(normalizeText('  ק״ג,  קמח—לבן ')).toBe('קג קמח לבנ');
    expect(normalizeText("צ'יפס")).toBe('ציפס');
  });
  it('lowercases Latin and keeps digits', () => {
    expect(normalizeText('Olive OIL 2')).toBe('olive oil 2');
  });
  it('handles empty and whitespace input', () => {
    expect(normalizeText('')).toBe('');
    expect(normalizeText('   ')).toBe('');
  });
});

describe('labelKey', () => {
  it('treats singular, plural and pointed forms as the same label', () => {
    expect(labelKey('מרקים')).toBe(labelKey('מרק'));
    expect(labelKey('מָרָק')).toBe(labelKey('מרק'));
    expect(labelKey('עוגות')).toBe(labelKey('עוגה'));
    expect(labelKey('סלטים')).toBe(labelKey('סלט'));
  });
  it('keeps different labels apart', () => {
    expect(labelKey('עוגות')).not.toBe(labelKey('עוגיות'));
    expect(labelKey('עיקריות')).not.toBe(labelKey('תוספות'));
  });
  it('does not stem very short words', () => {
    expect(labelKey('ים')).toBe('ימ');
  });
  it('is stable for very long input', () => {
    const long = 'מ'.repeat(500);
    expect(labelKey(long).length).toBeLessThanOrEqual(500);
  });
});
