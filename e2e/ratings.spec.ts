import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { E2E_PORTS, e2eOrigin } from '../scripts/e2e-ports.mjs';
import { formatViolations } from '../src/layout-guards/format';
import { EMPTY_PROFILE, profileBasis } from '../src/model/profile';
import { expect, test } from './support/csp';
import { adminDelete, adminFamilyIdOf, adminGet, adminMerge, adminSet, seedCreators, signIn, uidOf } from './support/emulator';
import { runGuards } from './support/guards';

// Recipe ratings end to end ("מדדים"): the badges and the health lights on the recipe page, the clarity score for
// editors, an AI recompute of out-of-date ratings, the home filters, "חישוב מדדים לכל המתכונים" (family page), and a hand
// override in the editor that survives a reload. Through the local Worker with the stub Gemini
// (e2e/support/fake-external.mjs → profileAnswer: difficulty by the number of steps, allergens by ingredient words).
test.describe.configure({ mode: 'serial' });

const OWNER = 'dana.mdadim@example.com';
const VIEWER = 'dana.tzofa@example.com';
const STUB = e2eOrigin(E2E_PORTS.fakeExternal);
const R = {
  cake: 'rCakeRate0000000001',
  stew: 'rStewRate0000000001',
  chicken: 'rChickenRate000001',
  bread: 'rBreadRate000000001',
  quiche: 'rQuicheRate0000001',
  salad: 'rSaladRate00000001',
  /** Unrated, seeded and removed inside its own tests (the other tests count six recipes). */
  pasta: 'rPastaRate0000001',
};
const FRESH = 'fresh';
let familyId = '';

interface StubCall {
  url: string;
  data: string;
}
const profileCalls = async (): Promise<StubCall[]> => ((await (await fetch(`${STUB}/__log`)).json()) as StubCall[]).filter((c) => c.url.endsWith(':generateContent') && /^PROFILE TASK:/.test(c.data));

