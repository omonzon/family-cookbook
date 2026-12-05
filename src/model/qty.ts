import { formatQty } from '../demo/format';
import { LIMITS } from './recipe';

const VULGAR: Record<string, number> = { '¼': 1 / 4, '½': 1 / 2, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 1 / 8 };

/**
 * Parses a typed quantity: "2", "1.5", "1,5", "½", "1½", "1 1/2", "3/4".
 * Returns null for empty input and undefined when it can't be read.
 */
export function parseQty(raw: string): number | null | undefined {
  const s = raw.trim().replace(',', '.');
  if (!s) return null;
  const m = /^(\d+(?:\.\d+)?)?\s*(?:([¼½¾⅓⅔⅛])|(\d+)\/(\d+))?$/.exec(s);
  if (!m || (!m[1] && !m[2] && !m[3])) return undefined;
  if (m[1]?.includes('.') && (m[2] || m[3])) return undefined;
  let v = m[1] ? Number(m[1]) : 0;
  if (m[2]) v += VULGAR[m[2]] ?? 0;
  if (m[3] && m[4]) {
    const den = Number(m[4]);
    if (den === 0) return undefined;
    v += Number(m[3]) / den;
  }
  return Number.isFinite(v) && v <= LIMITS.qty ? v : undefined;
}

export const qtyToText = (q: number | null): string => formatQty(q);
