// UX C3: the editor's instant save, as a plain function (no React, no Firestore): the write is
// injected, so the order of events is testable.
//
//   write() starts the Firestore write and returns the promise of the server's answer. Firestore's
//   local cache already shows the new data, so navigate() goes to the recipe page at once and the
//   answer is handled in the background. confirmed() runs only when the server accepted the write
//   (clear the draft, destroy the replaced photos); failed(error) runs when it refused (show the
//   error on whatever page is open): the draft stays, because it is all the person has left.

export interface SaveSteps {
  write(): Promise<unknown>;
  navigate(): void;
  confirmed(): void;
  failed(error: unknown): void;
}

export type SaveStart =
  /** The write is on its way and the page has moved on. `done` never rejects. */
  | { started: true; done: Promise<'saved' | 'failed'> }
  /** The write could not even be started (a bug or a missing piece): nothing moved, stay in the editor. */
  | { started: false; error: unknown };

/** Runs a step whose own failure must not hide the outcome (a blocked localStorage, a toast store gone). */
function guarded(step: () => void): void {
  try {
    step();
  } catch {
    /* ignore */
  }
}

/** The fields of a stored recipe that the server fills in (serverTimestamp) and the rules compare on every later save. */
export interface ServerTimed {
  createdAtRaw: unknown;
  source: { importedAt: unknown; importedBy: string | null };
}

/**
 * CI 43589050351: a recipe created with the instant save and edited before the server confirmed the
 * create. Firestore's cache shows a pending serverTimestamp as null, so its `createdAt` (and an
 * import's `importedAt`) is not known on this device yet; a save would write that null back, and
 * the rules (createdAt == the stored createdAt) refuse it. Such a recipe waits for the server first.
 * (A recipe whose own last edit is still on its way is fine: that edit wrote createdAt as a value.)
 */
export function awaitsServerTimes(r: ServerTimed): boolean {
  return r.createdAtRaw === null || (r.source.importedBy !== null && r.source.importedAt === null);
}

/** The server never confirmed the create in time (a slow or lost connection): nothing was written. */
export class CreateNotConfirmedError extends Error {
  /** dataErrorMessage (src/auth/errors.ts) knows it. */
  readonly code = 'cookbook/create-not-confirmed';
  constructor() {
    super('the create of this recipe is not confirmed by the server yet');
    this.name = 'CreateNotConfirmedError';
  }
}

/** The server has no such recipe (it refused the create, or someone purged it meanwhile): nothing to save onto. */
export class CreateRefusedError extends Error {
  readonly code = 'cookbook/create-refused';
  constructor() {
    super('the server does not have this recipe');
    this.name = 'CreateRefusedError';
  }
}

/**
 * The recipe a save builds on: `live` itself in the normal case (no waiting, the instant path stays
 * instant); for a create the server hasn't confirmed, the copy the server confirmed (`waitForServer`
 * resolves with it, null when the create was refused, rejects when it gives up).
 */
export async function settledRecipe<R extends ServerTimed>(live: R, waitForServer: () => Promise<R | null>): Promise<R> {
  if (!awaitsServerTimes(live)) return live;
  const confirmed = await waitForServer();
  if (!confirmed) throw new CreateRefusedError();
  return confirmed;
}

/**
 * Fable F3: what a save does after waiting for the server, when the editor may be gone meanwhile (an
 * offline flip, a route change). Gone: nothing is written, and the person is told ("tell"), unless
 * they chose "leave without saving" ("silent").
 */
export function afterServerWait(s: { mounted: boolean; discarded: boolean }): 'write' | 'tell' | 'silent' {
  if (s.mounted) return 'write';
  return s.discarded ? 'silent' : 'tell';
}

/** The error bar of a save that was not written because the editor was left (`reason`: why it failed, if it did). */
export function abandonedSaveMessage(reason: string | null, draftKept: boolean): string {
  const head = reason ? `השינויים לא נשמרו: ${reason}.` : 'השינויים לא נשמרו';
  if (!draftKept) return reason ? head : `${head}.`;
  return reason ? `${head} הטיוטה שמורה במכשיר.` : `${head}, הטיוטה שמורה במכשיר.`;
}

export function startSave(steps: SaveSteps): SaveStart {
  let answer: Promise<unknown>;
  try {
    answer = steps.write();
  } catch (error) {
    return { started: false, error };
  }
  guarded(steps.navigate);
  const done = answer.then(
    () => {
      guarded(steps.confirmed);
      return 'saved' as const;
    },
    (error: unknown) => {
      guarded(() => steps.failed(error));
      return 'failed' as const;
    },
  );
  return { started: true, done };
}