async function check(page: Page, label: string) {
  await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0));
  const report = await runGuards(page);
  expect(report.violations, `${label}\n${formatViolations(report.violations)}`).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).options({ preload: false }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help} ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`), label).toEqual([]);
}

/** Widths × (light 100%, dark 150%): display prefs live in users/{uid}. */
async function matrix(page: Page, label: string) {
  const uid = await uidOf(page);
  for (const [theme, size] of [
    ['light', 100],
    ['dark', 150],
  ] as const) {
    await adminMerge(`users/${uid}`, { theme, textScale: size, lastFamilyId: familyId, updatedAt: new Date(), schemaVersion: 1 });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    for (const width of [360, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await check(page, `${label} @${width}px ${theme} ${size}%`);
      // Opt-in evidence for reviews: RATINGS_SHOTS=<dir> saves each combination as a PNG.
      if (process.env.RATINGS_SHOTS) await page.screenshot({ path: `${process.env.RATINGS_SHOTS}/${label.replace(/s+/g, '-')}-${width}-${theme}-${size}.png`, fullPage: true });
    }
  }
  await adminMerge(`users/${uid}`, { theme: 'light', textScale: 100, lastFamilyId: familyId, updatedAt: new Date(), schemaVersion: 1 });
  await page.setViewportSize({ width: 1280, height: 900 });
}

let n = 0;
const item = (qty: number | null, name: string) => ({ id: `i${++n}rate${'x'.repeat(6)}`, qty, unitId: null, name, note: '' });
const step = (text: string) => ({ id: `s${++n}rate00000`, text, timerSec: null, imageId: null });
const group = (items: unknown[]) => [{ id: `g${++n}rate00000`, title: '', items }];

/** A recipe document as the app stores it; `rating` adds a profile whose basis is this very content (fresh) unless it says otherwise. */
function seeded(title: string, extra: Record<string, unknown>, rating?: Record<string, unknown>) {
  const now = new Date();
  const base = {
    title,
    story: '',
    fromPerson: '',
    servings: null,
    prepMin: null,
    cookMin: null,
    kashrut: null,
    ingredientGroups: [],
    steps: [],
    dietIds: [],
    occasionIds: [],
    courseIds: [],
    mainIngredientIds: [],
    cuisineIds: [],
    shabbatKeepWarm: false,
    makeAhead: false,
    servedCold: false,
    passover: null,
    coverImageId: null,
    originalScanIds: [],
    source: { kind: 'manual', platform: null, url: null, urlHash: null, author: null, authorUrl: null, importedAt: null, importedBy: null, extractedFrom: [] },
    searchText: title,
    createdBy: 'uSeedRatings00000',
    createdAt: now,
    updatedBy: 'uSeedRatings00000',
    updatedAt: now,
    version: 1,
    schemaVersion: 2,
    deletedAt: null,
    deletedBy: null,
    ...extra,
  };
  if (!rating) return base;
  const basis = rating.basis === FRESH ? profileBasis(base as never) : rating.basis;
  return { ...base, profile: { ...EMPTY_PROFILE, ...rating, basis } };
}

const cards = (page: Page) => page.getByTestId('recipe-card');
async function openFilter(page: Page) {
  await page.getByRole('button', { name: /^סינון/ }).click();
  await expect(page.getByTestId('filter-popover')).toBeVisible();
}
const filterChip = (page: Page, group: string, name: string) => page.getByTestId(group).getByRole('button', { name, exact: true });
const profileOf = async (id: string) => ((await adminGet(`families/${familyId}/recipes/${id}`)) as unknown as { profile?: { mapValue: { fields: Record<string, { integerValue?: string; stringValue?: string; arrayValue?: { values?: { stringValue: string }[] } }> } }; version?: { integerValue: string } } | null);

test('setup: a family with rated, out-of-date and unrated recipes', async ({ page }) => {
  await seedCreators([OWNER]);
  await signIn(page, OWNER);
  await page.getByLabel('שם המשפחה').fill('משפחת המדדים');
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת המדדים' })).toBeVisible();
  familyId = await adminFamilyIdOf(OWNER);
  const base = `families/${familyId}/recipes`;
  // Rated, fresh: a cake with the nutrition extras (a whole 2 kg cake, 8 servings: fat 20 per 100 g is red).
  await adminSet(
    `${base}/${R.cake}`,
    seeded(
      'עוגת גבינה קלה',
      {
        servings: 8,
        prepMin: 15,
        cookMin: 45,
        ingredientGroups: group([item(300, 'קמח'), item(3, 'ביצים'), item(500, 'גבינה לבנה')]),
        steps: [step('מערבבים את הכול.'), step('אופים 45 דקות.')],
        nutrition: { calories: 3600, proteinG: 90, carbsG: 300, fatG: 400, sugarG: 200, satFatG: 20, sodiumMg: 4000, weightG: 2000, ingredientsFingerprint: 'cake-e2e', source: 'ai' },
      },
      {
        difficulty: 1,
        kidsCanHelp: true,
        waitMin: 120,
        spice: 0,
        freezable: true,
        allergens: ['gluten', 'eggs', 'dairy'],
        equipment: ['oven'],
        clarity: { score: 3, fixes: ['לא צוין גודל התבנית.', 'לא צוינה טמפרטורת אפייה.'] },
        manual: [],
        basis: FRESH,
      },
    ),
  );
  await adminSet(
    `${base}/${R.stew}`,
    seeded(
      'חמין שבת',
      {
        servings: 10,
        prepMin: 30,
        cookMin: 600,
        ingredientGroups: group([item(1000, 'בשר בקר'), item(2, 'חומוס'), item(6, 'תפוחי אדמה')]),
        steps: [step('מסדרים בסיר.'), step('מוסיפים מים.'), step('מבשלים.'), step('מוסיפים תבלינים.'), step('משאירים על הפלטה.')],
      },
      { difficulty: 2, kidsCanHelp: false, waitMin: 0, spice: 1, allergens: [], equipment: [], clarity: { score: 5, fixes: [] }, manual: [], basis: FRESH },
    ),
  );
  // Out of date: the ratings were made for other ingredients (the basis is not this recipe's). A person and a phone number sit in it.
  await adminSet(
    `${base}/${R.chicken}`,
    seeded(
      'מרק עוף של סבתא',
      {
        fromPerson: 'סבתא רחל כהן',
        story: 'סבתא רחל מרחוב הרצל הכינה אותו. טלפון 054-1234567',
        servings: 6,
        prepMin: 20,
        cookMin: 60,
        ingredientGroups: group([item(1000, 'חזה עוף'), item(3, 'גזר'), item(1, 'לימון')]),
        steps: [step('מבשלים את העוף.'), step('מוסיפים ירקות.'), step('מתבלים.'), step('מגישים חם.')],
      },
      { difficulty: 3, kidsCanHelp: true, allergens: ['peanuts'], manual: [], basis: 'oldbasis0001' },
    ),
  );
  await adminSet(
    `${base}/${R.bread}`,
    seeded(
      'לחם בית',
      {
        servings: 4,
        ingredientGroups: group([item(500, 'קמח'), item(1, 'שמרים')]),
        steps: [step('לשים.'), step('מתפיחים שעה.'), step('אופים.')],
      },
      { difficulty: 3, allergens: ['sesame'], manual: [], basis: 'oldbasis0002' },
    ),
  );
  // Unrated (saved before ratings existed).
  await adminSet(`${base}/${R.quiche}`, seeded('פשטידת ירקות', { servings: 6, prepMin: 10, cookMin: 15, ingredientGroups: group([item(4, 'ביצים'), item(2, 'קישוא')]), steps: [step('מערבבים.'), step('אופים.')] }));
  await adminSet(`${base}/${R.salad}`, seeded('סלט חריף', { servings: 4, prepMin: 5, ingredientGroups: group([item(2, 'פלפל חריף'), item(3, 'עגבניות')]), steps: [step('חותכים ומערבבים.')] }));
  await page.reload();
  await expect(cards(page)).toHaveCount(6);
});

test('recipe page: badges, health lights and (for editors) the clarity score', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto(`/#/recipe/${R.cake}`);
  const badges = page.getByTestId('recipe-badges');
  await expect(badges.getByTestId('badge-difficulty')).toContainText('רמת קושי: קל');
  await expect(badges.getByTestId('badge-difficulty')).toContainText('מתאים לילדים בליווי מבוגר');
  await expect(badges.getByTestId('badge-total')).toHaveText('סה״כ שעה');
  await expect(badges.getByTestId('badge-wait')).toHaveText('המתנה 2 שע׳');
  await expect(badges.getByTestId('badge-kids')).toHaveText('ילדים יכולים לעזור');
  await expect(badges.getByTestId('badge-freezable')).toHaveText('מתאים להקפאה');
  await expect(badges.getByTestId('badge-spice')).toHaveCount(0);
  await expect(badges.getByTestId('badge-allergens')).toContainText('מכיל: גלוטן, ביצים, חלב');
  await expect(badges.getByTestId('badge-allergens')).toContainText('ה-AI עלול לטעות, בדקו אלרגנים בעצמכם');
  await expect(badges.getByTestId('badge-equipment')).toContainText('תנור');
  await expect(badges.getByTestId('badge-origin')).toHaveText('חושב ע״י AI');
  await expect(badges.getByTestId('ratings-stale')).toHaveCount(0);
  await expect(badges.getByTestId('ratings-recompute')).toHaveCount(0);

  // Health lights: words as well as dots, per serving (a whole cake of 2 kg for 8: fat 50 g per serving, 20 g per 100 g).
  const lights = page.getByTestId('nutrition-lights');
  await expect(lights.getByTestId('light-fat')).toHaveAttribute('data-light', 'red');
  await expect(lights.getByTestId('light-fat')).toContainText('שומן');
  await expect(lights.getByTestId('light-fat')).toContainText('50 ג׳ למנה');
  await expect(lights.getByTestId('light-fat')).toContainText('גבוה');
  await expect(lights.getByTestId('light-satFat')).toHaveAttribute('data-light', 'green');
  await expect(lights.getByTestId('light-satFat')).toContainText('נמוך');
  await expect(lights.getByTestId('light-sugar')).toHaveAttribute('data-light', 'amber');
  await expect(lights.getByTestId('light-salt')).toContainText('בינוני');
  await expect(lights.getByTestId('lights-basis')).toContainText('כל 100 גרם');

  // Clarity: for editors, collapsed, framed as the quality of the writing.
  const toggle = page.getByTestId('clarity-toggle');
  await expect(toggle).toContainText('ציון בהירות המתכון');
  await expect(page.getByTestId('clarity-score')).toHaveText('3/5');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByTestId('clarity-fixes')).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByTestId('clarity-panel')).toContainText('מה אפשר לשפר בכתיבה');
  await expect(page.getByTestId('clarity-fixes')).toContainText('לא צוין גודל התבנית.');
  await expect(page.getByTestId('clarity-fixes')).toContainText('לא צוינה טמפרטורת אפייה.');
  await matrix(page, 'recipe page with ratings');
});

