import type { Page } from '@playwright/test';
import { E2E_PORTS, e2eOrigin } from '../scripts/e2e-ports.mjs';
import { expect, test } from './support/csp';
import { adminFamilyIdOf, adminGet, adminListOptions, adminSet, seedCreators, signIn, uidOf } from './support/emulator';

// "עדכון כל המתכונים" end to end, through the local Worker (owner check against the Firestore emulator) and the
// stub Gemini (e2e/support/fake-external.mjs → bulkAnswer): the owner runs one instruction over three recipes,
// reviews, unticks one, applies, sees the changes saved, and undoes them. An editor and a viewer never see the
// mode. Own family and people, so it runs beside phase6.spec.ts in the same project.
test.describe.configure({ mode: 'serial' });

const OWNER = 'bulk.ima@example.com';
const EDITOR = 'bulk.aba@example.com';
const VIEWER = 'bulk.saba@example.com';
const STUB = e2eOrigin(E2E_PORTS.fakeExternal);
const R = { soup: 'rBulkSoupE2E00000001', balls: 'rBulkBallsE2E0000001', cake: 'rBulkCakeE2E00000001' };
const MODE = 'עדכון כל המתכונים';
let familyId = '';
let units: Record<string, string> = {};

interface StubCall {
  url: string;
  system: string | null;
  data: string;
}
const bulkCalls = async () => ((await (await fetch(`${STUB}/__log`)).json()) as StubCall[]).filter((c) => c.url.endsWith(':generateContent') && /^BULK TASK:/.test(c.data));

let n = 0;
const item = (qty: number | null, unit: string | null, name: string) => ({ id: `i${++n}bulk${'x'.repeat(6)}`, qty, unitId: unit ? (units[unit] ?? null) : null, name, note: '' });
const group = (items: unknown[]) => [{ id: `g${++n}bulk00000`, title: '', items }];
const step = (text: string) => ({ id: `s${++n}bulk00000`, text, timerSec: null, imageId: null });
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
    createdBy: 'uSeedBulk0000000000',
    createdAt: now,
    updatedBy: 'uSeedBulk0000000000',
    updatedAt: now,
    version: 1,
    schemaVersion: 2,
    deletedAt: null,
    deletedBy: null,
    ...extra,
  };
}

async function as(page: Page, email: string, role: 'editor' | 'viewer') {
  await signIn(page, email);
  const uid = await uidOf(page);
  await adminSet(`families/${familyId}/members/${uid}`, { uid, email, displayName: role === 'editor' ? 'aba' : 'saba', role, joinedAt: new Date() });
  await page.goto('/#/');
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת העדכון' })).toBeVisible();
}

const doc = async (id: string) => adminGet(`families/${familyId}/recipes/${id}`) as Promise<Record<string, { stringValue?: string; integerValue?: string; nullValue?: null; mapValue?: { fields?: Record<string, { integerValue?: string; arrayValue?: { values?: { stringValue?: string }[] } }> } }> | null>;

test('setup: a family with three recipes (soup with chicken, meatballs, a yeast cake)', async ({ page }) => {
  await seedCreators([OWNER]);
  await signIn(page, OWNER);
  await page.getByLabel('שם המשפחה').fill('משפחת העדכון');
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת העדכון' })).toBeVisible();
  familyId = await adminFamilyIdOf(OWNER);
  units = Object.fromEntries((await adminListOptions(familyId, 'unit')).filter((u) => u.systemKey).map((u) => [u.systemKey as string, u.id]));
  const base = `families/${familyId}/recipes`;
  await adminSet(`${base}/${R.soup}`, recipe('מרק עוף של סבתא', {
    fromPerson: 'סבתא רבקה כהן',
    story: 'סבתא רבקה הכינה אותו לכל חולה במשפחה. טלפון 054-1234567',
    servings: 6,
    ingredientGroups: group([item(1, 'piece', 'עוף שלם'), item(3, 'piece', 'גזרים')]),
    steps: [step('מבשלים שעתיים על אש קטנה.')],
  }));
  await adminSet(`${base}/${R.balls}`, recipe('קציצות ברוטב עגבניות', {
    ingredientGroups: group([item(500, 'g', 'בשר טחון'), item(1, 'piece', 'בצל')]),
    steps: [step('מטגנים ומבשלים ברוטב חצי שעה.')],
  }));
  await adminSet(`${base}/${R.cake}`, recipe('עוגת שמרים', {
    kashrut: 'dairy',
    ingredientGroups: group([item(500, 'g', 'קמח'), item(100, 'g', 'חמאה')]),
    steps: [step('לשים, מתפיחים ואופים.')],
  }));
  await page.reload();
  await expect(page.getByRole('link', { name: /מרק עוף של סבתא/ })).toBeVisible();
});

