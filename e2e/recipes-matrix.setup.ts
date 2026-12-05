import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test as setup, expect, type Page } from '@playwright/test';
import { adminFamilyIdOf, adminGet, adminListOptions, adminMerge, adminSet, seedCreators, signIn } from './support/emulator';

// Signs one owner in, creates a family through the UI (so option lists are seeded the real way),
// then writes the extreme fixture with admin privileges: a 200-char mixed-bidi title, 100
// ingredients, 60 steps, a 40-char category label, and a trashed copy.
export const MATRIX_DIR = path.resolve('test-results/.matrix');
export const MATRIX_STATE = path.join(MATRIX_DIR, 'state.json');
export const MATRIX_IDS = path.join(MATRIX_DIR, 'ids.json');
const EMAIL = 'matrix.savta@example.com';

const mixed = 'עוגת שוקולד Brownie 3.0 של סבתא (גרסה "Deluxe" 2026) — עם אגוזי מלך, 70% קקאו וקצת love ';
export const LONG_TITLE = mixed.repeat(4).slice(0, 200);
const LONG_LABEL = 'מאפים מיוחדים ל-Rosh Hashana 5787 בבית'.slice(0, 40);

function rid(n: number): string {
  return `x${String(n).padStart(11, '0')}`;
}

export const THEMES = ['light', 'dark'] as const;
export const TEXT_SIZES = [87.5, 100, 150] as const;
export const statePath = (theme: string, size: number) => path.join(MATRIX_DIR, `state-${theme}-${size}.json`);

async function uidOf(page: Page): Promise<string> {
  return page.evaluate(() => {
    const req = indexedDB.open('firebaseLocalStorageDb');
    return new Promise<string>((resolve) => {
      req.onsuccess = () => {
        const tx = req.result.transaction('firebaseLocalStorage', 'readonly');
        const all = tx.objectStore('firebaseLocalStorage').getAll();
        all.onsuccess = () => resolve((all.result as { value?: { uid?: string } }[]).find((r) => r.value?.uid)?.value?.uid ?? '');
      };
    });
  });
}