test('a viewer sees the badges and the lights, but no clarity score and no recompute', async ({ page }) => {
  await signIn(page, VIEWER);
  const uid = await uidOf(page);
  await adminSet(`families/${familyId}/members/${uid}`, { uid, email: VIEWER, displayName: 'tzofa', role: 'viewer', joinedAt: new Date() });
  await page.goto('/#/family');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'חברי משפחת המדדים' })).toBeVisible();
  // No "חישוב מדדים לכל המתכונים" for a viewer either.
  await expect(page.getByTestId('backfill-card')).toHaveCount(0);
  const before = (await profileCalls()).length;
  await page.goto(`/#/recipe/${R.chicken}`);
  await expect(page.getByTestId('badge-difficulty')).toContainText('מאתגר');
  await expect(page.getByTestId('ratings-stale')).toHaveText('המדדים לא מעודכנים אחרי שינוי במתכון');
  await expect(page.getByTestId('ratings-recompute')).toHaveCount(0);
  await expect(page.getByTestId('clarity-panel')).toHaveCount(0);
  await page.goto(`/#/recipe/${R.cake}`);
  await expect(page.getByTestId('nutrition-lights')).toBeVisible();
  await expect(page.getByTestId('clarity-panel')).toHaveCount(0);
  await expect(page.getByTestId('ratings-recompute')).toHaveCount(0);
  expect((await profileCalls()).length).toBe(before);
});

