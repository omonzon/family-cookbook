import AxeBuilder from '@axe-core/playwright';
import type { Browser, BrowserContext, Page } from '@playwright/test';
import { expect, test } from './support/csp';
import { formatViolations } from '../src/layout-guards/format';
import { adminGet, adminMerge, adminSet, emailLinkFor, originOf, requestAndOpenLink, resetEmulators, seedCreators, signIn, uidOf } from './support/emulator';
import { runGuards } from './support/guards';

// Phase 1 flows against the Auth + Firestore emulators (PLAN.md §4.1, §6).
// Serial: the file resets the emulators once and the flows build on unique accounts.
test.describe.configure({ mode: 'serial' });

const SAVTA = 'savta.ruchama@example.com'; // allowlisted creator
const DODA = 'doda.shoshana@example.com'; // allowlisted creator (second family)
const NECHDA = 'nechda@example.co.il'; // invited
const STRANGER = 'zar@example.com';

test.beforeAll(async () => {
  await resetEmulators();
  await seedCreators([SAVTA, DODA]);
});

async function newPage(browser: Browser, watch: (ctx: BrowserContext) => Promise<void>): Promise<Page> {
  const ctx = await browser.newContext({ locale: 'he-IL' });
  await watch(ctx); // every "device" fails the test on a CSP violation, not just the default page
  return ctx.newPage();
}

/** Phase 8a: a brand-new user accepts the terms on the consent screen. */
async function acceptConsentInUi(page: Page) {
  await expect(page.getByRole('heading', { level: 1, name: 'לפני שמתחילים' })).toBeVisible();
  await page.getByLabel(/קראתי ואני מסכים\/ה/).check();
  await page.getByRole('button', { name: 'אישור והמשך' }).click();
  await expect(page.locator('[data-consent-gate]')).toHaveCount(0);
}

async function createFamily(page: Page, name: string) {
  await page.getByLabel('שם המשפחה').fill(name);
  await page.getByRole('button', { name: 'יצירת הספר' }).click();
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible();
}