test('owner: instruction → review → untick one → apply → the change is saved → undo puts it back', async ({ page }) => {
  await signIn(page, OWNER);
  await page.getByRole('link', { name: 'יועץ', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'יועץ המטבח' })).toBeVisible();
  await page.getByRole('radio', { name: MODE }).check();
  const panel = page.getByTestId('bulk-panel');
  await expect(panel).toContainText('ייבדקו 3 מתכונים');
  await panel.getByLabel('מה לעדכן?').fill('סמנו בשרי כל מתכון שיש בו עוף או בשר, וקבעו רמת קושי קלה');
  await panel.getByRole('button', { name: 'בדיקת כל המתכונים' }).click();

  // The review: two recipes, each change as old ← new; nothing is written yet.
  const proposals = panel.getByTestId('bulk-proposal');
  await expect(proposals).toHaveCount(2);
  const soup = proposals.filter({ hasText: 'מרק עוף של סבתא' });
  await expect(soup).toContainText('כשרות: לא צוין ← בשרי');
  await expect(soup).toContainText('רמת קושי: לא צוין ← קל');
  await expect(soup).toContainText('יש בו עוף');
  await expect(soup.getByRole('link', { name: 'מרק עוף של סבתא' })).toHaveAttribute('href', `#/recipe/${R.soup}`);
  // The AI's made-up title and category never reach the review (the shared schema dropped them).
  await expect(panel).not.toContainText('שם שה-AI המציא');
  await expect(panel).not.toContainText('קטגוריה שנמחקה');
  expect((await doc(R.soup))?.version?.integerValue).toBe('1');
  // Only recipe content went to the AI: never the story, the person or the phone number.
  const sent = (await bulkCalls()).at(-1);
  expect(sent?.data).toContain('מרק עוף של סבתא');
  for (const leak of ['רבקה כהן', '054-1234567', 'לכל חולה']) expect(sent?.data).not.toContain(leak);

  await proposals.filter({ hasText: 'קציצות ברוטב עגבניות' }).getByRole('checkbox', { name: 'החלה על קציצות ברוטב עגבניות' }).uncheck();
  await panel.getByRole('button', { name: 'החלה על מתכון אחד' }).click();
  await expect(panel.getByTestId('bulk-result')).toContainText('עודכנו 1, דולגו 0.');

  // Saved: kashrut by a normal save (version 2), the difficulty by a ratings-only write (version 3), set by hand.
  await expect.poll(async () => (await doc(R.soup))?.version?.integerValue).toBe('3');
  const saved = await doc(R.soup);
  expect(saved?.kashrut?.stringValue).toBe('meat');
  expect(saved?.profile?.mapValue?.fields?.difficulty?.integerValue).toBe('1');
  expect(saved?.profile?.mapValue?.fields?.manual?.arrayValue?.values?.map((v) => v.stringValue)).toEqual(['difficulty']);
  expect(saved?.title?.stringValue).toBe('מרק עוף של סבתא');
  expect(saved?.story?.stringValue).toBe('סבתא רבקה הכינה אותו לכל חולה במשפחה. טלפון 054-1234567');
  // The unticked recipe is untouched.
  expect((await doc(R.balls))?.version?.integerValue).toBe('1');
  expect((await doc(R.balls))?.kashrut?.nullValue).toBeNull();

  // The recipe page shows it.
  await page.getByRole('link', { name: 'חזרה לספר' }).click();
  await page.getByRole('link', { name: /מרק עוף של סבתא/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'מרק עוף של סבתא' })).toBeVisible();
  await expect(page.getByText('בשרי', { exact: true }).first()).toBeVisible();

  // Undo, after a reload (the copy is kept in this tab).
  await page.goto('/#/advisor');
  await page.reload();
  await page.getByRole('radio', { name: MODE }).check();
  await page.getByTestId('bulk-panel').getByRole('button', { name: 'ביטול השינויים האחרונים' }).click();
  await expect(page.getByTestId('bulk-result')).toContainText('שוחזרו 1, דולגו 0.');
  await expect.poll(async () => (await doc(R.soup))?.version?.integerValue).toBe('5');
  const back = await doc(R.soup);
  expect(back?.kashrut?.nullValue).toBeNull();
  expect(back?.profile?.nullValue).toBeNull();
  await expect(page.getByTestId('bulk-panel').getByRole('button', { name: 'ביטול השינויים האחרונים' })).toHaveCount(0);
});

test('an editor does not see the mode', async ({ page }) => {
  await as(page, EDITOR, 'editor');
  await page.getByRole('link', { name: 'יועץ', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'חיפוש לפי רעיון' })).toBeVisible();
  await expect(page.getByRole('radio', { name: MODE })).toHaveCount(0);
});

test('a viewer does not see the mode', async ({ page }) => {
  await as(page, VIEWER, 'viewer');
  await page.getByRole('link', { name: 'יועץ', exact: true }).click();
  await expect(page.getByRole('radio', { name: 'חיפוש לפי רעיון' })).toBeVisible();
  await expect(page.getByRole('radio', { name: MODE })).toHaveCount(0);
});