test('a viewer sees no ratings row and no "חשב דירוג" on a recipe without ratings, and nothing is sent to the AI', async ({ page }) => {
  await adminSet(
    `families/${familyId}/recipes/${R.pasta}`,
    seeded('פסטה ברוטב ביצים', { servings: 4, prepMin: 10, cookMin: 15, ingredientGroups: group([item(500, 'פסטה'), item(2, 'ביצים')]), steps: [step('מבשלים את הפסטה.'), step('מערבבים עם הביצים.')] }),
  );
  await signIn(page, VIEWER);
  const before = (await profileCalls()).length;
  await page.goto(`/#/recipe/${R.pasta}`);
  await expect(page.getByRole('heading', { level: 1, name: 'פסטה ברוטב ביצים' })).toBeVisible();
  await expect(page.getByTestId('recipe-badges')).toHaveCount(0);
  await expect(page.getByTestId('ratings-recompute')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'חשב דירוג' })).toHaveCount(0);
  expect((await profileCalls()).length).toBe(before);
});

test('a recipe without ratings: "חשב דירוג" for an editor asks the AI, saves, and the badges appear', async ({ page }) => {
  await signIn(page, OWNER);
  const before = (await profileCalls()).length;
  await page.goto(`/#/recipe/${R.pasta}`);
  await expect(page.getByRole('heading', { level: 1, name: 'פסטה ברוטב ביצים' })).toBeVisible();
  const button = page.getByRole('button', { name: 'חשב דירוג' });
  await expect(button).toBeVisible();
  await expect(page.getByTestId('ratings-missing')).toContainText('אין עדיין מדדים');
  await expect(page.getByTestId('badge-difficulty')).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 800 });
  await check(page, 'recipe page without ratings, editor @360');
  await page.setViewportSize({ width: 1280, height: 900 });

  await button.click();
  await expect(page.getByTestId('ratings-recomputed')).toHaveText('המדדים חושבו מחדש');
  // 2 steps: "easy"; the eggs are an allergen; the oven is not needed ("מבשלים", no baking).
  await expect(page.getByTestId('badge-difficulty')).toContainText('רמת קושי: קל');
  await expect(page.getByTestId('badge-allergens')).toContainText('מכיל: ביצים');
  await expect(page.getByTestId('ratings-missing')).toHaveCount(0);
  await expect(page.getByTestId('badge-origin')).toHaveText('חושב ע״י AI');
  expect((await profileCalls()).length - before).toBe(1);

  await expect.poll(async () => (await profileOf(R.pasta))?.version?.integerValue).toBe('2');
  expect((await profileOf(R.pasta))?.profile?.mapValue.fields.difficulty?.integerValue).toBe('1');
  // Really stored: after a reload the badges are there, fresh, with no button.
  await page.reload();
  await expect(page.getByTestId('badge-difficulty')).toContainText('קל');
  await expect(page.getByTestId('ratings-recompute')).toHaveCount(0);
  await expect(page.getByTestId('ratings-stale')).toHaveCount(0);
  // Leave the family as the other tests expect it: six recipes.
  await adminDelete(`families/${familyId}/recipes/${R.pasta}`);
});

