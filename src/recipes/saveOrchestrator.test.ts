import { Timestamp } from 'firebase/firestore';
import { describe, expect, it, vi } from 'vitest';
import { MANUAL_SOURCE, parseRecipe, type Recipe } from '../model/recipe';
import { dataErrorMessage } from '../auth/errors';
import { CreateNotConfirmedError, CreateRefusedError, abandonedSaveMessage, afterServerWait, awaitsServerTimes, settledRecipe, startSave, type SaveSteps } from './saveOrchestrator';

// UX C3: the editor's save starts the write and goes to the recipe page at once; the draft is
// cleared only when the server has confirmed, and kept (with the error reported) when it refuses.

const RECIPE = 'rKugelUXE2E000000001';

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function setup(write?: () => Promise<unknown>) {
  const log: string[] = [];
  const server = deferred();
  const steps: SaveSteps = {
    write: vi.fn(() => {
      log.push('write started');
      return write ? write() : server.promise;
    }),
    navigate: vi.fn(() => void log.push(`navigate #/recipe/${RECIPE}`)),
    confirmed: vi.fn(() => void log.push('draft cleared')),
    failed: vi.fn((e: unknown) => void log.push(`error shown: ${(e as Error).message}`)),
  };
  return { steps, log, server };
}

describe('startSave', () => {
  it('starts the write, then navigates, before the server has answered', async () => {
    const { steps, log, server } = setup();
    const start = startSave(steps);
    expect(start.started).toBe(true);
    // Nothing has resolved yet: the page is already on its way.
    expect(log).toEqual(['write started', `navigate #/recipe/${RECIPE}`]);
    expect(steps.confirmed).not.toHaveBeenCalled();
    server.resolve();
    if (start.started) expect(await start.done).toBe('saved');
    expect(log).toEqual(['write started', `navigate #/recipe/${RECIPE}`, 'draft cleared']);
    expect(steps.failed).not.toHaveBeenCalled();
  });

  it('on a rejection reports the error, keeps the draft, and says so', async () => {
    const { steps, log, server } = setup();
    const start = startSave(steps);
    server.reject(new Error('אין לכם הרשאה לפעולה הזאת'));
    if (start.started) expect(await start.done).toBe('failed');
    expect(steps.failed).toHaveBeenCalledTimes(1);
    expect(log).toEqual(['write started', `navigate #/recipe/${RECIPE}`, 'error shown: אין לכם הרשאה לפעולה הזאת']);
    expect(steps.confirmed).not.toHaveBeenCalled(); // the draft stays until the server confirms
  });

  it('never waits for the write: a write that stays pending (offline) still navigates', () => {
    const { steps } = setup(() => new Promise(() => {}));
    startSave(steps);
    expect(steps.navigate).toHaveBeenCalledTimes(1);
    expect(steps.confirmed).not.toHaveBeenCalled();
    expect(steps.failed).not.toHaveBeenCalled();
  });

  it('a write that throws before it starts does not navigate, and nothing is cleared', () => {
    const { steps } = setup(() => {
      throw new Error('missing family');
    });
    const start = startSave(steps);
    expect(start).toMatchObject({ started: false });
    expect(start.started === false && (start.error as Error).message).toBe('missing family');
    expect(steps.navigate).not.toHaveBeenCalled();
    expect(steps.confirmed).not.toHaveBeenCalled();
    expect(steps.failed).not.toHaveBeenCalled();
  });

  it('a callback that throws does not leave an unhandled rejection or hide the outcome', async () => {
    const { steps, server } = setup();
    steps.confirmed = vi.fn(() => {
      throw new Error('storage blocked');
    });
    const start = startSave(steps);
    server.resolve();
    if (start.started) await expect(start.done).resolves.toBe('saved');
    const second = setup();
    second.steps.failed = vi.fn(() => {
      throw new Error('toast store gone');
    });
    const again = startSave(second.steps);
    second.server.reject(new Error('refused'));
    if (again.started) await expect(again.done).resolves.toBe('failed');
  });
});

// CI 43589050351: a recipe created with the instant save and edited before the server confirmed the
// create. Its local copy has createdAt = null (a pending serverTimestamp), the edit wrote that null
// back, and the rules (createdAt == stored createdAt) refused it: "אין לכם הרשאה", the edit lost.

const CREATED = new Timestamp(1_794_566_142, 101_000_000);
const IMPORTED = new Timestamp(1_794_500_000, 5_000_000);
const UID = 'uSavta0000000000000000000001';

