import { BULK_FIELDS, type BulkField } from '../model/bulkSchema';
import type { BulkProposalItem } from './bulkRunner';

// What the review of "עדכון כל המתכונים" has ticked: recipe id → the ticked fields. Pure.

export type BulkSelection = Record<string, BulkField[]>;

/** The fields of a proposal, in the app's field order. */
export const fieldsOf = (p: BulkProposalItem): BulkField[] => BULK_FIELDS.filter((f) => Object.hasOwn(p.changes, f));

/** Everything ticked (the review's default). */
export function allSelected(proposals: readonly BulkProposalItem[]): BulkSelection {
  return Object.fromEntries(proposals.map((p) => [p.recipeId, fieldsOf(p)]));
}

/** Nothing ticked. */
export function noneSelected(proposals: readonly BulkProposalItem[]): BulkSelection {
  return Object.fromEntries(proposals.map((p) => [p.recipeId, []]));
}

/** How many recipes have at least one ticked field. */
export const selectedCount = (s: BulkSelection): number => Object.values(s).filter((f) => f.length > 0).length;