async function invite(page: Page, email: string, role: 'editor' | 'viewer'): Promise<string> {
  await page.getByRole('link', { name: 'ניהול המשפחה' }).click();
  await page.getByLabel('המייל של המוזמן/ת').fill(email);
  await page.getByLabel('הרשאה', { exact: true }).selectOption(role);
  await page.getByRole('button', { name: 'יצירת קישור הזמנה' }).click();
  const link = (await page.getByTestId('invite-link').textContent())?.trim() ?? '';
  expect(link).toMatch(/#\/invite\/[A-Za-z0-9]+\/[A-Za-z0-9]{20}$/);
  await page.getByRole('link', { name: 'חזרה לספר' }).click();
  return link;
}

async function checkLayoutAndA11y(page: Page, label: string) {
  const report = await runGuards(page);
  expect(report.violations, `${label}\n${formatViolations(report.violations)}`).toEqual([]);
  // preload: false stops axe re-fetching cross-origin stylesheets with XHR, which the CSP rightly
  // blocks; it only feeds css-orientation-lock. (The fonts are self-hosted since UX D3, so none is
  // left today; the option stays for any outside stylesheet and costs nothing.)
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .options({ preload: false })
    .analyze();
  const serious = axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`);
  expect(serious, label).toEqual([]);
}

test('Google sign-in popup (Auth emulator widget) works under the CSP', async ({ page }) => {
  await page.goto('/');
  const popupOpened = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'המשך עם Google' }).click();
  const popup = await popupOpened;
  // The widget shows "Add new account" before its (unpkg) script wires the click; wait for load.
  await popup.waitForLoadState('load');
  await popup.locator('#add-account-button').click();
  await popup.locator('#email-input').fill('saba.google@example.com');
  await popup.locator('#display-name-input').fill('סבא יוסף');
  await popup.locator('#sign-in').click();
  // Back in the app: signed in; the terms come first (Phase 8a), then no family yet (not an allowlisted creator).
  await expect(page.getByRole('button', { name: 'הגדרות' })).toBeVisible();
  await acceptConsentInUi(page);
  await expect(page.getByText('הספר פתוח רק בהזמנה')).toBeVisible();
});

test('quota exhausted: a friendly message that points to Google', async ({ page }) => {
  await page.route('**/accounts:sendOobCode**', (route) =>
    route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: { code: 400, message: 'QUOTA_EXCEEDED' } }) }),
  );
  await page.goto('/');
  await page.getByLabel('כתובת מייל').fill(SAVTA);
  await page.getByRole('button', { name: 'שלחו לי קישור כניסה' }).click();
  await expect(page.getByRole('alert')).toContainText('מכסת המיילים היומית');
  await expect(page.getByRole('alert')).toContainText('Google');
});

test('email link opened on another device asks for the email again', async ({ page, browser, csp }) => {
  await page.goto('/');
  await page.getByLabel('כתובת מייל').fill(STRANGER);
  await page.getByRole('button', { name: 'שלחו לי קישור כניסה' }).click();
  await expect(page.getByText('שלחנו קישור כניסה')).toBeVisible();
  const link = await emailLinkFor(STRANGER, originOf(page));

  const other = await newPage(browser, csp.watch); // no localStorage: a different device
  await other.goto(link);
  await expect(other.getByText('פתחתם את הקישור במכשיר אחר')).toBeVisible();
  await other.getByLabel('כתובת מייל').fill(STRANGER.toUpperCase());
  await other.getByRole('button', { name: 'כניסה' }).click();
  // Signed in, link params gone from the address bar, and a stranger sees no family and no create form.
  await acceptConsentInUi(other);
  await expect(other.getByRole('heading', { name: 'ברוכים הבאים' })).toBeVisible();
  expect(other.url()).not.toContain('oobCode');
  await expect(other.getByText('הספר פתוח רק בהזמנה')).toBeVisible();
  await expect(other.getByLabel('שם המשפחה')).toHaveCount(0);

  // A used link cannot be reused.
  const third = await newPage(browser, csp.watch);
  await third.goto(link);
  await third.getByLabel('כתובת מייל').fill(STRANGER);
  await third.getByRole('button', { name: 'כניסה' }).click();
  await expect(third.getByRole('alert')).toContainText('הקישור');
});

test('creator makes a family, invites a viewer; the viewer joins and cannot write', async ({ page, browser, csp }) => {
  await signIn(page, SAVTA);
  await createFamily(page, 'משפחת כהן');
  await page.getByRole('link', { name: 'מתכון חדש' }).click();
  await page.getByLabel('שם המתכון').fill('עוּגַת שְׁמָרִים של סבתא');
  await page.getByRole('button', { name: 'שמירת המתכון' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'עוּגַת שְׁמָרִים של סבתא' })).toBeVisible();
  await page.getByRole('link', { name: 'חזרה לספר' }).click();
  await expect(page.getByRole('list', { name: 'רשימת מתכונים' })).toContainText('עוּגַת שְׁמָרִים של סבתא');
  const link = await invite(page, NECHDA, 'viewer');
  await checkLayoutAndA11y(page, 'owner family home');

  // The invitee opens the invite before signing in; after the email round trip they land back on it.
  const nechda = await newPage(browser, csp.watch);
  await nechda.goto(link);
  await expect(nechda.getByText('קיבלתם הזמנה לספר מתכונים משפחתי')).toBeVisible();
  await requestAndOpenLink(nechda, NECHDA);
  // Every invite asks first: "להצטרף לספר X בתור Y?", with join and cancel.
  await expect(nechda.getByText('להצטרף לספר')).toContainText('משפחת כהן');
  await expect(nechda.getByText('להצטרף לספר')).toContainText('צפייה בלבד');
  await expect(nechda.getByRole('button', { name: 'ביטול' })).toBeVisible();
  await checkLayoutAndA11y(nechda, 'invite page');
  await nechda.getByRole('button', { name: 'הצטרפות לספר' }).click();
  await nechda.getByRole('link', { name: 'לספר' }).click();

  await expect(nechda.getByRole('heading', { level: 1, name: 'משפחת כהן' })).toBeVisible();
  await expect(nechda.getByText('יש לך הרשאת צפייה')).toBeVisible();
  await expect(nechda.getByRole('list', { name: 'רשימת מתכונים' })).toContainText('עוּגַת שְׁמָרִים של סבתא');
  await expect(nechda.getByRole('link', { name: 'מתכון חדש' })).toHaveCount(0);
  await checkLayoutAndA11y(nechda, 'viewer family home');

  // The invite is one-time: opening it again says "already a member", and it is marked used.
  await nechda.goto(link);
  await expect(nechda.getByText('אתם כבר חברים בספר הזה')).toBeVisible();
  const inviteId = link.split('/').pop() ?? '';
  const familyId = link.split('/').slice(-2)[0] ?? '';
  const inv = await adminGet(`families/${familyId}/invites/${inviteId}`);
  expect(inv?.usedBy?.stringValue).toBeTruthy();

  // Owner promotes the viewer to editor; the add form appears for them live.
  await page.getByRole('link', { name: 'ניהול המשפחה' }).click();
  await page.getByLabel(/הרשאה של/).selectOption('editor');
  await checkLayoutAndA11y(page, 'owner settings');
  await nechda.goto('/#/');
  await expect(nechda.getByRole('link', { name: 'מתכון חדש' })).toBeVisible();
});

test('an invite for another email is refused', async ({ page, browser, csp }) => {
  await signIn(page, SAVTA);
  const link = await invite(page, 'someone.else@example.com', 'editor');
  const zar = await newPage(browser, csp.watch);
  await signIn(zar, STRANGER);
  await zar.goto(link);
  await expect(zar.getByRole('alert')).toContainText('ההזמנה לא זמינה');
  await expect(zar.getByRole('button', { name: 'הצטרפות לספר' })).toHaveCount(0);
});

test('a member of two families switches between them and the choice persists', async ({ page, browser, csp }) => {
  // Doda creates a second family and invites Savta as editor.
  const doda = await newPage(browser, csp.watch);
  await signIn(doda, DODA);
  await createFamily(doda, 'הצד של אבא');
  const link = await invite(doda, SAVTA, 'editor');

  await signIn(page, SAVTA);
  await page.goto(link);
  await page.getByRole('button', { name: 'הצטרפות לספר' }).click();
  await page.getByRole('link', { name: 'לספר' }).click();

  const switcher = page.getByLabel('ספר משפחתי');
  await expect(switcher).toBeVisible();
  await switcher.selectOption({ label: 'הצד של אבא' });
  await expect(page.getByRole('heading', { level: 1, name: 'הצד של אבא' })).toBeVisible();
  await expect(page.getByText('התפקיד שלך: עורך/ת')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'הצד של אבא' })).toBeVisible();

  await switcher.selectOption({ label: 'משפחת כהן' });
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת כהן' })).toBeVisible();
  await expect(page.getByText('התפקיד שלך: מנהל/ת')).toBeVisible();
  await checkLayoutAndA11y(page, 'switcher');
});

// 1113b item 3: inviting and opening a new family from the family menu, end to end.
const GISA = 'gisa.chadasha@example.co.il'; // invited to the new book; not a creator

test('family menu (1113b): open another book, switch, invite to it, the invitee joins; a non-creator learns who can add them', async ({ page, browser, csp }) => {
  test.setTimeout(120_000);
  // Savta (a creator) owns משפחת כהן and edits הצד של אבא. She opens a third book from the menu.
  await signIn(page, SAVTA);
  await page.getByRole('button', { name: 'משפחה', exact: true }).click();
  const menu = page.getByTestId('family-menu');
  await expect(menu).toContainText('הספר הפתוח');
  await checkLayoutAndA11y(page, 'family menu open');
  await menu.getByRole('link', { name: 'פתיחת ספר משפחתי חדש' }).click();
  await expect(page.getByTestId('family-menu')).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'ספר משפחתי חדש' })).toBeVisible();
  await checkLayoutAndA11y(page, 'new family (creator)');
  await createFamily(page, 'הצד של סבתא');

  // Switching between the three books.
  const switcher = page.getByLabel('ספר משפחתי');
  await expect(switcher.locator('option')).toHaveCount(3);
  await switcher.selectOption({ label: 'משפחת כהן' });
  await expect(page.getByRole('heading', { level: 1, name: 'משפחת כהן' })).toBeVisible();
  await switcher.selectOption({ label: 'הצד של סבתא' });
  await expect(page.getByRole('heading', { level: 1, name: 'הצד של סבתא' })).toBeVisible();

  // Invite to the new book, from the menu: email, role, copy the link.
  await page.getByRole('button', { name: 'משפחה', exact: true }).click();
  await page.getByTestId('family-menu').getByRole('link', { name: 'הזמנה לספר הצד של סבתא' }).click();
  await page.getByLabel('המייל של המוזמן/ת').fill(GISA);
  await page.getByLabel('הרשאה', { exact: true }).selectOption('editor');
  await page.getByRole('button', { name: 'יצירת קישור הזמנה' }).click();
  const link = (await page.getByTestId('invite-link').textContent())?.trim() ?? '';
  expect(link).toMatch(/#\/invite\/[A-Za-z0-9]+\/[A-Za-z0-9]{20}$/);

  // Gisa joins and lands in that book.
  const gisa = await newPage(browser, csp.watch);
  await signIn(gisa, GISA);
  await gisa.goto(link);
  await expect(gisa.getByText('הצד של סבתא').first()).toBeVisible();
  await gisa.getByRole('button', { name: 'הצטרפות לספר' }).click();
  await gisa.getByRole('link', { name: 'לספר' }).click();
  await expect(gisa.getByRole('heading', { level: 1, name: 'הצד של סבתא' })).toBeVisible();
  await expect(gisa.getByText('התפקיד שלך: עורך/ת')).toBeVisible();

  // She isn't the owner (no invite button) nor a creator: the new-book page says who can add her.
  await gisa.getByRole('button', { name: 'משפחה', exact: true }).click();
  const gMenu = gisa.getByTestId('family-menu');
  await expect(gMenu).toContainText('רק מנהל/ת הספר יכול/ה להזמין');
  await expect(gMenu.getByRole('link', { name: /^הזמנה ל/ })).toHaveCount(0);
  await gMenu.getByRole('link', { name: 'פתיחת ספר משפחתי חדש' }).click();
  await expect(gisa.getByTestId('not-creator')).toContainText(GISA);
  await expect(gisa.getByTestId('not-creator')).toContainText('מנהל/ת את האפליקציה');
  await expect(gisa.getByLabel('שם המשפחה')).toHaveCount(0);
  for (const width of [360, 768, 1440]) {
    await gisa.setViewportSize({ width, height: 900 });
    await checkLayoutAndA11y(gisa, `new family (not a creator) @${width}px`);
  }
  await gisa.goto('/#/');
  await gisa.setViewportSize({ width: 360, height: 800 });
  await gisa.getByRole('button', { name: 'משפחה', exact: true }).click();
  await checkLayoutAndA11y(gisa, 'family menu @360px');
  await gisa.context().close();
});

test('theme and text size follow the user to another device', async ({ page, browser, csp }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await signIn(page, DODA);
  await page.getByRole('button', { name: 'הגדרות' }).click();
  await page.getByRole('radio', { name: 'כהה' }).check({ force: true });
  // Wait for each step to be applied before the next click: a click that lands while the page is still
  // re-rendering from the previous one was lost (CI flake: 20px instead of 24px after three clicks).
  for (const px of ['18px', '20px', '24px']) {
    await page.getByRole('button', { name: 'הגדלת הטקסט' }).click();
    await expect(page.locator('html')).toHaveCSS('font-size', px);
  }
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('html')).toHaveCSS('font-size', '24px');

  const laptop = await newPage(browser, csp.watch);
  await laptop.emulateMedia({ colorScheme: 'light' });
  await signIn(laptop, DODA);
  await expect(laptop.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(laptop.locator('html')).toHaveCSS('font-size', '24px');
  await checkLayoutAndA11y(laptop, 'family home dark 150%');
});

// Several managers and leaving: the creator names a second manager, who then has the powers; the creator
// may leave only once another manager exists, and ownerUid moves to that manager in the same batch.
const MIRI = 'miri.menahelet@example.com'; // creator
const ABA = 'aba.yehuda@example.com'; // joins as editor, becomes a manager

test('several managers: promote, demote is refused for the creator, the creator leaves and ownerUid moves', async ({ page, browser, csp }) => {
  await seedCreators([MIRI]);
  await signIn(page, MIRI);
  await createFamily(page, 'משפחת מנהלים');
  const link = await invite(page, ABA, 'editor');
  const familyId = link.split('/').slice(-2)[0] ?? '';

  const aba = await newPage(browser, csp.watch);
  await signIn(aba, ABA);
  await aba.goto(link);
  await aba.getByRole('button', { name: 'הצטרפות לספר' }).click();
  await aba.getByRole('link', { name: 'לספר' }).click();
  await aba.goto('/#/family');
  await expect(aba.getByRole('heading', { level: 1, name: 'חברי משפחת מנהלים' })).toBeVisible();
  const abaUid = await uidOf(aba);
  const miriUid = await uidOf(page);

  // The only manager cannot leave: the button is off and says why.
  await page.goto('/#/family');
  const leaveBtn = page.getByRole('button', { name: 'עזיבת הספר' });
  await expect(leaveBtn).toBeDisabled();
  await expect(page.getByText('אין מנהל/ת נוסף/ת')).toBeVisible();

  // The creator makes Aba a manager; Aba's page turns into the managers' page live.
  await page.getByLabel(/הרשאה של/).selectOption('owner');
  await expect(aba.getByRole('heading', { level: 1, name: 'ניהול משפחת מנהלים' })).toBeVisible();
  expect((await adminGet(`families/${familyId}/members/${abaUid}`))?.role?.stringValue).toBe('owner');

  // Nobody can demote the creator; the creator can demote Aba (offered on Aba's row only).
  await expect(aba.getByRole('button', { name: /הורדה לעורך\/ת/ })).toHaveCount(0);
  await expect(aba.getByText('יוצר/ת הספר')).toBeVisible();
  await expect(page.getByRole('button', { name: /הורדה לעורך\/ת: / })).toHaveCount(1);
  for (const [width, height] of [[390, 844], [768, 1024], [1280, 800]] as const) {
    await page.setViewportSize({ width, height });
    await checkLayoutAndA11y(page, `managers settings @${width}px`);
  }

  // Now the creator may leave. The same batch moves ownerUid to Aba and removes the creator's own docs.
  await adminSet(`families/${familyId}/favorites/${miriUid}`, { recipeIds: [], schemaVersion: 1 });
  await expect(leaveBtn).toBeEnabled();
  page.once('dialog', (d) => void d.accept());
  await leaveBtn.click();
  await expect.poll(async () => (await adminGet(`families/${familyId}`))?.ownerUid?.stringValue).toBe(abaUid);
  expect(await adminGet(`families/${familyId}/members/${miriUid}`)).toBeNull();
  expect(await adminGet(`families/${familyId}/favorites/${miriUid}`)).toBeNull();

  // Aba is alone as manager now, so Aba cannot leave.
  await aba.reload();
  await expect(aba.getByRole('button', { name: 'עזיבת הספר' })).toBeDisabled();
  await aba.context().close();
});

// "שליחה מחדש": a pending (here: expired) invite is replaced by a fresh link, the old link stops working.
const RUTI = 'ruti.mazkirah@example.com'; // creator of the book with the re-sent invite
const SABTA = 'sabta.rivka@example.com'; // invited, link sent again
test('re-invite: an expired invite is sent again with a new link; the old link no longer works', async ({ page, browser, csp }) => {
  await seedCreators([RUTI]);
  await signIn(page, RUTI);
  await createFamily(page, 'משפחת הזמנות');
  const oldLink = await invite(page, SABTA, 'editor');
  const familyId = oldLink.split('/').slice(-2)[0] ?? '';
  const oldId = oldLink.split('/').pop() ?? '';
  // Make it expire in the past (admin write), so the screen shows "פג תוקף".
  await adminMerge(`families/${familyId}/invites/${oldId}`, { expiresAt: new Date(Date.now() - 86_400_000) });

  await page.goto('/#/family');
  await expect(page.getByText('פג תוקף')).toBeVisible();
  for (const [width, height] of [[390, 844], [768, 1024], [1280, 800]] as const) {
    await page.setViewportSize({ width, height });
    await checkLayoutAndA11y(page, `pending invites @${width}px`);
  }
  await page.getByRole('button', { name: `שליחה מחדש: ${SABTA}` }).click();
  const newLink = (await page.getByTestId('resent-invite').getByTestId('invite-link').textContent())?.trim() ?? '';
  expect(newLink).toMatch(/#\/invite\/[A-Za-z0-9]+\/[A-Za-z0-9]{20}$/);
  expect(newLink).not.toBe(oldLink);
  expect(await adminGet(`families/${familyId}/invites/${oldId}`)).toBeNull();
  const fresh = await adminGet(`families/${familyId}/invites/${newLink.split('/').pop()}`);
  expect(fresh?.email?.stringValue).toBe(SABTA);
  expect(fresh?.role?.stringValue).toBe('editor');
  await expect(page.getByText('פג תוקף')).toHaveCount(0);

  // The old link is dead, the new one works.
  const sabta = await newPage(browser, csp.watch);
  await signIn(sabta, SABTA);
  await sabta.goto(oldLink);
  await expect(sabta.getByRole('alert')).toContainText('ההזמנה לא זמינה');
  await sabta.goto(newLink);
  await sabta.getByRole('button', { name: 'הצטרפות לספר' }).click();
  await sabta.getByRole('link', { name: 'לספר' }).click();
  await expect(sabta.getByRole('heading', { level: 1, name: 'משפחת הזמנות' })).toBeVisible();

  // Once used, an invite is no longer offered for sending again.
  await page.reload();
  await expect(page.getByRole('button', { name: /שליחה מחדש/ })).toHaveCount(0);
  await sabta.context().close();
});

// Item 5: a manager invites a person to open a NEW book of their own. The invitee is not on the creators
// allowlist, becomes the manager of the new book, and the inviter is not a member of it.
// The test opens its own book with its own manager, so it passes when run alone (`family.spec.ts:<line>`,
// `--last-failed`) too: borrowing the previous test's manager left it in a reset emulator with no book.
const SARA = 'sara.hadasha@example.com'; // not a creator
const NOGA = 'noga.menahelet@example.com'; // creator and manager of the book that sends the invite
test('a manager invites someone to open their own book; re-send and revoke work', async ({ page, browser, csp }) => {
  await seedCreators([NOGA]);
  await signIn(page, NOGA);
  await createFamily(page, 'משפחת נגה');
  await page.goto('/#/family');
  const panel = page.getByRole('heading', { name: 'הזמנה לפתוח ספר משפחתי משלהם' });
  await expect(panel).toBeVisible();
  await page.getByLabel('המייל של מי שיפתחו ספר').fill(SARA);
  await page.getByRole('button', { name: 'יצירת קישור לפתיחת ספר' }).click();
  const link = (await page.getByTestId('book-invite-link').getByTestId('invite-link').textContent())?.trim() ?? '';
  expect(link).toMatch(/#\/book-invite\/[A-Za-z0-9]{20}$/);
  const oldId = link.split('/').pop() ?? '';
  for (const [width, height] of [[390, 844], [768, 1024], [1280, 800]] as const) {
    await page.setViewportSize({ width, height });
    await checkLayoutAndA11y(page, `book invites @${width}px`);
  }

  // Re-send: a new link, the old one is gone.
  await page.getByRole('button', { name: `שליחה מחדש של ההזמנה לספר: ${SARA}` }).click();
  await expect(page.getByTestId('book-invite-link').getByTestId('invite-link')).not.toHaveText(link);
  const newLink = (await page.getByTestId('book-invite-link').getByTestId('invite-link').textContent())?.trim() ?? '';
  const newId = newLink.split('/').pop() ?? '';
  expect(newId).not.toBe(oldId);
  expect(await adminGet(`familyInvites/${oldId}`)).toBeNull();

  // Sara (not a creator) opens the link: the old one is dead, the new one opens a book.
  const sara = await newPage(browser, csp.watch);
  await signIn(sara, SARA);
  await sara.goto(link);
  await expect(sara.getByRole('alert')).toContainText('ההזמנה לא זמינה');
  await sara.goto(newLink);
  await expect(sara.getByRole('heading', { level: 1, name: 'פתיחת ספר משפחתי משלכם' })).toBeVisible();
  for (const [width, height] of [[390, 844], [768, 1024], [1280, 800]] as const) {
    await sara.setViewportSize({ width, height });
    await checkLayoutAndA11y(sara, `book invite page @${width}px`);
  }
  await sara.getByLabel('שם המשפחה').fill('משפחת שרה');
  await sara.getByRole('button', { name: 'פתיחת הספר' }).click();
  await sara.getByRole('link', { name: 'לספר' }).click();
  await expect(sara.getByRole('heading', { level: 1, name: 'משפחת שרה' })).toBeVisible();
  await expect(sara.getByText('התפקיד שלך: מנהל/ת')).toBeVisible();

  const saraUid = await uidOf(sara);
  const managerUid = await uidOf(page);
  const inv = await adminGet(`familyInvites/${newId}`);
  expect(inv?.usedBy?.stringValue).toBe(saraUid);
  const newFamilyId = inv?.familyId?.stringValue ?? '';
  expect(newFamilyId).toBeTruthy();
  expect((await adminGet(`families/${newFamilyId}`))?.ownerUid?.stringValue).toBe(saraUid);
  expect((await adminGet(`families/${newFamilyId}/members/${saraUid}`))?.role?.stringValue).toBe('owner');
  expect(await adminGet(`families/${newFamilyId}/members/${managerUid}`)).toBeNull(); // the inviter is not a member

  // Used: no longer offered for re-sending, listed as opened. A second use of the link fails.
  await page.reload();
  await expect(page.getByRole('button', { name: /שליחה מחדש של ההזמנה לספר/ })).toHaveCount(0);
  await expect(page.getByText('כבר פתחו ספר')).toContainText(SARA);
  await sara.goto(newLink);
  await expect(sara.getByRole('alert')).toContainText('ההזמנה לא זמינה');

  // Revoke: an invite to someone else can be cancelled, and then its link is dead.
  await page.getByLabel('המייל של מי שיפתחו ספר').fill('dodi.nechemia@example.com');
  await page.getByRole('button', { name: 'יצירת קישור לפתיחת ספר' }).click();
  const revoked = (await page.getByTestId('book-invite-link').getByTestId('invite-link').textContent())?.trim().split('/').pop() ?? '';
  await page.getByRole('button', { name: 'ביטול ההזמנה לספר: dodi.nechemia@example.com' }).click();
  await expect.poll(() => adminGet(`familyInvites/${revoked}`)).toBeNull();
  await sara.context().close();
});

// Item 6: an editor sends recipes to the email of another book's manager; the manager claims them into
// their book, unticks one and saves the rest; the sender's outbox shows how many were saved.
test('recipes sent to another family: claim, untick one, save; the outbox shows the result', async ({ page, browser, csp }) => {
  test.setTimeout(120_000);
  const TITLES = ['עוגת תפוחים של סבתא', 'קוגל תפוחי אדמה'];
  await signIn(page, SABTA); // editor of משפחת הזמנות (joined in the re-invite test)
  await page.goto('/#/');
  for (const title of TITLES) {
    await page.getByRole('link', { name: 'מתכון חדש' }).click();
    await page.getByLabel('שם המתכון').fill(title);
    await page.getByRole('button', { name: 'שמירת המתכון' }).click();
    await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
    await page.getByRole('link', { name: 'חזרה לספר' }).click();
  }

  // Send both to Sara's address (the manager of משפחת שרה). The answer is the same for any address.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'שליחה לספר אחר' }).click();
  await page.getByLabel('המייל של מנהל/ת הספר המקבל').fill(SARA);
  await checkLayoutAndA11y(page, 'send dialog @390px');
  await page.getByRole('button', { name: 'שליחת 2 מתכונים' }).click();
  await expect(page.getByTestId('transfer-sent')).toBeVisible();

  // Sara sees the notice, claims the transfer into her book, unticks the second recipe, saves.
  const sara = await newPage(browser, csp.watch);
  await signIn(sara, SARA);
  await sara.goto('/#/');
  await expect(sara.getByTestId('transfers-banner')).toBeVisible();
  await sara.getByTestId('transfers-banner').getByRole('button', { name: 'צפייה ואישור' }).click();
  await sara.getByRole('button', { name: 'קבלה לספר' }).click();
  await sara.getByRole('dialog').getByRole('button', { name: 'צפייה ואישור' }).click();
  const list = sara.getByTestId('transfer-recipes');
  await expect(list).toContainText(TITLES[0] ?? '');
  await expect(sara.getByRole('checkbox', { name: /בחירת הכול/ })).toBeChecked();
  for (const [width, height] of [[390, 844], [768, 1024], [1280, 800]] as const) {
    await sara.setViewportSize({ width, height });
    await checkLayoutAndA11y(sara, `transfer approval dialog @${width}px`);
  }
  await list.getByRole('checkbox', { name: TITLES[1] ?? '' }).uncheck();
  await sara.getByRole('button', { name: 'שמירה בספר (1)' }).click();
  await expect(sara.getByTestId('transfer-accepted')).toBeVisible();

  // The saved copy is in her book (and only the ticked one); nothing was saved for the unticked one.
  await sara.goto('/#/');
  await expect(sara.getByRole('list', { name: 'רשימת מתכונים' })).toContainText(TITLES[0] ?? '');
  await expect(sara.getByRole('list', { name: 'רשימת מתכונים' })).not.toContainText(TITLES[1] ?? '');
  await expect(sara.getByTestId('transfers-banner')).toHaveCount(0);

  // The sender's outbox shows the result.
  await page.goto('/#/family');
  await expect(page.getByTestId('outbox-row')).toContainText('נשמר מתכון אחד');
  await sara.context().close();
});
