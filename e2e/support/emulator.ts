import { expect, type Page } from '@playwright/test';
import { E2E_PORTS, e2eOrigin } from '../../scripts/e2e-ports.mjs';
import { LEGAL_VERSION } from '../../src/legal/content';

// Helpers for the Firebase emulators (demo project: never touches real data).
export const PROJECT = 'demo-my-family-cooks';
const AUTH = e2eOrigin(E2E_PORTS.auth);
const FIRESTORE = e2eOrigin(E2E_PORTS.firestore);

/** Playwright waits for one port only; the emulators open theirs one after another. */
async function waitForEmulators(): Promise<void> {
  await expect
    .poll(
      async () => {
        const up = await Promise.all([AUTH, FIRESTORE].map((u) => fetch(u).then(() => true, () => false)));
        return up.every(Boolean);
      },
      { timeout: 60_000, intervals: [250, 500, 1000] },
    )
    .toBe(true);
}

export async function resetEmulators(): Promise<void> {
  await waitForEmulators();
  await fetch(`${FIRESTORE}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, { method: 'DELETE' });
  await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/accounts`, { method: 'DELETE' });
}

/** Adds creators to config/app with admin privileges ("Bearer owner" bypasses rules in the emulator). */
export async function seedCreators(emails: string[]): Promise<void> {
  // An atomic array union, not a replace: spec files that run in parallel each add their own
  // creators, and one must never drop another's (that raced between photos and the matrix setup).
  const res = await fetch(`${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents:commit`, {
    method: 'POST',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      writes: [
        {
          transform: {
            document: `projects/${PROJECT}/databases/(default)/documents/config/app`,
            fieldTransforms: [{ fieldPath: 'creators', appendMissingElements: { values: emails.map((e) => ({ stringValue: e })) } }],
          },
        },
      ],
    }),
  });
  if (!res.ok) throw new Error(`seed config/app failed: ${res.status}`);
}

/** Reads a document with admin privileges; returns the raw REST fields. */
export async function adminGet(path: string): Promise<Record<string, { stringValue?: string; doubleValue?: number; integerValue?: string }> | null> {
  const res = await fetch(`${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`, {
    headers: { Authorization: 'Bearer owner' },
  });
  if (res.status === 404) return null;
  return ((await res.json()) as { fields: Record<string, never> }).fields;
}

/** The sign-in link the app would have received by email (latest one for this address). */
export async function emailLinkFor(email: string, origin: string): Promise<string> {
  let code: string | undefined;
  await expect
    .poll(async () => {
      const res = await fetch(`${AUTH}/emulator/v1/projects/${PROJECT}/oobCodes`);
      const { oobCodes } = (await res.json()) as { oobCodes: { email: string; oobCode: string; requestType: string }[] };
      code = oobCodes.filter((c) => c.email === email && c.requestType === 'EMAIL_SIGNIN').pop()?.oobCode;
      return code;
    })
    .toBeTruthy();
  return `${origin}/?mode=signIn&lang=he&oobCode=${code}&apiKey=demo-api-key`;
}

export function originOf(page: Page): string {
  return new URL(page.url()).origin;
}

/**
 * Requests a link on the current page (sign-in form must be visible) and opens it. Phase 8a: by
 * default the new session's user is recorded as having accepted the current terms (admin write),
 * so flows that aren't about consent skip the consent screen; e2e/phase8.spec.ts passes
 * `{ consent: false }` to test the screen itself.
 */
export async function requestAndOpenLink(page: Page, email: string, opts: { consent?: boolean } = {}): Promise<void> {
  await page.getByLabel('כתובת מייל').fill(email);
  await page.getByRole('button', { name: 'שלחו לי קישור כניסה' }).click();
  await expect(page.getByText('שלחנו קישור כניסה')).toBeVisible();
  await page.goto(await emailLinkFor(email, originOf(page)));
  if (opts.consent !== false) await acceptLegalAsAdmin(page);
}

export async function signIn(page: Page, email: string, opts: { consent?: boolean } = {}): Promise<void> {
  await page.goto('/');
  await requestAndOpenLink(page, email, opts);
  await expect(page.getByRole('button', { name: 'הגדרות' })).toBeVisible();
}

