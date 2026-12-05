import { cleanText } from '../model/importSchema';
import { labelKey } from '../model/normalize';
import { LIMITS, type RecipeContent } from '../model/recipe';
import { prepareContent } from '../model/recipeSchema';
import type { ImportedSource } from '../recipes/api';
import type { PageRange, BookRecipe } from './bookMerge';
import { mapLimit } from './mapLimit';
import { toDraft, type Lists } from './draft';
import { recipeKey } from './bookView';

// IMPORT_PLAN F6: saving the chosen recipes of a book in bulk. A recipe is turned into recipe content the way
// the single review does it (`toDraft`: option ids, never labels; US units and °F converted), checked by
// the same schema the editor uses, and written with an id made here before anything is sent. Nothing is
// reviewed one by one, so what the person saw in the book review is what is saved.

/**
 * The stored source of a recipe from a book: the existing "scan of a PDF" source (kind `scan`, extracted from `pdf`).
 * The rules allow no new field in a source, and the source is compared exactly on every later save, so the file
 * name and the pages go where a source may hold text: `author`, shown as the credit ("מקור: …"), at most
 * 100 characters. No page scan and no link is stored.
 */
export function bookSource(fileName: string, pages: PageRange): ImportedSource {
  // An ASCII hyphen: with an en dash between two numbers a right-to-left line draws "13–12".
  const range = pages.from === pages.to ? `עמ׳ ${pages.from}` : `עמ׳ ${pages.from}-${pages.to}`;
  const stem = cleanText(fileName.replace(/\.pdf$/i, ''), 200);
  const room = Math.max(0, 100 - range.length - 2);
  const name = stem.slice(0, room).trim();
  return { kind: 'scan', platform: null, url: null, urlHash: null, author: name ? `${name}, ${range}` : range, authorUrl: null, extractedFrom: ['pdf'] };
}

/** One recipe of the book as content to save (validated): `title` is the planned one (no collision), `coverImageId` the uploaded cover or null. */
export function bookRecipeContent(recipe: BookRecipe, lists: Lists, coverImageId: string | null, familyId: string, title?: string): RecipeContent {
  const { content } = toDraft(recipe, lists);
  return prepareContent({ ...content, ...(title ? { title } : {}), coverImageId, originalScanIds: [] }, familyId);
}

export interface SaveItem {
  /** `recipeKey` of the recipe in the review. */
  key: string;
  /** The Firestore document id, made before the write (a retry writes the same one). */
  id: string;
  /** The title to save: the recipe's own, or with " (2)" when it would collide. */
  title: string;
  recipe: BookRecipe;
}

/**
 * Ids and final titles for the chosen recipes, in order. A title that is the same as one in the book already,
 * or as one earlier in this batch, gets " (2)", then " (3)" (compared the way labels are: spacing, niqqud and
 * punctuation do not matter). `taken` is `existingTitleKeys` of the book; it is not changed. `known` maps a recipe's
 * `recipeKey` to the id an earlier save of this scan gave it (final review N1): after "חזרה לרשימה" a recipe whose write
 * failed or timed out is written again under the SAME id, so a write that lands late and the new one are one document,
 * never "X" and "X (2)".
 */
export function planSave(chosen: readonly BookRecipe[], taken: ReadonlySet<string>, newId: () => string, known: ReadonlyMap<string, string> = new Map()): SaveItem[] {
  const used = new Set(taken);
  return chosen.map((recipe) => {
    const base = (recipe.title.trim() || recipe.titleOriginal.trim() || 'מתכון מיובא').slice(0, LIMITS.title);
    let title = base;
    for (let n = 2; used.has(labelKey(title)); n++) {
      const suffix = ` (${n})`;
      title = base.slice(0, LIMITS.title - suffix.length) + suffix;
    }
    used.add(labelKey(title));
    const key = recipeKey(recipe);
    return { key, id: known.get(key) ?? newId(), title, recipe };
  });
}

/**
 * The title keys `planSave` must avoid: the titles of the recipes in the book, except those of the recipes being saved now whose
 * earlier try (its id is in `known`) is already in the book (re-review R2a): a write that timed out can sit in the device's own
 * copy, and planned against its own title the second try of the same document would be "X (2)". A title of another recipe, or of
 * a recipe not being saved now (a saved sibling), stays taken.
 */
export function takenTitleKeys(inBook: readonly { id: string; title: string }[], chosen: readonly BookRecipe[], known: ReadonlyMap<string, string>): Set<string> {
  const mine = new Set<string>();
  for (const recipe of chosen) {
    const id = known.get(recipeKey(recipe));
    if (id) mine.add(id);
  }
  return new Set(inBook.filter((r) => !mine.has(r.id)).map((r) => labelKey(r.title)).filter((k) => k !== ''));
}

