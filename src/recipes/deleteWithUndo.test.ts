import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dismissToast, resetToasts, toastSnapshot } from '../components/toastStore';
import { deleteOnce, deleteWhenSettled, deleteWithUndo, focusAfterDelete } from './deleteWithUndo';
import { CreateNotConfirmedError, type ServerTimed } from './saveOrchestrator';

// UX C3 + Fable F5: "delete" moves to the bin at once and offers an undo; the undo (version + 2)
// can only work if the trash write did.

function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
const refused = () => Object.assign(new Error('permission denied'), { code: 'permission-denied' });
const flush = () => new Promise((r) => setTimeout(r, 0));
const bars = () => toastSnapshot().map((t) => [t.key, t.tone, t.message]);

beforeEach(() => resetToasts());
afterEach(() => resetToasts());

/** What <Toasts> does when the bar's button is pressed: close the bar, then run the action. */
function pressUndo() {
  const t = toastSnapshot()[0];
  if (t) dismissToast(t.id);
  t?.action?.onClick?.();
}

function setup() {
  const trash = deferred();
  const restore = deferred();
  const steps = { trash: vi.fn(() => trash.promise), restore: vi.fn(() => restore.promise), navigate: vi.fn() };
  return { trash, restore, steps };
}

describe('deleteWithUndo', () => {
  it('goes home at once and shows the undo bar in the app\'s spelling, "סל המחזור"', () => {
    const { steps } = setup();
    deleteWithUndo(steps);
    expect(steps.trash).toHaveBeenCalledTimes(1);
    expect(steps.navigate).toHaveBeenCalledTimes(1);
    expect(bars()).toEqual([['recipe-trashed', 'info', 'המתכון עבר לסל המחזור']]);
  });

  it('undo restores, and says so ("המתכון שוחזר")', async () => {
    const { trash, restore, steps } = setup();
    deleteWithUndo(steps);
    trash.resolve();
    await flush();
    pressUndo();
    expect(steps.restore).toHaveBeenCalledTimes(1);
    restore.resolve();
    await flush();
    expect(bars()).toEqual([['recipe-restored', 'info', 'המתכון שוחזר']]);
  });

  it('when the trash write is refused: the undo bar goes, an error bar says the delete failed, and a later undo click stays silent', async () => {
    const { trash, restore, steps } = setup();
    deleteWithUndo(steps);
    const undo = toastSnapshot()[0]?.action?.onClick; // the person is already pressing "ביטול" ...
    trash.reject(refused());
    await flush();
    expect(bars()).toEqual([['recipe-trash-failed', 'error', 'המחיקה נכשלה: אין לכם הרשאה לפעולה הזאת.']]);
    undo?.(); // ... when the refusal arrives: the restore (version + 2) is refused as well
    restore.reject(refused());
    await flush();
    // Still the one honest message: no wrong "אפשר לשחזר מסל המחזור" over it.
    expect(bars()).toEqual([['recipe-trash-failed', 'error', 'המחיקה נכשלה: אין לכם הרשאה לפעולה הזאת.']]);
  });

  it('when only the restore is refused (the trash worked): the error points to the bin', async () => {
    const { trash, restore, steps } = setup();
    deleteWithUndo(steps);
    trash.resolve();
    await flush();
    pressUndo();
    restore.reject(refused());
    await flush();
    expect(bars()).toEqual([['recipe-restore-failed', 'error', 'השחזור נכשל: אין לכם הרשאה לפעולה הזאת. אפשר לשחזר מסל המחזור.']]);
    expect(toastSnapshot()[0]?.action).toEqual({ label: 'לסל המחזור', href: '#/trash' });
  });

  it('a delete of another recipe replaces the first bar; the error keys do not collide with the undo bar\'s', async () => {
    const a = setup();
    deleteWithUndo(a.steps);
    const b = setup();
    deleteWithUndo(b.steps);
    expect(bars()).toEqual([['recipe-trashed', 'info', 'המתכון עבר לסל המחזור']]);
    a.trash.reject(refused());
    await flush();
    // The first delete failed after its bar was replaced: its error is shown, and it does not remove the second undo bar.
    expect(bars().map((b2) => b2[0]).sort()).toEqual(['recipe-trash-failed', 'recipe-trashed']);
  });
});

// CI 43589050351 follow-up: "delete" right after creating a recipe, before the server confirmed the
// create. The trash write would send createdAt = null and be refused; it waits for the server first.

type R = ServerTimed & { id: string; title: string; version: number };
const STORED = { seconds: 1_794_566_142, nanoseconds: 101_000_000 };
const recipeOf = (createdAtRaw: unknown): R => ({ id: 'rGezerShoshana0000001', title: 'עוגת גזר של דודה שושנה', version: 1, createdAtRaw, source: { importedAt: null, importedBy: null } });

