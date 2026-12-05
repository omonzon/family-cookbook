import { describe, expect, it } from 'vitest';
import { GAS_MARKS, cToF, cForGasMark, fToC, gasMarkForC, ovenRound } from './temperature';

describe('fToC and cToF', () => {
  it('convert the anchor points', () => {
    expect(fToC(32)).toBe(0);
    expect(fToC(212)).toBe(100);
    expect(fToC(-40)).toBe(-40);
    expect(cToF(0)).toBe(32);
    expect(cToF(100)).toBe(212);
    expect(cToF(180)).toBe(356);
    expect(cToF(-40)).toBe(-40);
  });

  it('round-trip', () => {
    for (const c of [-18, 0, 37, 175, 230, 1000]) expect(fToC(cToF(c))).toBeCloseTo(c, 9);
  });

  it('pass NaN through and handle huge values', () => {
    expect(fToC(Number.NaN)).toBeNaN();
    expect(cToF(Number.NaN)).toBeNaN();
    expect(cToF(1e12)).toBeCloseTo(1.8e12 + 32, -2);
  });
});

describe('ovenRound', () => {
  it('rounds to the nearest 5', () => {
    expect(ovenRound(356)).toBe(355);
    expect(ovenRound(172)).toBe(170);
    expect(ovenRound(173)).toBe(175);
    expect(ovenRound(180)).toBe(180);
    expect(ovenRound(177.5)).toBe(180);
  });

  it('gives familiar oven temperatures for Fahrenheit recipes', () => {
    expect(ovenRound(fToC(350))).toBe(175);
    expect(ovenRound(fToC(375))).toBe(190);
    expect(ovenRound(fToC(400))).toBe(205);
    expect(ovenRound(fToC(425))).toBe(220);
    expect(ovenRound(fToC(450))).toBe(230);
  });

  it('gives familiar Fahrenheit values for Celsius recipes', () => {
    expect(ovenRound(cToF(180))).toBe(355);
    expect(ovenRound(cToF(200))).toBe(390);
    expect(ovenRound(cToF(220))).toBe(430);
  });

  it('handles zero, negative zero, NaN', () => {
    expect(ovenRound(0)).toBe(0);
    expect(ovenRound(-1)).toBe(0);
    expect(Object.is(ovenRound(-1), 0)).toBe(true);
    expect(ovenRound(Number.NaN)).toBeNaN();
  });
});

describe('GAS_MARKS', () => {
  it('has the 12 standard marks, increasing', () => {
    expect(GAS_MARKS).toHaveLength(12);
    expect(GAS_MARKS.map((m) => m.mark)).toEqual([0.25, 0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (let i = 1; i < GAS_MARKS.length; i++) {
      const prev = GAS_MARKS[i - 1];
      const cur = GAS_MARKS[i];
      expect(cur && prev && cur.c > prev.c).toBe(true);
      expect(cur && prev && cur.f > prev.f).toBe(true);
    }
  });

  it('uses fraction glyphs for the low marks', () => {
    expect(GAS_MARKS[0]?.label).toBe('¼');
    expect(GAS_MARKS[1]?.label).toBe('½');
    expect(GAS_MARKS[2]?.label).toBe('1');
    expect(GAS_MARKS[11]?.label).toBe('10');
  });
});

describe('gasMarkForC', () => {
  it('finds the exact marks', () => {
    expect(gasMarkForC(180)?.mark).toBe(4);
    expect(gasMarkForC(200)?.mark).toBe(6);
    expect(gasMarkForC(220)?.mark).toBe(7);
    expect(gasMarkForC(110)?.label).toBe('¼');
    expect(gasMarkForC(130)?.label).toBe('½');
    expect(gasMarkForC(260)?.mark).toBe(10);
  });

  it('picks the nearest mark, ties upwards', () => {
    expect(gasMarkForC(176.7)?.mark).toBe(4);
    expect(gasMarkForC(175)?.mark).toBe(4);
    expect(gasMarkForC(172)?.mark).toBe(3);
    expect(gasMarkForC(205)?.mark).toBe(6);
  });

  it('returns null outside a sensible oven range', () => {
    expect(gasMarkForC(50)).toBeNull();
    expect(gasMarkForC(0)).toBeNull();
    expect(gasMarkForC(-20)).toBeNull();
    expect(gasMarkForC(400)).toBeNull();
    expect(gasMarkForC(Number.NaN)).toBeNull();
    expect(gasMarkForC(Number.POSITIVE_INFINITY)).toBeNull();
  });
});

describe('cForGasMark', () => {
  it('maps marks to Celsius', () => {
    expect(cForGasMark(4)).toBe(180);
    expect(cForGasMark(0.25)).toBe(110);
    expect(cForGasMark(0.5)).toBe(130);
    expect(cForGasMark(10)).toBe(260);
  });

  it('returns null for marks that do not exist', () => {
    expect(cForGasMark(0)).toBeNull();
    expect(cForGasMark(3.5)).toBeNull();
    expect(cForGasMark(11)).toBeNull();
    expect(cForGasMark(-1)).toBeNull();
    expect(cForGasMark(Number.NaN)).toBeNull();
  });
});
