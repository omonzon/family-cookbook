import { linkIn } from '../model/reelUrl';

/**
 * UX A4: the shared value to start importing at once, or null when it should only pre-fill the
 * field (plain text, a long recipe text, no usable http(s) link). The decision uses the same
 * `linkIn` the "ייבוא" button uses, so the two never disagree. Kept out of share.ts, which the
 * start-up code imports: this pulls in the link parser, which only the import page needs.
 */
export function linkToImport(shared: string | null): string | null {
  const t = shared?.trim() ?? '';
  return t && linkIn(t) ? t : null;
}