setup('sign in, create the family and seed the extreme recipe', async ({ page, browser }) => {
  setup.setTimeout(180_000);
  await seedCreators([EMAIL]);
  await signIn(page, EMAIL);
  await page.getByLabel('שם המשפחה').fill('משפחת בדיקות-הקצה עם שם ארוך מאוד, Family QA');
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('משפחת בדיקות-הקצה');
  const familyId = await adminFamilyIdOf(EMAIL);
  const uid = await uidOf(page);
  expect(uid).not.toBe('');

  const course = await adminListOptions(familyId, 'course');
  const occasion = await adminListOptions(familyId, 'occasion');
  const diet = await adminListOptions(familyId, 'diet');
  // The list comes back by document id, and the ids are random per run: sort by the seeded system
  // key so every run gives each ingredient the same unit (the nutrition card in the screenshot
  // baselines depends on it).
  const unit = (await adminListOptions(familyId, 'unit')).sort((a, b) => String(a.systemKey ?? '').localeCompare(String(b.systemKey ?? '')));
  const longLabelId = 'oLongLabel0000000001';
  await adminSet(`families/${familyId}/options/course/items/${longLabelId}`, {
    label: LONG_LABEL, normLabel: LONG_LABEL, order: 99_000, systemKey: null, archived: false, schemaVersion: 1,
  });

  const names = ['קֶמַח', 'סוכר', 'Butter', 'ביצים', 'שוקולד מריר 70%', 'אגוזי מלך קצוצים דק מאוד מאוד', 'Vanilla extract (Madagascar)', 'מלח'];
  const groups = Array.from({ length: 4 }, (_, g) => ({
    id: `g${g}aaaaaaaaaa`,
    title: ['לבצק', 'למילוי', 'לציפוי Ganache', 'לקישוט'][g],
    items: Array.from({ length: 25 }, (_, i) => ({
      id: `i${g}${String(i).padStart(10, '0')}`,
      qty: [1.5, 2, 0.25, 100, null][i % 5] ?? null,
      unitId: unit[i % unit.length]?.id ?? null,
      name: `${names[i % names.length]} ${i + 1}`,
      note: i % 3 === 0 ? 'בטמפרטורת החדר, at room temperature' : '',
    })),
  }));
  const steps = Array.from({ length: 60 }, (_, i) => ({
    id: `s${String(i).padStart(11, '0')}`,
    text: `שלב ${i + 1}: מערבבים את ה-Butter עם 1½ כוסות סוכר ו-2 ביצים במשך 3 דקות, עד שהתערובת בהירה ואוורירית. ${'א'.repeat(i % 7 === 0 ? 300 : 0)}`,
    timerSec: i % 4 === 0 ? 180 : null,
    imageId: null,
  }));
  const now = new Date();
  const recipe = (extra: Record<string, unknown>) => ({
    title: LONG_TITLE,
    story: `${'סיפור ארוך עם English words ומספרים 1948–2026. '.repeat(40)}`.trim(),
    fromPerson: 'סבתא רוחמה בת-שבע מירושלים (Grandma Ruth)',
    servings: 24,
    prepMin: 95,
    cookMin: 600,
    kashrut: 'dairy',
    ingredientGroups: groups,
    steps,
    dietIds: diet.filter((d) => d.systemKey === 'vegetarian').map((d) => d.id),
    occasionIds: occasion.slice(0, 6).map((o) => o.id),
    courseIds: [...course.slice(0, 5).map((c) => c.id), longLabelId],
    mainIngredientIds: [],
    cuisineIds: [],
    shabbatKeepWarm: true,
    makeAhead: true,
    servedCold: true,
    passover: 'containsKitniyot',
    coverImageId: null,
    originalScanIds: [],
    source: { kind: 'manual', platform: null, url: null, urlHash: null, author: null, authorUrl: null, importedAt: null, importedBy: null, extractedFrom: [] },
    searchText: '',
    createdBy: uid,
    createdAt: now,
    updatedBy: uid,
    updatedAt: now,
    version: 1,
    schemaVersion: 2,
    deletedAt: null,
    deletedBy: null,
    ...extra,
  });
  const live = rid(1);
  const trashed = rid(2);
  await adminSet(`families/${familyId}/recipes/${live}`, recipe({}));
  await adminSet(`families/${familyId}/recipes/${trashed}`, recipe({ deletedAt: now, deletedBy: uid, version: 2 }));
  for (let i = 3; i < 9; i++) {
    await adminSet(`families/${familyId}/recipes/${rid(i)}`, recipe({ title: `${LONG_TITLE.slice(0, 40 + i * 15)}`, ingredientGroups: groups.slice(0, 1), steps: steps.slice(0, 3) }));
  }

  mkdirSync(MATRIX_DIR, { recursive: true });
  writeFileSync(MATRIX_IDS, JSON.stringify({ familyId, live, trashed }));
  await page.context().storageState({ path: MATRIX_STATE, indexedDB: true });

  // Signed in, display prefs come from the profile (users/{uid}), so each theme × size combo gets
  // its own editor in the same family with that choice stored; parallel tests never share one.
  for (const theme of THEMES) {
    for (const size of TEXT_SIZES) {
      const email = `matrix.${theme}.${String(size).replace('.', '_')}@example.com`;
      const ctx = await browser.newContext({ locale: 'he-IL' });
      const p = await ctx.newPage();
      await signIn(p, email);
      const memberUid = await uidOf(p);
      // The app writes the pre-sign-in prefs into a new profile on first sign-in; wait for that
      // write before replacing the profile, or it can land after ours and undo it.
      await expect.poll(async () => (await adminGet(`users/${memberUid}`))?.theme?.stringValue, { timeout: 15_000 }).toBeTruthy();
      await adminSet(`families/${familyId}/members/${memberUid}`, { uid: memberUid, email, displayName: email.split('@')[0], role: 'editor', joinedAt: now });
      await adminMerge(`users/${memberUid}`, { theme, textScale: size, lastFamilyId: familyId, updatedAt: now, schemaVersion: 1 });
      await p.goto('/#/');
      await expect(p.getByTestId('recipe-card').first()).toBeVisible();
      await expect(p.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(p.locator('html')).toHaveAttribute('style', new RegExp(`font-size: ${size}%`));
      await ctx.storageState({ path: statePath(theme, size), indexedDB: true });
      await ctx.close();
    }
  }
});