test('out-of-date ratings: the marker and "עדכן דירוג" for an editor; only recipe text goes to the AI; the result is saved', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto(`/#/recipe/${R.chicken}`);
  await expect(page.getByTestId('ratings-stale')).toHaveText('המדדים לא מעודכנים אחרי שינוי במתכון');
  await expect(page.getByTestId('badge-difficulty')).toContainText('מאתגר');
  await page.getByTestId('ratings-recompute').click();
  await expect(page.getByTestId('ratings-recomputed')).toHaveText('המדדים חושבו מחדש');
  await expect(page.getByTestId('ratings-stale')).toHaveCount(0);
  // 4 steps: "בינוני". The old "kids can help" and peanuts are gone with the old estimate.
  await expect(page.getByTestId('badge-difficulty')).toContainText('רמת קושי: בינוני');
  await expect(page.getByTestId('badge-kids')).toHaveCount(0);
  await expect(page.getByTestId('badge-allergens')).toHaveCount(0);

  const sent = (await profileCalls()).at(-1);
  expect(sent?.data).toContain('חזה עוף');
  expect(sent?.data).toContain('מבשלים את העוף.');
  for (const leak of ['סבתא רחל', 'הרצל', '054-1234567', familyId, 'oldbasis0001', 'unitId']) expect(sent?.data).not.toContain(leak);

  await expect.poll(async () => (await profileOf(R.chicken))?.version?.integerValue).toBe('2');
  const stored = await profileOf(R.chicken);
  expect(stored?.profile?.mapValue.fields.difficulty?.integerValue).toBe('2');
  expect(stored?.profile?.mapValue.fields.basis?.stringValue).not.toBe('oldbasis0001');
  // Really stored: a reload keeps it and it is not marked out of date.
  await page.reload();
  await expect(page.getByTestId('badge-difficulty')).toContainText('בינוני');
  await expect(page.getByTestId('ratings-stale')).toHaveCount(0);
});

