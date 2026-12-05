import type { User } from 'firebase/auth';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Family } from '../families/api';
import type { OptionLists } from '../options/hooks';
import type { Transfer } from './model';

// Item 6 (b): the approval screen shows what another family sent as text only, every valid recipe
// ticked, a broken one not selectable, and saves through the deterministic ids.

const created: string[] = [];
const accepted: number[] = [];
vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../images/config', () => ({ photoConfig: null, idToken: () => Promise.resolve('') }));
vi.mock('../families/api', () => ({ selectFamily: vi.fn(async () => {}) }));
vi.mock('../options/api', () => ({ addOption: vi.fn(async () => 'uNew00000001') }));
vi.mock('firebase/firestore', async (importOriginal) => ({ ...(await importOriginal<typeof import('firebase/firestore')>()), getDocFromServer: async () => ({ exists: () => false }) }));
vi.mock('../recipes/api', () => ({
  recipeRef: (_f: string, id: string) => ({ id }),
  startCreateRecipe: (_u: unknown, _f: string, _c: unknown, _s: unknown, _p: unknown, _v: unknown, id: string) => {
    created.push(id);
    return { id, done: Promise.resolve() };
  },
}));
vi.mock('./hooks', () => ({
  acceptTransfer: async (_id: string, _uid: string, n: number) => void accepted.push(n),
  blockSender: vi.fn(async () => {}),
  claimTransfer: vi.fn(async () => {}),
  declineTransfer: vi.fn(async () => {}),
}));

const { InboxDialog } = await import('./InboxDialog');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const HOSTILE = '<img src=x onerror=alert(1)>';
const TID = 'Tq7Wz3Lm9Pk2Xc5Vb8Nn';

const content = (title: string) => ({
  title,
  story: '',
  fromPerson: 'סבתא נעימה',
  servings: 4,
  prepMin: null,
  cookMin: null,
  kashrut: null,
  ingredientGroups: [{ id: 'g1', title: '', items: [{ id: 'i1', qty: 1, unitId: null, name: 'קמח', note: '' }] }],
  steps: [{ id: 's1', text: 'לערבב.', timerSec: null, imageId: null }],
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
});

const transfer: Transfer = {
  id: TID,
  fromUid: 'uLevi000000000000000000000001',
  fromFamilyId: 'fLevi0000000000000001',
  fromFamilyName: 'משפחת לוי',
  fromName: HOSTILE,
  fromEmail: 'rachel.levi@example.com',
  toEmail: 'dana.cohen@example.com',
  batchId: 'Bq7Wz3Lm9Pk2Xc5Vb8Nn',
  part: 1,
  parts: 1,
  recipeCount: 3,
  recipes: [{ content: content(HOSTILE), options: {} }, { content: { title: 'שבור' }, options: {} }, { content: content('עוגת שמרים'), options: {} }],
  createdAt: new Date('2026-11-16T08:00:00Z'),
  expiresAt: new Date('2026-12-16T08:00:00Z'),
  status: 'pending',
  toFamilyId: 'fCohen000000000000001',
  decidedBy: null,
  acceptedCount: null,
};
const family: Family = { id: 'fCohen000000000000001', name: 'משפחת כהן', ownerUid: 'uDana' };
const user = { uid: 'uDana000000000000000000000001', email: 'dana.cohen@example.com', emailVerified: true } as User;
const options = { course: [], mainIngredient: [], cuisine: [], diet: [], occasion: [], unit: [], aisle: [], meal: [] } as OptionLists;

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  created.length = 0;
  accepted.length = 0;
});

function render() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<InboxDialog user={user} family={family} role="editor" ownedBooks={[]} unclaimed={[]} book={[transfer]} options={options} onClose={() => {}} />));
}
const button = (text: string) => Array.from(document.querySelectorAll('button')).find((b) => b.textContent?.includes(text));

describe('InboxDialog approval', () => {
  it('renders sender and titles as text, ticks every valid recipe, and the broken one cannot be chosen', () => {
    render();
    act(() => button('צפייה ואישור')?.click());
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.textContent).toContain(HOSTILE);
    expect(document.body.textContent).toContain('rachel.levi@example.com');
    expect(document.body.textContent).toContain('משפחת לוי');
    const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('[data-testid="transfer-recipes"] input[type="checkbox"]'));
    expect(boxes.map((b) => b.checked)).toEqual([true, false, true]);
    expect(boxes[1]?.disabled).toBe(true);
    expect(document.body.textContent).toContain('הנתונים שהגיעו פגומים');
    expect(button('שמירה בספר')?.textContent).toContain('(2)');
  });

  it('a recipe can be unticked; saving writes x<transferId><index> and accepts with the count', async () => {
    render();
    act(() => button('צפייה ואישור')?.click());
    const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('[data-testid="transfer-recipes"] input[type="checkbox"]'));
    act(() => boxes[2]?.click());
    expect(button('שמירה בספר')?.textContent).toContain('(1)');
    await act(async () => {
      button('שמירה בספר')?.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(created).toEqual([`x${TID}0`]);
    expect(accepted).toEqual([1]);
    expect(document.querySelector('[data-testid="transfer-accepted"]')?.textContent).toContain('המתכון נשמר בספר');
  });
});
