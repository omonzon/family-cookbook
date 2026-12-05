import type { User } from 'firebase/auth';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseRecipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';

// Item 6 (a): the send dialog says exactly what is shared, offers every listed recipe ticked, and
// answers the same whatever the address (nothing is looked up).

const sends: { email: string; docs: unknown[][] }[] = [];
const directCopies: { toFamilyId: string; titles: string[] }[] = [];
let mockMemberships: { familyId: string; role: 'owner' | 'editor' | 'viewer' }[] = [];
let mockFamilies: { id: string; name: string }[] = [];
let mockPhotosDropped = 0;

vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../families/hooks', () => ({
  useMyMemberships: () => ({ status: 'ready', data: mockMemberships }),
  useFamilies: (ids: string[]) => ({
    status: 'ready',
    data: mockFamilies.filter((f) => ids.includes(f.id)),
  }),
}));
vi.mock('./directCopy', () => ({
  copyRecipesToMyFamily: vi.fn(async (_u: unknown, _from: unknown, toFamilyId: string, chosen: { title: string }[]) => {
    directCopies.push({ toFamilyId, titles: chosen.map((r) => r.title) });
    return { copied: chosen.length, skipped: 0, photosDropped: mockPhotosDropped };
  }),
}));
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./api')>()),
  sendTransfersIn: vi.fn(async (...args: unknown[]) => {
    sends.push({ email: String(args[3]), docs: args[4] as unknown[][] });
    return { batchId: 'B', ids: ['T'] };
  }),
}));
const { SendDialog, SENT_MESSAGE, SHARE_NOTICE } = await import('./SendDialog');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const recipes = ['קובה סלק של סבתא', '<img src=x onerror=alert(1)>', 'עוגת שמרים'].map((title, i) =>
  parseRecipe(`rRecipe00000000000000${i}`, { title, ingredientGroups: [], steps: [{ id: 's1', text: 'לערבב.', timerSec: null, imageId: null }] }),
);
const options = { course: [], mainIngredient: [], cuisine: [], diet: [], occasion: [], unit: [], aisle: [], meal: [] } as OptionLists;
const user = { uid: 'uLevi000000000000000000000001', email: 'rachel.levi@example.com', emailVerified: true } as User;

let root: Root | null = null;
let host: HTMLElement;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  sends.length = 0;
  directCopies.length = 0;
  mockMemberships = [];
  mockFamilies = [];
});

function render() {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root?.render(<SendDialog user={user} familyId="fLevi0000000000000001" candidates={recipes} options={options} heading="המתכונים בספר" onClose={() => {}} />));
}

function typeEmail(value: string) {
  const input = document.querySelector<HTMLInputElement>('input[name="transferEmail"]');
  if (!input) throw new Error('no email field');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  act(() => {
    setter?.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('SendDialog', () => {
  it('shows the exact sharing notice and every recipe ticked, as text', () => {
    render();
    expect(document.querySelector('[data-testid="transfer-share-notice"]')?.textContent).toBe(SHARE_NOTICE);
    expect(SHARE_NOTICE).toBe('המתכונים כולל הסיפור, ממי המתכון והתמונות, ושם ואימייל שלכם ושם הספר יוצגו למנהלים ולעורכים של הספר המקבל; כלום לא נשמר שם בלי אישור');
    const boxes = Array.from(document.querySelectorAll<HTMLInputElement>('ul[aria-label="המתכונים לשליחה"] input'));
    expect(boxes.map((b) => b.checked)).toEqual([true, true, true]);
    expect(document.querySelector('ul img')).toBeNull();
  });

  it('the same success message for any address; only ticked recipes go', async () => {
    for (const email of ['dana.cohen@example.com', 'nobody-here@example.org']) {
      render();
      typeEmail(email);
      act(() => document.querySelectorAll<HTMLInputElement>('ul[aria-label="המתכונים לשליחה"] input')[1]?.click());
      await act(async () => {
        document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
      });
      expect(document.querySelector('[data-testid="transfer-sent"]')?.textContent).toContain(SENT_MESSAGE);
      act(() => root?.unmount());
      host.remove();
      root = null;
    }
    expect(sends.map((s) => s.email)).toEqual(['dana.cohen@example.com', 'nobody-here@example.org']);
    expect(sends[0]?.docs.flat()).toHaveLength(2);
  });

  it('hides direct copy when there are no other editable books, and shows + copies when there are', async () => {
    render();
    expect(document.querySelector('[data-testid="direct-copy-section"]')).toBeNull();
    act(() => root?.unmount());
    host.remove();
    root = null;

    mockMemberships = [
      { familyId: 'fLevi0000000000000001', role: 'owner' },
      { familyId: 'fCohen000000000000002', role: 'editor' },
      { familyId: 'fViewOnly000000000003', role: 'viewer' },
    ];
    mockFamilies = [
      { id: 'fLevi0000000000000001', name: 'משפחת לוי' },
      { id: 'fCohen000000000000002', name: 'משפחת כהן' },
      { id: 'fViewOnly000000000003', name: 'ספר לצפייה בלבד' },
    ];
    render();

    const section = document.querySelector('[data-testid="direct-copy-section"]');
    expect(section).not.toBeNull();
    expect(section?.textContent).toContain('העתקה ישירה לספר אחר שלכם (ללא שכפול תמונות)');
    const opts = Array.from(section?.querySelectorAll('option') ?? []).map((o) => o.textContent);
    expect(opts).toEqual(['משפחת כהן']);

    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="direct-copy-btn"]')?.click();
    });
    expect(directCopies).toEqual([
      {
        toFamilyId: 'fCohen000000000000002',
        titles: ['קובה סלק של סבתא', '<img src=x onerror=alert(1)>', 'עוגת שמרים'],
      },
    ]);
    expect(section?.textContent).toContain('הועתקו 3 מתכונים לספר "משפחת כהן"');
    expect(section?.textContent).not.toContain('לא הועתק');

    // F1: photos of an old copy that the Rules refuse to share are left out, and the message says so.
    mockPhotosDropped = 2;
    await act(async () => {
      document.querySelector<HTMLButtonElement>('[data-testid="direct-copy-btn"]')?.click();
    });
    expect(section?.textContent).toContain('הועתקו 3 מתכונים לספר "משפחת כהן". 2 תמונות לא הועתקו.');
    mockPhotosDropped = 0;
  });
});
