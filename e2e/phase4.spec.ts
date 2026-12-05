import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, test } from './support/csp';
import { formatViolations } from '../src/layout-guards/format';
import { adminFamilyIdOf, adminListOptions, adminSet, seedCreators, signIn } from './support/emulator';
import { runGuards } from './support/guards';

// Phase 4: search, calculators, cook mode (fake clock), the upcoming-holiday widget.
test.describe.configure({ mode: 'serial' });

const OWNER = 'phase4.ima@example.com';
let familyId = '';

async function check(page: Page, label: string) {
  const report = await runGuards(page);
  expect(report.violations, `${label}\n${formatViolations(report.violations)}`).toEqual([]);
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).options({ preload: false }).analyze();
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`), label).toEqual([]);
}

function recipe(title: string, extra: Record<string, unknown> = {}) {
  const now = new Date();
  return {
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
    searchText: '',
    createdBy: 'uSeedPhase4000000',
    createdAt: now,
    updatedBy: 'uSeedPhase4000000',
    updatedAt: now,
    version: 1,
    schemaVersion: 2,
    deletedAt: null,
    deletedBy: null,
    ...extra,
  };
}

test('setup: a family with recipes for search, cooking and holidays', async ({ page }) => {
  await seedCreators([OWNER]);
  await signIn(page, OWNER);
  await page.getByLabel('שם המשפחה').fill('משפחת שלב ארבע');
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת שלב ארבע' })).toBeVisible();
  familyId = await adminFamilyIdOf(OWNER);
  const cuisine = await adminListOptions(familyId, 'cuisine');
  const occasion = await adminListOptions(familyId, 'occasion');
  const units = await adminListOptions(familyId, 'unit');
  const id = (list: { id: string; label: string; systemKey: string | null }[], key: string) => list.find((o) => o.systemKey === key || o.label === key)?.id ?? '';
  const cup = id(units, 'cup');
  const iraqi = id(cuisine, 'עיראקי'); // test data lookup only; the app never compares labels
  const hanukkah = id(occasion, 'hanukkah');
  const shabbatEve = id(occasion, 'shabbat-eve');
  const r = (rid: string, data: Record<string, unknown>) => adminSet(`families/${familyId}/recipes/${rid}`, data);
  await r('rP4Yeast000000000001', recipe('עוּגַת שְׁמָרִים של סבתא', { servings: 4, ingredientGroups: [{ id: 'g1aaaaaaaaaa', title: '', items: [{ id: 'i1aaaaaaaaaa', qty: 2, unitId: cup, name: 'קמח לבן', note: '' }] }], occasionIds: [shabbatEve] }));
  await r('rP4Lentils00000000001', recipe('מרק עדשים כתומות', { ingredientGroups: [{ id: 'g1aaaaaaaaaa', title: '', items: [{ id: 'i1aaaaaaaaaa', qty: 1, unitId: null, name: 'בצל', note: '' }] }] }));
  await r('rP4Kubbeh000000000001', recipe('קובה סלק', { cuisineIds: [iraqi], steps: [{ id: 's1aaaaaaaaaa', text: 'מבשלים את הקובה 40 דקות על אש קטנה', timerSec: null, imageId: null }, { id: 's2aaaaaaaaaa', text: 'מגישים חם', timerSec: null, imageId: null }] }));
  await r('rP4Latkes000000000001', recipe('לביבות תפוחי אדמה', { occasionIds: [hanukkah] }));
});

test('search finds Hebrew with or without niqqud, by ingredient with a prefix, and by category label', async ({ page }) => {
  await signIn(page, OWNER);
  const search = page.getByRole('searchbox', { name: 'חיפוש במתכונים' });
  const cards = page.getByTestId('recipe-card');
  await expect(cards).toHaveCount(4);
  await search.fill('שמרים');
  await expect(cards).toHaveCount(1);
  await expect(cards.first().locator('mark')).toHaveText('שְׁמָרִים'); // highlight keeps the original niqqud
  await search.fill('מָרָק');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('מרק עדשים');
  await search.fill('ובצל');
  await expect(cards).toHaveCount(1);
  await search.fill('עיראקי');
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText('קובה');
  await search.fill('אין כזה מתכון בכלל');
  await expect(page.getByText('לא מצאנו מתכון')).toBeVisible();
  await search.fill('');
  await expect(cards).toHaveCount(4);
  await check(page, 'book with search');
});

test('calculators page and servings scaling on a recipe', async ({ page }) => {
  await signIn(page, OWNER);
  await page.goto('/#/recipe/rP4Yeast000000000001');
  const panel = page.getByTestId('servings-panel');
  await expect(page.getByRole('region', { name: 'רכיבים' })).toContainText('2 כוס');
  await panel.getByRole('button', { name: 'יותר מנות' }).click();
  await panel.getByRole('button', { name: 'יותר מנות' }).click();
  await expect(page.getByRole('region', { name: 'רכיבים' })).toContainText('3 כוס'); // 4 → 6 servings
  await panel.getByRole('button', { name: 'פחות מנות' }).click();
  await expect(page.getByRole('region', { name: 'רכיבים' })).toContainText('2½ כוס');
  await panel.getByLabel('להציג גם בגרמים (כוסות וכפות)').check();
  await expect(page.getByTestId('grams-hint')).toContainText('350 גרם'); // 2½ cups flour × 140 g
  await check(page, 'recipe with calculators');

  await page.getByRole('link', { name: 'מחשבונים נוספים' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'מחשבונים למטבח' })).toBeVisible();
  await page.getByLabel('רכיב', { exact: true }).fill('סוכר');
  await expect(page.getByRole('status').filter({ hasText: 'גרם' }).first()).toContainText('200 גרם');
  await expect(page.getByRole('status').filter({ hasText: '°F' }).first()).toContainText('355°F');
  await expect(page.getByRole('status').filter({ hasText: 'הכמויות' })).toContainText('פי 1⅓');
  await check(page, 'calculators');
});

test('cook mode: timer from the step text rings on a fake clock and survives a reload', async ({ page }) => {
  await signIn(page, OWNER);
  await page.clock.install();
  await page.goto('/#/recipe/rP4Kubbeh000000000001');
  await page.getByRole('link', { name: 'מצב בישול' }).click();
  await expect(page.getByTestId('cook-step-text')).toContainText('40 דקות');
  await page.getByRole('button', { name: 'טיימר 40 דק׳' }).click();
  // The installed clock still ticks in real time between steps, so allow a few seconds of drift.
  await expect(page.getByTestId('timer')).toContainText(/(39:[45]\d|40:00)/);
  await page.clock.fastForward('10:00');
  await expect(page.getByTestId('timer')).toContainText(/(29:[2-5]\d|30:00)/);
  await page.reload();
  await expect(page.getByTestId('timer')).toContainText(/(2\d|30):\d\d/);
  await page.clock.fastForward('31:00');
  await expect(page.getByRole('alert')).toContainText('הטיימר הסתיים');
  // Steps: next / previous (also with the RTL arrow keys).
  await page.getByRole('button', { name: 'הבא' }).click();
  await expect(page.getByTestId('cook-step-text')).toHaveText('מגישים חם');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('cook-step-text')).toContainText('40 דקות');
  await check(page, 'cook mode');
});

test('upcoming holiday widget: Hanukkah in 5 days with the family recipe, and the Shabbat menu', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 10, 30, 10, 0)); // 30 Nov 2026; Hanukkah starts 5 Dec
  await signIn(page, OWNER);
  const widget = page.getByTestId('occasion-widget');
  await expect(widget).toContainText('חנוכה בעוד 5 ימים');
  await expect(widget.getByRole('link', { name: 'לביבות תפוחי אדמה' })).toBeVisible();
  await check(page, 'book with widget');
  // A Monday: no Shabbat prompt (ui-1113: Fridays only).
  await expect(page.getByTestId('shabbat-greeting')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /תפריט/ })).toHaveCount(0);
});

test('Friday: "שבת שלום, פרשת …" next to the holiday widget, linking to the Shabbat menus (ui-1113)', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 11, 4, 10, 0)); // Friday 4 Dec 2026; Shabbat Vayeshev, Hanukkah from 5 Dec
  await signIn(page, OWNER);
  const greeting = page.getByTestId('shabbat-greeting');
  await expect(greeting.getByRole('heading', { level: 2 })).toHaveText('שבת שלום, פרשת וישב');
  await expect(page.getByTestId('occasion-widget')).toContainText('חנוכה מחר');
  await check(page, 'book with Shabbat greeting');
  await greeting.getByRole('link', { name: /תפריטים לשבת/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'תפריט לשבת' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'ערב שבת' })).toContainText('עוּגַת שְׁמָרִים');
  await check(page, 'shabbat menu');
});

test('Erev Pesach on a Friday: the holiday widget only, no Shabbat greeting (ui-1113)', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2029, 2, 30, 10, 0)); // Friday 14 Nisan 5789; Pesach is Shabbat
  await signIn(page, OWNER);
  await expect(page.getByTestId('occasion-widget')).toContainText('פסח מחר');
  await expect(page.getByTestId('shabbat-greeting')).toHaveCount(0);
});

test('widget empty state when the coming holiday has no recipes', async ({ page }) => {
  await page.clock.setFixedTime(new Date(2027, 2, 1, 10, 0)); // Purim 23 Mar 2027, nothing tagged
  await signIn(page, OWNER);
  await expect(page.getByTestId('occasion-widget')).toContainText('פורים בעוד 22 ימים');
  await expect(page.getByTestId('occasion-widget')).toContainText('עדיין אין בספר מתכונים לחג הזה');
});
