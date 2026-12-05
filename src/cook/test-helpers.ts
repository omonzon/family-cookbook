/** Test helper: indexed access that fails loudly instead of returning undefined (noUncheckedIndexedAccess). */
export function at<T>(items: readonly T[], index: number): T {
  const value = items[index];
  if (value === undefined) throw new Error(`expected an item at index ${index} (length ${items.length})`);
  return value;
}