function recipeDoc(over: Record<string, unknown> = {}): Recipe {
  return parseRecipe('rGezerShoshana0000001', {
    title: 'עוגת גזר של דודה שושנה',
    steps: [{ id: 's1aaaaaaaaaa', text: 'מערבבים ואופים 45 דקות', timerSec: null, imageId: null }],
    source: { ...MANUAL_SOURCE },
    createdBy: UID,
    createdAt: CREATED,
    updatedAt: CREATED,
    version: 1,
    schemaVersion: 2,
    deletedAt: null,
    deletedBy: null,
    ...over,
  });
}
/** What the device's cache shows while the create is on its way: the server's times read as null. */
const pendingCreate = (over: Record<string, unknown> = {}) => recipeDoc({ createdAt: null, updatedAt: null, ...over });
const importSource = (importedAt: unknown) => ({ kind: 'website', platform: null, url: 'https://example.com/gezer', urlHash: 'b'.repeat(64), author: 'אתר', authorUrl: null, importedAt, importedBy: UID, extractedFrom: ['jsonld'] });

describe('awaitsServerTimes', () => {
  it('a stored recipe (createdAt is the server Timestamp) does not wait', () => {
    expect(awaitsServerTimes(recipeDoc())).toBe(false);
  });
  it('a stored recipe whose own last edit is still on its way does not wait (createdAt was written back as a value)', () => {
    expect(awaitsServerTimes(recipeDoc({ updatedAt: null, version: 2 }))).toBe(false);
  });
  it('a create the server has not confirmed (createdAt still null) waits', () => {
    expect(awaitsServerTimes(pendingCreate())).toBe(true);
  });
  it('an imported recipe whose importedAt is not resolved yet waits; a resolved one, or a manual one, does not', () => {
    expect(awaitsServerTimes(recipeDoc({ source: importSource(null) }))).toBe(true);
    expect(awaitsServerTimes(recipeDoc({ source: importSource(IMPORTED) }))).toBe(false);
    expect(awaitsServerTimes(recipeDoc({ source: { ...MANUAL_SOURCE } }))).toBe(false);
  });
});

describe('settledRecipe', () => {
  it('the normal case returns the same recipe without asking the server (the instant path stays instant)', async () => {
    const live = recipeDoc();
    const wait = vi.fn(() => Promise.resolve(recipeDoc()));
    await expect(settledRecipe(live, wait)).resolves.toBe(live);
    expect(wait).not.toHaveBeenCalled();
  });

  it('a pending create waits for the server, then the edit is built on the confirmed copy (the stored createdAt)', async () => {
    let confirm!: (r: Recipe) => void;
    const wait = vi.fn(() => new Promise<Recipe | null>((res) => (confirm = res)));
    const settled = settledRecipe(pendingCreate(), wait);
    let done = false;
    void settled.then(() => (done = true));
    await Promise.resolve();
    expect(wait).toHaveBeenCalledTimes(1);
    expect(done, 'nothing is written while the create is unconfirmed').toBe(false);
    confirm(recipeDoc());
    const r = await settled;
    expect(r.createdAtRaw).toBe(CREATED);
    expect(r.version).toBe(1);
  });

  it('the refused-create error reads neutrally (it also covers a recipe purged elsewhere)', () => {
    expect(new CreateRefusedError().code).toBe('cookbook/create-refused');
    expect(dataErrorMessage(new CreateRefusedError())).toBe('המתכון כבר לא קיים בשרת.');
    expect(dataErrorMessage(new CreateNotConfirmedError())).toBe('המתכון נוצר זה עתה ועוד לא הגיע לשרת (החיבור איטי או מנותק). נסו שוב בעוד רגע.');
  });

  it('a create the server refused (the recipe is gone) is an error, not a write over nothing', async () => {
    await expect(settledRecipe(pendingCreate(), () => Promise.resolve(null))).rejects.toBeInstanceOf(CreateRefusedError);
  });

  it('a create still unconfirmed when the wait gives up is reported as such', async () => {
    await expect(settledRecipe(pendingCreate(), () => Promise.reject(new CreateNotConfirmedError()))).rejects.toBeInstanceOf(CreateNotConfirmedError);
  });
});

// Fable F3: the editor was left while its save waited for the server (an offline flip, a route
// change): nothing is written then, and the person is told, unless they chose "leave without saving".
describe('afterServerWait / abandonedSaveMessage', () => {
  it('still in the editor: the save goes on', () => {
    expect(afterServerWait({ mounted: true, discarded: false })).toBe('write');
  });
  it('left the editor: nothing is written, and an error bar says so', () => {
    expect(afterServerWait({ mounted: false, discarded: false })).toBe('tell');
  });
  it('left with "יציאה בלי לשמור": silent (that was the person\'s choice)', () => {
    expect(afterServerWait({ mounted: false, discarded: true })).toBe('silent');
  });
  it('the message says the draft is on the device only when it is, and gives the reason when there is one', () => {
    expect(abandonedSaveMessage(null, true)).toBe('השינויים לא נשמרו, הטיוטה שמורה במכשיר.');
    expect(abandonedSaveMessage(null, false)).toBe('השינויים לא נשמרו.');
    expect(abandonedSaveMessage('המתכון כבר לא קיים בשרת', true)).toBe('השינויים לא נשמרו: המתכון כבר לא קיים בשרת. הטיוטה שמורה במכשיר.');
  });
});
