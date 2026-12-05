import type { User } from 'firebase/auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ImportPlan } from './format';

// The restore into a new book switches the open book (users/{uid}.lastFamilyId) and stays on
// #/family to show "הספר שוחזר.". It must say so (expectBookSwitch) before that write lands, or the
// v0.17.1 "left a page of the old book" jump sends the page home first (e2e/phase7 backup test).

const NEW_BOOK = 'aF3hJ6uY1cD5gK0oQ2iT';
const events: string[] = [];

vi.mock('../firebase/db', () => ({ db: {} }));
vi.mock('../auth/service', () => ({ normalizeEmail: (e: string) => e.trim().toLowerCase() }));
vi.mock('../recipes/api', () => ({ saveLayout: vi.fn() }));
vi.mock('../families/api', () => ({ displayNameOf: () => 'אמא רבקה' }));
vi.mock('../families/bookSwitch', () => ({ expectBookSwitch: (id: string) => events.push(`expect ${id}`) }));
vi.mock('firebase/firestore', () => {
  const path = (parts: unknown[]) => parts.filter((p) => typeof p === 'string').join('/');
  return {
    collection: (_db: unknown, ...parts: string[]) => ({ path: parts.join('/') }),
    doc: (base: { path?: string }, ...parts: string[]) =>
      parts.length === 0 ? { id: NEW_BOOK, path: `${base.path ?? ''}/${NEW_BOOK}` } : { id: parts.at(-1), path: path(parts) },
    serverTimestamp: () => 'ts',
    getDoc: vi.fn(),
    getDocs: vi.fn(),
    writeBatch: () => {
      const writes: string[] = [];
      return {
        set: (ref: { path: string }, data: Record<string, unknown>) => writes.push('lastFamilyId' in data ? `lastFamilyId ${String(data.lastFamilyId)}` : ref.path),
        commit: () => {
          events.push(...writes.filter((w) => w.startsWith('lastFamilyId')));
          return Promise.resolve();
        },
      };
    },
  };
});

const { importFamily } = await import('./firestore');

const user = { uid: 'uOwnerP7E2E000000001', email: 'ima.sefer7@example.com', displayName: 'אמא רבקה' } as User;
const plan: ImportPlan = {
  familyName: 'משפחת המטבח של סבתא',
  kitniyotOnPassover: false,
  optionLists: [],
  originals: [],
  versions: [],
  plans: [],
  shoppingLists: [],
  favorites: [],
};

beforeEach(() => {
  events.length = 0;
});

describe('importFamily', () => {
  it('marks the new book as an expected switch before it becomes the open book', async () => {
    const steps: string[] = [];
    const id = await importFamily(user, plan, 'המטבח המשוחזר', (s) => steps.push(s));
    expect(id).toBe(NEW_BOOK);
    expect(events).toEqual([`expect ${NEW_BOOK}`, `lastFamilyId ${NEW_BOOK}`]);
    expect(steps.at(-1)).toBe('done');
  });
});