// ---- the saver ------------------------------------------------------------------------------------

export interface SaveDeps {
  /** Uploads the recipe's cover (cut from its page) and returns the stored id, or null when there is none to make. */
  makeCover(recipe: BookRecipe, signal: AbortSignal): Promise<string | null>;
  /** Removes an uploaded cover that no saved recipe holds. */
  destroyCover(publicId: string): void;
  /**
   * Starts the write of the recipe and returns a promise that settles when the server has answered (so a refusal
   * is seen here). Throws at once when the content cannot be built (invalid).
   */
  create(item: SaveItem, coverImageId: string | null): Promise<void>;
  /** After a write that got no answer: is it on its way (in the device's own copy)? Then it is waited for, not written again. */
  pending?(id: string): Promise<boolean>;
  /** Waits until the server has answered a write that is on its way: true when it has the recipe, false when it refused. */
  confirm?(id: string): Promise<boolean>;
  /**
   * After a write that was reported as failed: does the server have the recipe after all (written by this person, as a new
   * recipe)? The database's client can blame the wrong write when another one in the same stream is refused, so a
   * "failure" is looked up before it is believed. A check that fails counts as "no".
   */
  landed?(id: string): Promise<boolean>;
  /** How long a write may wait for the server (default 45 s). */
  timeoutMs?: number;
}

export type SaveReason = 'refused' | 'timeout' | 'invalid' | 'error';

export interface ItemResult {
  status: 'waiting' | 'working' | 'saved' | 'failed';
  reason?: SaveReason;
  /** Saved without the cover the AI found (it could not be made or uploaded). */
  withoutCover?: boolean;
}

export interface SaveSnapshot {
  total: number;
  saved: number;
  failed: number;
  /** Not written yet (never started, or the run was stopped before them). */
  waiting: number;
  withoutCover: number;
  running: boolean;
  /** The person stopped the run; the ones still waiting were left. */
  stopped: boolean;
}

const WRITES_AT_ONCE = 2;
const COVERS_AT_ONCE = 3;
const DEFAULT_TIMEOUT_MS = 45_000;

/** The server did not answer in time. A dependency may throw it too (its own wait for the server timed out). */
export class SaveTimeoutError extends Error {
  constructor() {
    super('no answer from the server in time');
    this.name = 'SaveTimeoutError';
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new SaveTimeoutError()), ms);
    p.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/** Runs `fn` for items with at most `limit` in flight (a tiny semaphore for the cover uploads). */
function limiter(limit: number) {
  let active = 0;
  const queue: (() => void)[] = [];
  const next = () => {
    const go = queue.shift();
    if (go) go();
  };
  return async <T>(fn: () => Promise<T>): Promise<T> => {
    if (active >= limit) await new Promise<void>((r) => queue.push(r));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      next();
    }
  };
}

/** The Firestore error codes that mean "the rules (or the person's role) said no". */
const refusal = (e: unknown) => {
  const code = (e as { code?: unknown } | null)?.code;
  return code === 'permission-denied' || code === 'unauthenticated' || code === 'failed-precondition' || code === 'already-exists';
};

export class BookSaver {
  readonly results: ItemResult[];
  private readonly coverIds: (string | null)[];
  /** A write that got no answer in time: it may still land, so a retry looks before it writes. */
  private readonly timedOut: boolean[];
  /** The write was handed to the database and not answered yet. */
  private readonly inFlight: boolean[];
  private readonly saved = new Set<number>();
  private readonly listeners = new Set<() => void>();
  private snapshot: SaveSnapshot;
  private current: Promise<void> | null = null;
  private stopRequested = false;
  private stoppedByPerson = false;
  private disposed = false;
  private abort = new AbortController();

  /** The cover came from an earlier saver of the same recipe (R2b), whose write may still land: it is not destroyed before looking. */
  private readonly adopted: boolean[];

  private readonly items: readonly SaveItem[];
  private readonly deps: SaveDeps;