test('home filters: difficulty, total time, kids, and "ללא אלרגן" (unknown is not safe)', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto('/#/');
  await expect(cards(page)).toHaveCount(6);
  await openFilter(page);

  await filterChip(page, 'filter-difficulty', 'קל').click();
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toContainText('עוגת גבינה קלה');
  await expect(page.getByTestId('filter-ratings-note')).toContainText('אין להם מדדים');
  await filterChip(page, 'filter-difficulty', 'קל').click();
  await filterChip(page, 'filter-difficulty', 'בינוני').click();
  await expect(cards(page)).toHaveCount(2);
  await expect(cards(page).filter({ hasText: 'חמין שבת' })).toHaveCount(1);
  await expect(cards(page).filter({ hasText: 'מרק עוף של סבתא' })).toHaveCount(1);
  await filterChip(page, 'filter-difficulty', 'בינוני').click();

  await filterChip(page, 'filter-kids', 'ילדים יכולים לעזור').click();
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toContainText('עוגת גבינה קלה');
  await filterChip(page, 'filter-kids', 'ילדים יכולים לעזור').click();

  await filterChip(page, 'filter-time', 'עד 30 דק׳').click();
  await expect(cards(page)).toHaveCount(2);
  await expect(cards(page).filter({ hasText: 'פשטידת ירקות' })).toHaveCount(1);
  await expect(cards(page).filter({ hasText: 'סלט חריף' })).toHaveCount(1);
  await filterChip(page, 'filter-time', 'עד 30 דק׳').click();
  await filterChip(page, 'filter-time', 'יותר משעה').click();
  // Prep + cook: the stew is 10.5 hours, the soup 80 minutes; waiting time is not counted.
  await expect(cards(page)).toHaveCount(2);
  await expect(cards(page).filter({ hasText: 'חמין שבת' })).toHaveCount(1);
  await expect(cards(page).filter({ hasText: 'מרק עוף של סבתא' })).toHaveCount(1);
  await filterChip(page, 'filter-time', 'יותר משעה').click();

  // Without gluten: the cake has it; the unrated recipes and the out-of-date one (bread) are not known to be free of it.
  await filterChip(page, 'filter-allergens', 'גלוטן').click();
  await expect(cards(page)).toHaveCount(2);
  await expect(cards(page).filter({ hasText: 'חמין שבת' })).toHaveCount(1);
  await expect(cards(page).filter({ hasText: 'מרק עוף של סבתא' })).toHaveCount(1);
  await expect(page.getByTestId('filter-allergens-note')).toContainText('ה-AI עלול לטעות');
  await expect(page.getByRole('button', { name: /^סינון/ })).toContainText('(1)');
  await page.setViewportSize({ width: 360, height: 800 });
  await check(page, 'home with the ratings filters open @360');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'ניקוי הסינון' }).click();
  await expect(cards(page)).toHaveCount(6);
});

test('backfill: progress, stop, continue; resumable; the AI gets only recipe text', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto('/#/family');
  await expect(page.getByRole('heading', { level: 1, name: 'ניהול משפחת המדדים' })).toBeVisible();
  const card = page.getByTestId('backfill-card');
  // Out of date (bread) and unrated (quiche, salad): three. The cake, the stew and the re-rated soup are fine.
  await expect(card.getByTestId('backfill-todo')).toContainText('ל-3 מתכונים אין עדיין מדדים מעודכנים');
  await page.setViewportSize({ width: 360, height: 800 });
  await check(page, 'family page with the backfill card @360');
  await page.setViewportSize({ width: 1280, height: 900 });
  const before = (await profileCalls()).length;
  await card.getByTestId('backfill-start').click();
  await expect(card.getByTestId('backfill-progress')).toHaveText(/מחשבים מדדים: \d מתוך 3/);
  await check(page, 'home with the backfill running');
  await card.getByTestId('backfill-stop').click();
  await expect(card.getByTestId('backfill-stop')).toBeDisabled();
  const result = card.getByTestId('backfill-result');
  await expect(result).toContainText('עצרתם את החישוב');
  await expect(result).toContainText('מתכון אחד קיבל מדדים.');
  expect((await profileCalls()).length - before).toBe(1);
  await expect(card.getByTestId('backfill-continue')).toHaveText('להמשיך עם 2 המתכונים שנשארו');
  await page.setViewportSize({ width: 360, height: 800 });
  await check(page, 'family page with the backfill result @360');
  await page.setViewportSize({ width: 1280, height: 900 });

  await card.getByTestId('backfill-continue').click();
  await expect(card.getByTestId('backfill-progress')).toBeVisible();
  await expect(result).toContainText('2 מתכונים קיבלו מדדים.');
  await expect(card.getByTestId('backfill-continue')).toHaveCount(0);
  // Resumable: three calls in all, none for a recipe that was already done.
  expect((await profileCalls()).length - before).toBe(3);

  for (const id of [R.bread, R.quiche, R.salad]) {
    await expect.poll(async () => (await profileOf(id))?.profile?.mapValue.fields.basis?.stringValue ?? '').toMatch(/^[a-z0-9]+$/);
  }
  // What the AI worked out: the spicy salad is spicy (a hot pepper), the bread waits for the rise, the quiche has eggs.
  expect((await profileOf(R.salad))?.profile?.mapValue.fields.spice?.integerValue).toBe('2');
  expect((await profileOf(R.bread))?.profile?.mapValue.fields.waitMin?.integerValue).toBe('60');
  expect((await profileOf(R.quiche))?.profile?.mapValue.fields.allergens?.arrayValue?.values?.map((v) => v.stringValue)).toEqual(['eggs']);
  for (const c of (await profileCalls()).slice(before)) for (const leak of [familyId, 'unitId', 'oldbasis0002']) expect(c.data).not.toContain(leak);

  await page.getByRole('button', { name: 'סגירה' }).click();
  await expect(card).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'ניהול משפחת המדדים' })).toBeVisible();
  await expect(page.getByTestId('backfill-card')).toHaveCount(0);
});