/** Merges fields into a document with admin privileges (only the named top-level fields change). */
export async function adminMerge(path: string, data: Record<string, unknown>): Promise<void> {
  const mask = Object.keys(data)
    .map((f) => `updateMask.fieldPaths=${encodeURIComponent(f)}`)
    .join('&');
  const res = await fetch(`${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${path}?${mask}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: (toRest(data).mapValue as { fields: unknown }).fields }),
  });
  if (!res.ok) throw new Error(`adminMerge ${path} failed: ${res.status} ${await res.text()}`);
}

/**
 * Records consent to the current LEGAL_VERSION for the user signed in on `page` (admin write, as
 * if they had pressed "אישור והמשך"), then waits for the consent screen to be gone.
 */
export async function acceptLegalAsAdmin(page: Page, version: string = LEGAL_VERSION): Promise<void> {
  await expect(page.getByRole('button', { name: 'הגדרות' })).toBeVisible();
  let uid = '';
  await expect.poll(async () => (uid = await uidOf(page))).not.toBe('');
  await adminMerge(`users/${uid}`, { legal: { version, acceptedAt: new Date() } });
  await expect(page.locator('[data-consent-gate]')).toHaveCount(0);
}

type RestValue = Record<string, unknown>;
/** Encodes a JS value as a Firestore REST value (admin writes in tests). */
export function toRest(v: unknown): RestValue {
  if (v === null || v === undefined) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'string') return { stringValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toRest) } };
  return { mapValue: { fields: Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, toRest(x)])) } };
}

/** Writes (replaces) a document with admin privileges. */
export async function adminSet(path: string, data: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: (toRest(data).mapValue as { fields: unknown }).fields }),
  });
  if (!res.ok) throw new Error(`adminSet ${path} failed: ${res.status} ${await res.text()}`);
}

/** Deletes a document with admin privileges (a missing one is fine). */
export async function adminDelete(path: string): Promise<void> {
  const res = await fetch(`${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/${path}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer owner' },
  });
  if (!res.ok && res.status !== 404) throw new Error(`adminDelete ${path} failed: ${res.status} ${await res.text()}`);
}

/** The family a member (by email) belongs to, found with an admin collection-group query. */
export async function adminFamilyIdOf(email: string): Promise<string> {
  const res = await fetch(`${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents:runQuery`, {
    method: 'POST',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'members', allDescendants: true }],
        where: { fieldFilter: { field: { fieldPath: 'email' }, op: 'EQUAL', value: { stringValue: email } } },
      },
    }),
  });
  const rows = (await res.json()) as { document?: { name: string } }[];
  const name = rows.find((r) => r.document)?.document?.name ?? '';
  const m = /\/families\/([^/]+)\/members\//.exec(name);
  if (!m?.[1]) throw new Error(`no family for ${email}`);
  return m[1];
}

/** The labels of an option list's live items in the server's order (order, then label), as the app sorts them. */
export async function adminOptionLabelsInOrder(familyId: string, list: string): Promise<string[]> {
  const res = await fetch(`${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/families/${familyId}/options/${list}/items?pageSize=300`, {
    headers: { Authorization: 'Bearer owner' },
  });
  type Num = { integerValue?: string; doubleValue?: number };
  const body = (await res.json()) as { documents?: { fields: { label?: { stringValue: string }; order?: Num; archived?: { booleanValue?: boolean } } }[] };
  return (body.documents ?? [])
    .filter((d) => !d.fields.archived?.booleanValue)
    .map((d) => ({ label: d.fields.label?.stringValue ?? '', order: Number(d.fields.order?.integerValue ?? d.fields.order?.doubleValue ?? 0) }))
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, 'he'))
    .map((x) => x.label);
}

/** All items of an option list: id, label and systemKey. */
export async function adminListOptions(familyId: string, list: string): Promise<{ id: string; label: string; systemKey: string | null }[]> {
  const res = await fetch(`${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents/families/${familyId}/options/${list}/items?pageSize=300`, {
    headers: { Authorization: 'Bearer owner' },
  });
  const body = (await res.json()) as { documents?: { name: string; fields: { label?: { stringValue: string }; systemKey?: { stringValue?: string } } }[] };
  return (body.documents ?? []).map((d) => ({
    id: d.name.split('/').pop() ?? '',
    label: d.fields.label?.stringValue ?? '',
    systemKey: d.fields.systemKey?.stringValue ?? null,
  }));
}

/** The signed-in user's uid, read from Firebase Auth's IndexedDB in the page. */
export async function uidOf(page: Page): Promise<string> {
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

/** Copies a document (raw REST fields) to another path, replacing some fields (admin). */
export async function adminCopy(from: string, to: string, replace: Record<string, unknown>): Promise<void> {
  const base = `${FIRESTORE}/v1/projects/${PROJECT}/databases/(default)/documents`;
  const res = await fetch(`${base}/${from}`, { headers: { Authorization: 'Bearer owner' } });
  if (!res.ok) throw new Error(`adminCopy read ${from} failed: ${res.status}`);
  const { fields } = (await res.json()) as { fields: Record<string, unknown> };
  const extra = (toRest(replace).mapValue as { fields: Record<string, unknown> }).fields;
  const put = await fetch(`${base}/${to}`, {
    method: 'PATCH',
    headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
    body: JSON.stringify({ fields: { ...fields, ...extra } }),
  });
  if (!put.ok) throw new Error(`adminCopy ${to} failed: ${put.status} ${await put.text()}`);
}