  /**
   * `adopted` maps a recipe's `key` to a cover an earlier saver of the same recipe left behind (`handOverCovers`): it is used
   * instead of uploading a second one, so the earlier write, if it lands late, and this one end up with the same image.
   */
  constructor(items: readonly SaveItem[], deps: SaveDeps, adopted: ReadonlyMap<string, string> = new Map()) {
    this.items = items;
    this.deps = deps;
    this.results = items.map(() => ({ status: 'waiting' as const }));
    this.coverIds = items.map((item) => adopted.get(item.key) ?? null);
    this.adopted = items.map((item) => adopted.has(item.key));
    this.timedOut = items.map(() => false);
    this.inFlight = items.map(() => false);
    this.snapshot = this.compute();
  }

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => void this.listeners.delete(cb);
  };

  getSnapshot = (): SaveSnapshot => this.snapshot;

  private compute(): SaveSnapshot {
    const count = (s: ItemResult['status']) => this.results.filter((r) => r.status === s).length;
    return {
      total: this.results.length,
      saved: count('saved'),
      failed: count('failed'),
      waiting: count('waiting') + count('working'),
      withoutCover: this.results.filter((r) => r.status === 'saved' && r.withoutCover).length,
      running: this.current !== null,
      stopped: this.stoppedByPerson,
    };
  }

  private emit() {
    this.snapshot = this.compute();
    for (const cb of this.listeners) cb();
  }

  /** Saves what is not saved yet (never started, stopped before, or failed). One run at a time: a second call joins it. */
  start(): Promise<void> {
    return this.run((i) => this.results[i]?.status !== 'saved');
  }

  /** Saves only the ones that failed (a stopped run's leftovers are `start`'s). */
  retryFailed(): Promise<void> {
    return this.run((i) => this.results[i]?.status === 'failed');
  }

  /** No new recipe starts; the ones being written finish. */
  stop(): void {
    if (!this.current) return;
    this.stopRequested = true;
    this.stoppedByPerson = true;
    this.abort.abort();
    this.emit();
  }

  private run(want: (i: number) => boolean): Promise<void> {
    if (this.current) return this.current;
    if (this.disposed) return Promise.resolve();
    const indices = this.items.map((_, i) => i).filter((i) => !this.saved.has(i) && want(i));
    if (indices.length === 0) return Promise.resolve();
    this.stopRequested = false;
    this.stoppedByPerson = false;
    this.abort = new AbortController();
    for (const i of indices) this.results[i] = { status: 'waiting' };
    const done = this.process(indices).finally(() => {
      this.current = null;
      this.emit();
    });
    this.current = done;
    this.emit();
    return done;
  }

  private async process(indices: number[]): Promise<void> {
    const signal = this.abort.signal;
    const uploads = limiter(COVERS_AT_ONCE);
    // Covers are made ahead of the writes, three at a time, in page order.
    const covers = new Map<number, Promise<void>>();
    for (const i of indices) {
      const item = this.items[i];
      if (!item || item.recipe.cover === null || this.coverIds[i] !== null) continue;
      covers.set(
        i,
        uploads(async () => {
          if (this.stopRequested || this.disposed) return;
          let made: string | null;
          try {
            made = await this.deps.makeCover(item.recipe, signal);
          } catch {
            made = null;
          }
          // The screen was left while it uploaded: nobody will use it.
          if (made && this.disposed) {
            this.deps.destroyCover(made);
            made = null;
          }
          this.coverIds[i] = made;
          if (this.coverIds[i] === null) {
            const r = this.results[i];
            if (r) r.withoutCover = true;
          }
        }),
      );
    }
    // The writes start in page order: each waits until the one before it has been handed to the database.
    const turns: { release: () => void; promise: Promise<void> }[] = indices.map(() => {
      let release = () => {};
      const promise = new Promise<void>((r) => (release = r));
      return { release, promise };
    });
    await mapLimit(indices, WRITES_AT_ONCE, async (i, k) => {
      const mine = turns[k];
      const before = turns[k - 1];
      const item = this.items[i];
      const result = this.results[i];
      if (!mine || !item || !result) return;
      try {
        if (this.stopRequested) return;
        result.status = 'working';
        this.emit();
        await covers.get(i);
        await before?.promise;
        if (this.stopRequested || this.disposed) {
          // Stopped while this one waited for its cover: it stays unsaved (its cover is kept for the next start).
          result.status = this.timedOut[i] ? 'failed' : 'waiting';
          return;
        }
        await this.write(i, item, result, mine.release);
      } finally {
        mine.release();
        this.emit();
      }
    });
  }

  /** One recipe: the write, and what its outcome means. `handedOver` is called as soon as the database has the write (the next may start). */
  private async write(i: number, item: SaveItem, result: ItemResult, handedOver: () => void): Promise<void> {
    const ms = this.deps.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    try {
      if (this.timedOut[i] && this.deps.pending && this.deps.confirm && (await this.deps.pending(item.id))) {
        // The first write is still on its way: wait for the server's answer instead of writing it twice.
        handedOver();
        const stored = await withTimeout(this.deps.confirm(item.id), ms);
        this.timedOut[i] = false;
        if (!stored) {
          result.status = 'failed';
          result.reason = 'refused';
          return;
        }
      } else {
        let pending: Promise<void>;
        try {
          pending = this.deps.create(item, this.coverIds[i] ?? null);
        } catch {
          result.status = 'failed';
          result.reason = 'invalid';
          return;
        } finally {
          handedOver();
        }
        // The database may answer long after this run stopped waiting (a timeout) or after the screen was left:
        // whatever it says then still counts.
        this.inFlight[i] = true;
        pending.then(
          () => this.answeredLate(i, item, null),
          (e: unknown) => this.answeredLate(i, item, e),
        );
        await withTimeout(pending, ms);
        this.timedOut[i] = false;
      }
      this.markSaved(i, result);
    } catch (e) {
      result.status = 'failed';
      if (e instanceof SaveTimeoutError) {
        this.timedOut[i] = true;
        result.reason = 'timeout';
      } else if (await this.didLand(item.id)) {
        // Reported as refused, but the server has it: it is saved.
        this.timedOut[i] = false;
        this.markSaved(i, result);
      } else {
        this.timedOut[i] = false;
        result.reason = refusal(e) ? 'refused' : 'error';
        // Diagnostics without data: which recipe (its id) and the database's own error code.
        console.warn(JSON.stringify({ stage: 'book-save', id: item.id, code: (e as { code?: unknown } | null)?.code ?? 'none', reason: result.reason }));
      }
    }
  }

  /**
   * The database's answer to a write, whenever it comes. In time, `write` handles it itself; this is for an answer after the
   * wait was given up (a "timeout" becomes "saved", or a refusal that a retry writes afresh) and after the screen was left
   * (a cover that no saved recipe holds is destroyed, unless the server has the recipe after all).
   */
  private answeredLate(i: number, item: SaveItem, error: unknown): void {
    this.inFlight[i] = false;
    // The item's CURRENT result: every run replaces `results[i]` with a new object, so the one the write started with
    // may be an old one (a retry whose own wait timed out, and then the first write lands).
    const result = this.results[i];
    if (!result) return;
    if (error === null) {
      if (!this.saved.has(i)) {
        this.timedOut[i] = false;
        this.markSaved(i, result);
        this.emit();
      }
      return;
    }
    if (this.timedOut[i]) {
      this.timedOut[i] = false;
      result.status = 'failed';
      result.reason = refusal(error) ? 'refused' : 'error';
      this.emit();
    }
    const cover = this.coverIds[i];
    if (this.disposed && cover && !this.saved.has(i)) {
      this.coverIds[i] = null;
      void this.didLand(item.id).then((landed) => {
        if (!landed) this.deps.destroyCover(cover);
      });
    }
  }

  private markSaved(i: number, result: ItemResult) {
    this.saved.add(i);
    result.status = 'saved';
    delete result.reason;
  }

  private async didLand(id: string): Promise<boolean> {
    try {
      return (await this.deps.landed?.(id)) === true;
    } catch {
      return false;
    }
  }

  /** The `key` (the review's `recipeKey`) of every recipe that is saved, in order: what the review marks when the person goes back to the list. */
  savedKeys(): string[] {
    return this.items.filter((_, i) => this.saved.has(i)).map((item) => item.key);
  }

  /**
   * The covers of the recipes that are not saved and whose write the database has not answered (key to cover id), given away
   * for good: this saver no longer destroys them. Called after `dispose` (which keeps exactly these), so that the next saver of
   * the same recipe can use the cover instead of uploading another one (R2b). A second call gives nothing.
   */
  handOverCovers(): Map<string, string> {
    const out = new Map<string, string>();
    this.items.forEach((item, i) => {
      const id = this.coverIds[i];
      if (!id || this.saved.has(i) || !this.inFlight[i]) return;
      out.set(item.key, id);
      this.coverIds[i] = null;
    });
    return out;
  }

  /** Gives back the covers that no saved recipe holds. Safe to call again; nothing more is saved afterwards. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopRequested = true;
    this.abort.abort();
    this.items.forEach((item, i) => {
      const id = this.coverIds[i];
      if (!id) return;
      // A write the database has not answered may still land with this cover: its answer decides (`answeredLate`).
      if (this.inFlight[i] && !this.saved.has(i)) return;
      if (!this.saved.has(i)) {
        if (this.adopted[i]) void this.destroyUnlessHeld(item.id, id);
        else this.deps.destroyCover(id);
      }
      this.coverIds[i] = null;
    });
  }

  /** A cover taken over from an earlier saver and never written by this one: the earlier write may have landed (or be on its way) with it, so look first. Best effort. */
  private async destroyUnlessHeld(recipeId: string, cover: string): Promise<void> {
    if (await this.didLand(recipeId)) return;
    try {
      if ((await this.deps.pending?.(recipeId)) === true) return;
    } catch {
      // not known: treated as "no"
    }
    this.deps.destroyCover(cover);
  }
}
