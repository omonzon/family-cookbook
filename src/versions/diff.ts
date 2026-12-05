import { formatQty } from '../demo/format';
import type { OptionItem } from '../model/options';
import { contentOf, type Recipe, type RecipeContent } from '../model/recipe';

// Recipe versions (Phase 7 item 1): which recipes form a version group, and a side-by-side diff of
// their ingredients and steps. Pure: no Firestore, no DOM.

export interface DiffRow {
  kind: 'same' | 'changed' | 'removed' | 'added';
  left: string | null;
  right: string | null;
}

const key = (s: string) => s.trim().replace(/\s+/g, ' ');

/**
 * Longest-common-subsequence diff, as rows for a two-column table. A run of removed lines next to
 * a run of added lines is paired up into "changed" rows (the usual "this line became that one").
 */
export function diffLines(left: readonly string[], right: readonly string[]): DiffRow[] {
  const a = left.map(key);
  const b = right.map(key);
  const n = a.length;
  const m = b.length;
  // lcs(i, j) = LCS length of a[i..] and b[j..]; at most 100 × 100 lines per recipe.
  const table = new Int32Array((n + 1) * (m + 1));
  const lcs = (i: number, j: number) => table[i * (m + 1) + j] ?? 0;
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i * (m + 1) + j] = a[i] === b[j] ? lcs(i + 1, j + 1) + 1 : Math.max(lcs(i + 1, j), lcs(i, j + 1));
    }
  }
  const rows: DiffRow[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  const flush = () => {
    const pairs = Math.min(removed.length, added.length);
    for (let k = 0; k < pairs; k++) rows.push({ kind: 'changed', left: removed[k] ?? '', right: added[k] ?? '' });
    for (const l of removed.slice(pairs)) rows.push({ kind: 'removed', left: l, right: null });
    for (const r of added.slice(pairs)) rows.push({ kind: 'added', left: null, right: r });
    removed = [];
    added = [];
  };
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    const x = a[i] ?? '';
    const y = b[j] ?? '';
    if (i < n && j < m && x === y) {
      flush();
      rows.push({ kind: 'same', left: x, right: y });
      i++;
      j++;
    } else if (j < m && (i >= n || lcs(i, j + 1) >= lcs(i + 1, j))) {
      added.push(y);
      j++;
    } else {
      removed.push(x);
      i++;
    }
  }
  flush();
  return rows;
}

/** "1½ כוס קמח (מנופה)", with "title:" lines for titled groups. */
export function ingredientLines(r: Pick<RecipeContent, 'ingredientGroups'>, units: readonly OptionItem[]): string[] {
  const lines: string[] = [];
  for (const g of r.ingredientGroups) {
    if (g.title.trim()) lines.push(`${g.title.trim()}:`);
    for (const i of g.items) {
      const unit = i.unitId ? (units.find((u) => u.id === i.unitId)?.label ?? '') : '';
      const main = [formatQty(i.qty), unit, i.name.trim()].filter(Boolean).join(' ');
      lines.push(i.note.trim() ? `${main} (${i.note.trim()})` : main);
    }
  }
  return lines;
}

export function stepLines(r: Pick<RecipeContent, 'steps'>): string[] {
  return r.steps.map((s, idx) => `${idx + 1}. ${key(s.text)}`);
}

/**
 * The recipe's version group: its original (first) and every version of that original, without
 * the trash. Empty when there is nothing to compare (no versions, or only this one left).
 */
export function versionGroup(recipe: Recipe, all: readonly Recipe[]): Recipe[] {
  const rootId = recipe.parentRecipeId ?? recipe.id;
  const live = all.filter((r) => !r.deletedAt);
  const root = live.find((r) => r.id === rootId);
  const versions = live
    .filter((r) => r.parentRecipeId === rootId)
    .sort((x, y) => (x.createdAt?.getTime() ?? 0) - (y.createdAt?.getTime() ?? 0));
  const group = root ? [root, ...versions] : versions;
  return group.length > 1 ? group : [];
}

export const versionName = (r: Pick<Recipe, 'versionLabel' | 'title'>): string => r.versionLabel.trim() || r.title;

/** A copy for "create a version": the same content without photos (they are never shared). */
export function contentForVersion(r: Recipe): RecipeContent {
  const c = contentOf(r);
  return { ...c, coverImageId: null, originalScanIds: [], steps: c.steps.map((s) => ({ ...s, imageId: null })) };
}
