import { beforeEach, describe, expect, it } from 'vitest';
import { TEXT_SIZES, TEXT_SIZE_STORAGE_KEY, applyTextSize, loadTextSize, saveTextSize, stepTextSize } from './textSize';

describe('text size preference', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.style.fontSize = '';
  });

  it('has five steps from 87.5% to 150%', () => {
    expect(TEXT_SIZES).toEqual([87.5, 100, 112.5, 125, 150]);
  });

  it('defaults to 100', () => {
    expect(loadTextSize()).toBe(100);
  });

  it('round-trips and rejects values that are not a step', () => {
    saveTextSize(150);
    expect(localStorage.getItem(TEXT_SIZE_STORAGE_KEY)).toBe('150');
    expect(loadTextSize()).toBe(150);
    localStorage.setItem(TEXT_SIZE_STORAGE_KEY, '130');
    expect(loadTextSize()).toBe(100);
    localStorage.setItem(TEXT_SIZE_STORAGE_KEY, '');
    expect(loadTextSize()).toBe(100);
  });

  it('steps up and down and clamps at the ends', () => {
    expect(stepTextSize(100, 1)).toBe(112.5);
    expect(stepTextSize(100, -1)).toBe(87.5);
    expect(stepTextSize(87.5, -1)).toBe(87.5);
    expect(stepTextSize(150, 1)).toBe(150);
  });

  it('sets the root font-size as a percentage', () => {
    applyTextSize(150);
    expect(document.documentElement.style.fontSize).toBe('150%');
  });
});
