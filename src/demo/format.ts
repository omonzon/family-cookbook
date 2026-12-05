const FRACTIONS: [number, string][] = [
  [1 / 4, '¼'],
  [1 / 3, '⅓'],
  [1 / 2, '½'],
  [2 / 3, '⅔'],
  [3 / 4, '¾'],
];

export function formatQty(qty: number | null): string {
  if (qty === null) return '';
  const whole = Math.floor(qty);
  const frac = qty - whole;
  if (frac < 0.01) return String(whole);
  const match = FRACTIONS.find(([v]) => Math.abs(v - frac) < 0.01);
  if (match) return `${whole || ''}${match[1]}`;
  return String(Math.round(qty * 10) / 10);
}

export function formatMinutes(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  const mins = m ? `${m} דק׳` : '';
  if (!h) return mins;
  const hours = h === 1 ? 'שעה' : `${h} שע׳`;
  return m ? `${hours} ו-${mins}` : hours;
}
