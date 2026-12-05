import { describe, expect, it } from 'vitest';
import { EMAIL_PLACEHOLDER, PHONE_PLACEHOLDER, stripPersonalData } from './privacy';

describe('stripPersonalData', () => {
  it('removes emails, Hebrew text around them stays', () => {
    const s = 'למתכון המלא כתבו לי: savta.rivka+recipes@gmail.com ותקבלו גם את העוגה';
    expect(stripPersonalData(s)).toBe(`למתכון המלא כתבו לי: ${EMAIL_PLACEHOLDER} ותקבלו גם את העוגה`);
  });
  it('removes Israeli and international phone numbers in common shapes', () => {
    for (const phone of ['054-1234567', '054 123 4567', '+972-54-123-4567', '+972541234567', '03-6123456', '(212) 555-0199', '0044 20 7946 0958']) {
      expect(stripPersonalData(`להזמנות: ${phone} תודה`)).toBe(`להזמנות: ${PHONE_PLACEHOLDER} תודה`);
    }
  });
  it('keeps quantities, temperatures, ranges, times and years', () => {
    const s = '2 כוסות קמח (280 גרם), 1/2 כפית מלח, אופים ב-180-200 מעלות 35-40 דקות. 10:00-12:30. מתכון משנת 1952, 250 מ״ל';
    expect(stripPersonalData(s)).toBe(s);
  });
  it('handles empty and long input', () => {
    expect(stripPersonalData('')).toBe('');
    const long = 'קמח '.repeat(5000);
    expect(stripPersonalData(long)).toBe(long);
  });
});
