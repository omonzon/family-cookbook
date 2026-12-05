import { expect, type Page } from '@playwright/test';

// UX A2: "עריכה", "עריכת עמוד" and "מחיקה" on the recipe page live in one overflow menu.
// Every spec that used to click them directly goes through this one helper.

export const RECIPE_MENU = 'פעולות נוספות';
export type RecipeAction = 'עריכה' | 'עריכת עמוד' | 'הוספה לתכנון השבועי' | 'מחיקה';

/** Opens the recipe page's overflow menu (no-op when it is open already). */
export async function openRecipeMenu(page: Page): Promise<void> {
  const trigger = page.getByRole('button', { name: RECIPE_MENU });
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click();
  await expect(page.getByRole('menu', { name: RECIPE_MENU })).toBeVisible();
}

/** Opens the menu and chooses an entry. */
export async function recipeAction(page: Page, action: RecipeAction): Promise<void> {
  await openRecipeMenu(page);
  await page.getByRole('menuitem', { name: action, exact: true }).click();
}
