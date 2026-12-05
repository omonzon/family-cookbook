import { Timestamp } from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseRecipe, contentOf, MANUAL_SOURCE } from '../model/recipe';
import { readCachedRecipes, writeCachedRecipes } from '../pwa/localSnapshot';

// ui-1113 / CI run 43407944977: a recipe served from the local snapshot cache (localStorage JSON)
// carries `createdAtRaw` as a plain {seconds, nanoseconds} map instead of a Firestore Timestamp.
// Saving it wrote a map where the rules expect the stored Timestamp, and every save was refused
// ("אין לכם הרשאה"). Writes must send the stored value back as a real Timestamp.

const setDoc = vi.fn<(ref: unknown, data: Record<string, unknown>) => Promise<void>>(() => Promise.resolve());
vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../images/config', () => ({ photoConfig: null, idToken: () => Promise.resolve('') }));
vi.mock('../images/upload', () => ({ destroyImage: () => Promise.resolve() }));
vi.mock('../community/api', () => ({ entriesOf: () => Promise.resolve({ madeIt: [], comments: [] }) }));
vi.mock('firebase/firestore', async (importOriginal) => {
  const real = await importOriginal<typeof import('firebase/firestore')>();
  return {
    ...real,
    doc: () => ({ path: 'families/f/recipes/r' }),
    collection: () => ({ path: 'families/f/recipes' }),
    setDoc: (ref: unknown, data: Record<string, unknown>) => setDoc(ref, data),
  };
});

const { saveRecipe, setVersionLabel } = await import('./api');

const user = { uid: 'uSavta0000000000000000000001' } as User;
const CREATED = new Timestamp(1_794_566_142, 101_000_000);
const IMPORTED = new Timestamp(1_794_500_000, 5_000_000);

function storedRecipe(source: Record<string, unknown> = { ...MANUAL_SOURCE }) {
  return parseRecipe('rKubbeSelek0000000001', {
    title: 'קוּבֶּה סֶלֶק של סבתא',
    fromPerson: 'סבתא נעימה',
    servings: 8,
    ingredientGroups: [{ id: 'g1aaaaaaaaaa', title: 'לבצק', items: [{ id: 'i1aaaaaaaaaa', qty: 2, unitId: 'uCupGenerated01', name: 'סולת', note: '' }] }],
    steps: [{ id: 's1aaaaaaaaaa', text: 'לשים בצק רך מהסולת והמים', timerSec: null, imageId: null }],
    source,
    createdBy: user.uid,
    createdAt: CREATED,
    updatedAt: CREATED,
    version: 1,
    schemaVersion: 2,
    deletedAt: null,
    deletedBy: null,
  });
}

/** The same recipe after a trip through the local snapshot (JSON in localStorage). */
function fromSnapshot(r: ReturnType<typeof storedRecipe>) {
  writeCachedRecipes('fAvraham000000000001', [r]);
  const [back] = readCachedRecipes('fAvraham000000000001') ?? [];
  if (!back) throw new Error('snapshot round trip lost the recipe');
  return back;
}

describe('writes from a snapshot-cached recipe', () => {
  beforeEach(() => {
    localStorage.clear();
    setDoc.mockClear();
  });

  it('the snapshot round trip really loses the Timestamp class (the bug this guards)', () => {
    const cached = fromSnapshot(storedRecipe());
    expect(cached.createdAtRaw).not.toBeInstanceOf(Timestamp);
  });

  it('saveRecipe sends createdAt back as the stored Timestamp', async () => {
    const cached = fromSnapshot(storedRecipe());
    await saveRecipe(user, 'fAvraham000000000001', cached, { ...contentOf(cached), title: 'קובה סלק של סבתא נעימה' }, cached.version);
    const data = setDoc.mock.calls[0]?.[1];
    expect(data?.createdAt).toBeInstanceOf(Timestamp);
    expect((data?.createdAt as Timestamp).isEqual(CREATED)).toBe(true);
    expect(data?.version).toBe(2);
  });

  it('an imported source keeps importedAt as a Timestamp (the rules compare the source exactly)', async () => {
    const source = { kind: 'website', platform: null, url: 'https://example.com/kubbe', urlHash: 'a'.repeat(64), author: 'אתר המתכונים', authorUrl: null, importedAt: IMPORTED, importedBy: user.uid, extractedFrom: ['jsonld'], originalText: 'קובה סלק: סולת, מים, בשר' };
    const live = storedRecipe(source);
    const cached = fromSnapshot(live);
    await saveRecipe(user, 'fAvraham000000000001', cached, contentOf(cached), cached.version);
    const sent = setDoc.mock.calls[0]?.[1]?.source as Record<string, unknown>;
    expect(sent.importedAt).toBeInstanceOf(Timestamp);
    expect((sent.importedAt as Timestamp).isEqual(IMPORTED)).toBe(true);
    expect({ ...sent, importedAt: null }).toEqual({ ...(live.source as unknown as Record<string, unknown>), importedAt: null });
  });

  it('setVersionLabel sends createdAt back as the stored Timestamp too', async () => {
    const cached = fromSnapshot(storedRecipe());
    await setVersionLabel(user, 'fAvraham000000000001', cached, 'בלי גלוטן');
    expect(setDoc.mock.calls[0]?.[1]?.createdAt).toBeInstanceOf(Timestamp);
  });

  it('a live recipe (real Timestamp) is written unchanged', async () => {
    const live = storedRecipe();
    await saveRecipe(user, 'fAvraham000000000001', live, contentOf(live), live.version);
    expect(setDoc.mock.calls[0]?.[1]?.createdAt).toBe(CREATED);
  });
});