test('editor: ratings are shown, a hand override is saved and survives a reload, and an AI recompute never overwrites it', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto(`/#/recipe/${R.cake}/edit`);
  const section = page.getByTestId('profile-editor');
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByRole('heading', { name: 'מדדים' })).toBeVisible();
  await expect(section.getByLabel('רמת קושי', { exact: true })).toHaveValue('1');
  await expect(section.getByRole('button', { name: 'גלוטן', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(section.getByRole('button', { name: 'שומשום', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(section.getByTestId('profile-clarity')).toContainText('3/5');
  await expect(section.locator('[data-testid^="manual-"]')).toHaveCount(0);

  await section.getByLabel('רמת קושי', { exact: true }).selectOption('3');
  await section.getByRole('button', { name: 'שומשום', exact: true }).click();
  await expect(section.getByTestId('manual-difficulty')).toHaveText('עודכן ידנית');
  await expect(section.getByTestId('manual-allergens')).toHaveText('עודכן ידנית');
  await page.setViewportSize({ width: 360, height: 800 });
  await section.scrollIntoViewIfNeeded();
  await check(page, 'editor ratings section @360');
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.getByRole('button', { name: 'שמירת השינויים' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'עוגת גבינה קלה' })).toBeVisible();
  await expect(page.getByTestId('badge-difficulty')).toContainText('רמת קושי: מאתגר');
  await expect(page.getByTestId('badge-allergens')).toContainText('גלוטן, ביצים, חלב, שומשום');
  await expect(page.getByTestId('badge-origin')).toHaveText('חושב ע״י AI, חלק מהשדות עודכנו ידנית');

  // The full save and the ratings follow it: two versions, the profile written whole, the manual fields listed.
  await expect.poll(async () => (await profileOf(R.cake))?.version?.integerValue).toBe('3');
  const stored = await profileOf(R.cake);
  expect(stored?.profile?.mapValue.fields.difficulty?.integerValue).toBe('3');
  const manual = (stored?.profile?.mapValue.fields.manual as unknown as { arrayValue: { values: { stringValue: string }[] } }).arrayValue.values.map((v) => v.stringValue);
  expect(manual.sort()).toEqual(['allergens', 'difficulty']);

  await page.reload();
  await expect(page.getByTestId('badge-difficulty')).toContainText('מאתגר');
  await expect(page.getByTestId('badge-allergens')).toContainText('שומשום');
  await expect(page.getByTestId('ratings-stale')).toHaveCount(0);

  // "חישוב מדדים ב-AI" in the editor: the AI says "easy" (2 steps), but the hand-set difficulty and allergens stay.
  const before = (await profileCalls()).length;
  await page.goto(`/#/recipe/${R.cake}/edit`);
  const again = page.getByTestId('profile-editor');
  await again.getByTestId('profile-estimate').click();
  await expect(again.getByTestId('profile-estimate-message')).toContainText('המדדים חושבו');
  expect((await profileCalls()).length - before).toBe(1);
  await expect(again.getByLabel('רמת קושי', { exact: true })).toHaveValue('3');
  await expect(again.getByRole('button', { name: 'שומשום', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // A field nobody set by hand takes the AI's value (waiting 0: no rise in these steps).
  await expect(again.getByLabel(/זמן המתנה/)).toHaveValue('0');
  await page.getByRole('button', { name: 'שמירת השינויים' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'עוגת גבינה קלה' })).toBeVisible();
  await expect(page.getByTestId('badge-difficulty')).toContainText('מאתגר');
  await expect(page.getByTestId('badge-wait')).toHaveCount(0);
  await expect(page.getByTestId('ratings-stale')).toHaveCount(0);
  await expect.poll(async () => (await profileOf(R.cake))?.version?.integerValue).toBe('5');
});

const manualOf = async (id: string) => {
  const stored = await profileOf(id);
  const field = stored?.profile?.mapValue.fields.manual as unknown as { arrayValue: { values?: { stringValue: string }[] } } | undefined;
  return (field?.arrayValue.values ?? []).map((v) => v.stringValue).sort();
};

test('editor: "חזרה לערך של ה-AI" frees a hand-set field; the value stays, and the next AI estimate sets it', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto(`/#/recipe/${R.cake}/edit`);
  const section = page.getByTestId('profile-editor');
  await section.scrollIntoViewIfNeeded();
  // From the previous test: the difficulty and the allergens were set by hand.
  expect(await manualOf(R.cake)).toEqual(['allergens', 'difficulty']);
  await expect(section.getByTestId('manual-difficulty')).toHaveText('עודכן ידנית');
  await expect(section.getByTestId('manual-allergens')).toHaveText('עודכן ידנית');
  await expect(section.getByTestId('reset-difficulty')).toHaveText('חזרה לערך של ה-AI');
  await expect(section.getByTestId('reset-spice')).toHaveCount(0);

  await section.getByTestId('reset-difficulty').click();
  await expect(section.getByTestId('manual-difficulty')).toHaveCount(0);
  await expect(section.getByTestId('reset-difficulty')).toHaveCount(0);
  // The value stays until the next estimate, and the editor says so; the other hand-set field is untouched.
  await expect(section.getByLabel('רמת קושי', { exact: true })).toHaveValue('3');
  await expect(section.getByTestId('profile-reset-message')).toContainText('יחושב מחדש בעדכון הבא');
  await expect(section.getByTestId('manual-allergens')).toBeVisible();
  await page.setViewportSize({ width: 360, height: 800 });
  await section.scrollIntoViewIfNeeded();
  await check(page, 'editor ratings section after a reset to the AI @360');
  await page.setViewportSize({ width: 1280, height: 900 });

  await page.getByRole('button', { name: 'שמירת השינויים' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'עוגת גבינה קלה' })).toBeVisible();
  await expect.poll(() => manualOf(R.cake)).toEqual(['allergens']);
  expect((await profileOf(R.cake))?.profile?.mapValue.fields.difficulty?.integerValue).toBe('3');
  await expect(page.getByTestId('badge-difficulty')).toContainText('רמת קושי: מאתגר');

  // The next AI estimate (2 steps: "easy") takes the freed difficulty; the allergens stay as set by hand.
  await page.goto(`/#/recipe/${R.cake}/edit`);
  const again = page.getByTestId('profile-editor');
  await expect(again.getByTestId('manual-difficulty')).toHaveCount(0);
  await expect(again.getByTestId('manual-allergens')).toBeVisible();
  await again.getByTestId('profile-estimate').click();
  await expect(again.getByTestId('profile-estimate-message')).toContainText('המדדים חושבו');
  await expect(again.getByLabel('רמת קושי', { exact: true })).toHaveValue('1');
  await expect(again.getByRole('button', { name: 'שומשום', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'שמירת השינויים' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'עוגת גבינה קלה' })).toBeVisible();
  await expect(page.getByTestId('badge-difficulty')).toContainText('רמת קושי: קל');
  await expect(page.getByTestId('badge-allergens')).toContainText('שומשום');
  expect(await manualOf(R.cake)).toEqual(['allergens']);
});