function settledSetup(live: R) {
  const server: { resolve: (r: R | null) => void; reject: (e: unknown) => void } = { resolve: () => {}, reject: () => {} };
  const waitForServer = vi.fn(
    () =>
      new Promise<R | null>((res, rej) => {
        server.resolve = res;
        server.reject = rej;
      }),
  );
  const built: R[] = [];
  const inner = setup();
  const steps = vi.fn((r: R) => {
    built.push(r);
    return inner.steps;
  });
  let here = true;
  const run = () => deleteWhenSettled({ recipe: live, waitForServer, stillHere: () => here, steps });
  return { server, waitForServer, steps, built, inner, run, leave: () => (here = false) };
}

describe('deleteWhenSettled', () => {
  it('a stored recipe is deleted at once, with no wait (the instant path is unchanged)', () => {
    const s = settledSetup(recipeOf(STORED));
    void s.run();
    expect(s.waitForServer).not.toHaveBeenCalled();
    expect(s.inner.steps.trash).toHaveBeenCalledTimes(1);
    expect(s.inner.steps.navigate).toHaveBeenCalledTimes(1);
    expect(bars()).toEqual([['recipe-trashed', 'info', 'המתכון עבר לסל המחזור']]);
  });

  it('a create the server has not confirmed: "מוחקים…" first, nothing written; then the delete builds on the confirmed copy', async () => {
    const s = settledSetup(recipeOf(null));
    const done = s.run();
    expect(s.waitForServer).toHaveBeenCalledTimes(1);
    expect(s.inner.steps.trash).not.toHaveBeenCalled();
    expect(s.inner.steps.navigate).not.toHaveBeenCalled();
    expect(bars()).toEqual([['recipe-deleting', 'info', 'מוחקים… המתכון נוצר זה עתה, ומחכים שהשרת יאשר אותו.']]);
    s.server.resolve(recipeOf(STORED));
    await done;
    expect(s.built[0]?.createdAtRaw).toBe(STORED);
    expect(s.inner.steps.trash).toHaveBeenCalledTimes(1);
    expect(s.inner.steps.navigate).toHaveBeenCalledTimes(1);
    expect(bars()).toEqual([['recipe-trashed', 'info', 'המתכון עבר לסל המחזור']]);
  });

  it('when the server never confirms in time: an honest error bar, no undo bar, no "אפשר לשחזר מסל המחזור"', async () => {
    const s = settledSetup(recipeOf(null));
    const done = s.run();
    s.server.reject(new CreateNotConfirmedError());
    await done;
    expect(s.inner.steps.trash).not.toHaveBeenCalled();
    expect(bars()).toEqual([['recipe-trash-failed', 'error', 'המחיקה נכשלה: המתכון נוצר זה עתה ועוד לא הגיע לשרת (החיבור איטי או מנותק). נסו שוב בעוד רגע.']]);
    expect(bars().some((b) => String(b[2]).includes('סל המחזור'))).toBe(false);
  });

  it('when the recipe is gone on the server (the create refused, or purged elsewhere): a neutral error', async () => {
    const s = settledSetup(recipeOf(null));
    const done = s.run();
    s.server.resolve(null);
    await done;
    expect(s.inner.steps.trash).not.toHaveBeenCalled();
    expect(bars()).toEqual([['recipe-trash-failed', 'error', 'המחיקה נכשלה: המתכון כבר לא קיים בשרת.']]);
  });

  it('a second "delete" while the first still waits starts nothing: one wait, exactly one trash write (Fable F1)', async () => {
    const s = settledSetup(recipeOf(null));
    const flag = { current: false };
    const first = deleteOnce(flag, s.run);
    const second = deleteOnce(flag, s.run); // the menu pressed again during "מוחקים…"
    await second;
    expect(s.waitForServer).toHaveBeenCalledTimes(1);
    s.server.resolve(recipeOf(STORED));
    await first;
    expect(s.inner.steps.trash).toHaveBeenCalledTimes(1);
    expect(bars()).toEqual([['recipe-trashed', 'info', 'המתכון עבר לסל המחזור']]);
    expect(flag.current, 'free again once the first is through').toBe(false);
  });

  it('the guard is released after a failed wait too, so the person can try again', async () => {
    const s = settledSetup(recipeOf(null));
    const flag = { current: false };
    const first = deleteOnce(flag, s.run);
    s.server.reject(new CreateNotConfirmedError());
    await first;
    expect(flag.current).toBe(false);
  });

  it('a person who left the recipe page while it waited is not moved home, but the delete they asked for happens', async () => {
    const s = settledSetup(recipeOf(null));
    const done = s.run();
    s.leave();
    s.server.resolve(recipeOf(STORED));
    await done;
    expect(s.inner.steps.trash).toHaveBeenCalledTimes(1);
    expect(s.inner.steps.navigate).not.toHaveBeenCalled();
    expect(bars()).toEqual([['recipe-trashed', 'info', 'המתכון עבר לסל המחזור']]);
  });
});

