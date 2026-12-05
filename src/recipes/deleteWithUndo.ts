import { dataErrorMessage } from '../auth/errors';
import { dismissToast, showToast, toastEpoch } from '../components/toastStore';
import { awaitsServerTimes, settledRecipe, type ServerTimed } from './saveOrchestrator';

// UX C3: "delete" without a confirm step. The recipe goes to the bin at once (the write starts, the
// local cache already shows it gone), the book opens, and a bar offers "ביטול" for 8 seconds. The
// writes are injected, so the order of events is testable.

export interface DeleteSteps {
  /** Starts moving the recipe to the bin; resolves when the server has it. */
  trash(): Promise<void>;
  /** Moves it back (built on the version the trash write made: version + 2). */
  restore(): Promise<void>;
  navigate(): void;
}

const reason = (e: unknown) => dataErrorMessage(e).replace(/\.$/, '');

export function deleteWithUndo(steps: DeleteSteps): void {
  // If the server refuses the trash write, the restore (built on that write) is refused too: its error
  // would then read "you can restore it from the bin", which is wrong, so it stays silent.
  let trashFailed = false;
  // L4: an answer that comes after a sign-out is not shown to whoever is on the device next.
  const epoch = toastEpoch();
  const toastId = showToast({
    epoch,
    key: 'recipe-trashed',
    message: 'המתכון עבר לסל המחזור',
    durationMs: 8000,
    action: {
      label: 'ביטול',
      onClick: () => {
        steps.restore().then(
          () => showToast({ epoch, key: 'recipe-restored', message: 'המתכון שוחזר', durationMs: 4000 }),
          (e: unknown) => {
            if (trashFailed) return;
            showToast({
              epoch,
              key: 'recipe-restore-failed',
              message: `השחזור נכשל: ${reason(e)}. אפשר לשחזר מסל המחזור.`,
              tone: 'error',
              durationMs: null,
              action: { label: 'לסל המחזור', href: '#/trash' },
            });
          },
        );
      },
    },
  });
  steps.trash().catch((e: unknown) => {
    trashFailed = true;
    dismissToast(toastId);
    showToast({ epoch, key: 'recipe-trash-failed', message: `המחיקה נכשלה: ${reason(e)}.`, tone: 'error', durationMs: null });
  });
  steps.navigate();
}

/**
 * Fable F1: a second "delete" while the first one still waits for the server ("מוחקים…") does
 * nothing. Its trash write would be refused on the version, and that refusal would close the first
 * delete's undo bar and claim "המחיקה נכשלה". `flag` is the page's ref; it is free again afterwards.
 */
export function deleteOnce(flag: { current: boolean }, run: () => Promise<void>): Promise<void> {
  if (flag.current) return Promise.resolve();
  flag.current = true;
  return run().finally(() => {
    flag.current = false;
  });
}

export interface SettledDelete<R extends ServerTimed> {
  recipe: R;
  /** The server-confirmed copy (confirmedRecipe): null when the create was refused, rejects when it gives up. */
  waitForServer(): Promise<R | null>;
  /** Is the recipe page still open (after a wait, only then does the delete move to the book)? */
  stillHere(): boolean;
  /** The trash and undo writes, built on the recipe they get. */
  steps(r: R): DeleteSteps;
}

/**
 * CI 43589050351 follow-up: "delete" right after creating a recipe, before the server confirmed the
 * create. Its createdAt is not known on this device yet, so the trash write (and the undo built on
 * it) would be refused. In that rare case a "מוחקים…" bar shows while it waits for the server, then
 * the normal instant delete runs on the confirmed copy; when the server never confirms, or refused
 * the create, an error bar says so (no undo bar, no "restore from the bin"). Otherwise: at once.
 */
export function deleteWhenSettled<R extends ServerTimed>(d: SettledDelete<R>): Promise<void> {
  if (!awaitsServerTimes(d.recipe)) {
    deleteWithUndo(d.steps(d.recipe));
    return Promise.resolve();
  }
  const epoch = toastEpoch();
  const waitingId = showToast({ epoch, key: 'recipe-deleting', message: 'מוחקים… המתכון נוצר זה עתה, ומחכים שהשרת יאשר אותו.', durationMs: null });
  return settledRecipe(d.recipe, () => d.waitForServer()).then(
    (r) => {
      dismissToast(waitingId);
      if (toastEpoch() !== epoch) return; // the person signed out while it waited: nothing more to do for them
      const steps = d.steps(r);
      deleteWithUndo(d.stillHere() ? steps : { ...steps, navigate: () => {} });
    },
    (e: unknown) => {
      dismissToast(waitingId);
      showToast({ epoch, key: 'recipe-trash-failed', message: `המחיקה נכשלה: ${reason(e)}.`, tone: 'error', durationMs: null });
    },
  );
}

/**
 * Fable final review L3: after "delete" the recipe page is replaced by the book and the focus falls to the
 * body, so a keyboard or screen reader user would lose the 8-second undo. When the delete was made from
 * the keyboard (`viaKeyboard`) the focus goes to the bar's "ביטול"; otherwise it goes to the book's
 * heading (the bar is just before it in the page, so Shift+Tab reaches it, and a focused bar would stay
 * open for a person with a mouse). It acts only while nothing has the focus (the old page still held it a
 * moment ago), and gives up after about a second, so it never takes the focus from where the person went.
 */
export function focusAfterDelete(viaKeyboard: boolean, root: ParentNode = document, tries = 20): void {
  const attempt = (left: number) => {
    const active = document.activeElement;
    if (!active || active === document.body) {
      const undo = viaKeyboard ? root.querySelector<HTMLElement>('[data-toast-key="recipe-trashed"] button') : null;
      const heading = root.querySelector<HTMLElement>('main h1');
      const target = undo ?? (!viaKeyboard || left <= 0 ? heading : null);
      if (target) {
        if (target === heading) target.setAttribute('tabindex', '-1');
        target.focus();
        return;
      }
    }
    if (left > 0) setTimeout(() => attempt(left - 1), 50);
  };
  attempt(tries);
}