// Fable final review L3: after a delete the page is replaced and the focus falls to the body. A keyboard
// or screen reader user lands on the bar's "ביטול" (8 seconds to undo); everyone else on the book's heading.
describe('focusAfterDelete', () => {
  let host: HTMLElement;
  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.append(host);
  });
  afterEach(() => {
    host.remove();
    vi.useRealTimers();
  });
  const toast = (key = 'recipe-trashed') => {
    const bar = document.createElement('div');
    bar.setAttribute('data-toast-key', key);
    bar.innerHTML = '<p>המתכון עבר לסל המחזור</p><button type="button">ביטול</button>';
    host.append(bar);
    return bar.querySelector('button') as HTMLButtonElement;
  };
  const home = () => {
    const main = document.createElement('main');
    main.innerHTML = '<h1>משפחת לוי הרחבה</h1>';
    host.append(main);
    return main.querySelector('h1') as HTMLElement;
  };

  it('keyboard: focuses the undo button of the "moved to the bin" bar, and not the bar of another message', () => {
    const other = toast('recipe-restored');
    const undo = toast();
    home();
    focusAfterDelete(true, document);
    expect(document.activeElement).toBe(undo);
    expect(document.activeElement).not.toBe(other);
  });

  it('pointer or touch: focuses the book\'s heading (made focusable), not the button, so the bar still closes by itself', () => {
    toast();
    const h1 = home();
    focusAfterDelete(false, document);
    expect(document.activeElement).toBe(h1);
    expect(h1.getAttribute('tabindex')).toBe('-1');
  });

  it('keyboard but no bar (it was closed, or never shown): the heading', () => {
    const h1 = home();
    focusAfterDelete(true, document);
    vi.advanceTimersByTime(2000);
    expect(document.activeElement).toBe(h1);
  });

  it('waits for a page that is still rendering (the heading and the bar arrive a moment later), then stops', () => {
    focusAfterDelete(true, document);
    expect(document.activeElement).toBe(document.body);
    vi.advanceTimersByTime(150);
    home();
    const undo = toast();
    vi.advanceTimersByTime(60);
    expect(document.activeElement).toBe(undo);
  });

  it('gives up quietly when nothing ever shows, and never takes the focus from somewhere the person moved to', () => {
    expect(() => {
      focusAfterDelete(true, document);
      vi.advanceTimersByTime(5000);
    }).not.toThrow();
    const input = document.createElement('input');
    host.append(input);
    focusAfterDelete(false, document);
    input.focus();
    home();
    vi.advanceTimersByTime(500);
    expect(document.activeElement).toBe(input);
  });
});

// Fable final review L4: late answers after a sign-out show nothing to the next person.
describe('deleteWithUndo after the person signed out', () => {
  it('a refused trash write that answers after the sign-out raises no error bar', async () => {
    const { trash, steps } = setup();
    deleteWithUndo(steps);
    resetToasts(); // clearDeviceData(): sign-out
    trash.reject(refused());
    await flush();
    expect(bars()).toEqual([]);
  });

  it('a restore that answers late (done or refused) raises no bar', async () => {
    const { trash, restore, steps } = setup();
    deleteWithUndo(steps);
    trash.resolve();
    await flush();
    pressUndo();
    resetToasts();
    restore.reject(refused());
    await flush();
    expect(bars()).toEqual([]);
    const second = setup();
    deleteWithUndo(second.steps);
    second.trash.resolve();
    pressUndo();
    resetToasts();
    second.restore.resolve();
    await flush();
    expect(bars()).toEqual([]);
  });

  it('a delete that waited for the server and was answered after the sign-out shows no undo bar and trashes nothing', async () => {
    const created = { createdAtRaw: null, source: { importedAt: null, importedBy: null } } as ServerTimed;
    const wait = deferred();
    const trash = vi.fn(() => Promise.resolve());
    const done = deleteWhenSettled({
      recipe: created,
      waitForServer: () => wait.promise.then(() => ({ createdAtRaw: { seconds: 1 }, source: { importedAt: null, importedBy: null } }) as ServerTimed),
      stillHere: () => true,
      steps: () => ({ trash, restore: () => Promise.resolve(), navigate: vi.fn() }),
    });
    resetToasts();
    wait.resolve();
    await done;
    expect(trash).not.toHaveBeenCalled();
    expect(bars()).toEqual([]);
  });
});
