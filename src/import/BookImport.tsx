import type { User } from 'firebase/auth';
import { useEffect, useMemo, useRef, useState } from 'react';
import { hasPersonalGeminiKey } from '../ai/directGemini';
import { createWakeLock, type WakeLock } from '../cook/wakeLock';
import type { AiRecipe, ImportOptions } from '../model/importSchema';
import { CreateNotConfirmedError } from '../recipes/saveOrchestrator';
import { confirmedRecipe, newRecipeId, recipeInLocalCache, recipeLanded, startCreateRecipe } from '../recipes/api';
import { freshProfileBasis } from '../recipes/ratings';
import { ImportError, extract, importErrorMessage, type ImportDeps } from './api';
import { planRange, type PageWindow } from './book';
import { BookPlan } from './BookPlan';
import { BookProgressView } from './BookProgress';
import { BookReview } from './BookReview';
import { BookSaving } from './BookSaving';
import { mergeBook, type BookRecipe } from './bookMerge';
import { createBookPages, type BookPages } from './bookPages';
import { runBook, type BookProgress, type WindowOutcome } from './bookRunner';
import { BookSaver, SaveTimeoutError, bookRecipeContent, bookSource, planSave, takenTitleKeys } from './bookSave';
import { fingerprintOf, forgetBook, purgeOldWindows, putWindow, storedWindowsOf } from './bookStore';
import { coveredRanges, existingTitleKeys, mergeOutcomes, pendingWindows, recipeKey, restorableWindows, type StopReason } from './bookView';
import type { CoverEnv } from './covers';
import { cropBox } from './crop';
import type { Lists } from './draft';
import { openPdf } from './files';

/** A cover is cut from its page drawn this big (the crop is at most 1600 px on its long side). */
const COVER_PAGE_SIDE = 2000;

// IMPORT_PLAN F: one cookbook, from the cost screen to the recipes it holds. This component owns the whole
// flow after the PDF was recognised as a book: plan (F1) → reading (F3) → review (F4-F5) → saving (F6).
// Leaving stops the run (the PDF is closed by the runner), gives back the review's pictures and releases
// the screen wake lock.

type Phase = 'plan' | 'run' | 'result' | 'saving';

export function BookImport({
  user,
  file,
  numPages,
  familyId,
  options,
  lists,
  deps,
  coverEnv,
  existingRecipes,
  note,
  onExit,
}: {
  user: User;
  file: File;
  numPages: number;
  familyId: string;
  options: ImportOptions;
  /** The family's option lists (items with their ids): the AI's ids become the recipe's, units are looked up here. */
  lists: Lists;
  deps: ImportDeps;
  /** Uploads a cover and gives it back (the same environment the single review's cover card uses), or null when there are no uploads. */
  coverEnv: CoverEnv | null;
  /** The recipes already in the book (id and title): a recipe of the scan with the same title starts unticked. The ids tell a recipe's own earlier try (R2a) from another recipe. */
  existingRecipes: readonly { id: string; title: string }[];
  note?: string | undefined;
  onExit: () => void;
}) {
  const [phase, setPhase] = useState<Phase>('plan');
  const [planned, setPlanned] = useState<PageWindow[]>([]);
  const [outcomes, setOutcomes] = useState<WindowOutcome[]>([]);
  const [progress, setProgress] = useState<BookProgress | null>(null);
  const [stop, setStop] = useState<StopReason>(null);
  const [stopping, setStopping] = useState(false);
  const [startedAt, setStartedAt] = useState(0);
  const [openError, setOpenError] = useState<string | null>(null);
  const [choices, setChoices] = useState<Record<string, boolean>>({});
  const [pages, setPages] = useState<BookPages | null>(null);
  const [saver, setSaver] = useState<BookSaver | null>(null);
  const [skipped, setSkipped] = useState(0);
  /** `recipeKey` of the recipes of this scan that are saved already (from earlier saves; "חזרה לרשימה" marks them and they are never saved twice). */
  const [savedKeys, setSavedKeys] = useState<ReadonlySet<string>>(() => new Set());
  /** An unfinished scan of this file found on the device (F7): its windows, the pages they cover, and the range it was told to read. */
  const [resume, setResume] = useState<{ windows: { start: number; end: number; recipes: AiRecipe[] }[]; covered: { from: number; to: number }[]; range: { from: number; to: number } } | null>(null);
  const rangeRef = useRef({ from: 1, to: numPages });
  /** `recipeKey` → the document id its first save gave it, kept across savers ("חזרה לרשימה"), cleared with a new scan (final review N1). */
  const recipeIds = useRef(new Map<string, string>());
  /**
   * `recipeKey` → a cover an earlier saver uploaded for a recipe whose write was still unanswered when the person went back to the list
   * (re-review R2b). The next save of that recipe uses it instead of uploading another; what is never claimed is given back by `releaseHeld`.
   */
  const heldCovers = useRef(new Map<string, string>());
  /** Which scan this is: the file and the person (the same file read by someone else is another scan). */
  const fingerprint = () => fingerprintOf(file, user.uid);
  const controller = useRef<AbortController | null>(null);
  const lock = useRef<WakeLock | null>(null);
  const pagesRef = useRef<BookPages | null>(null);
  const saverRef = useRef<BookSaver | null>(null);
  const alive = useRef(true);
  /** Aborted only when the screen is left (not by "עצירה": the call in hand is waited for and its answer kept). */
  const leaving = useRef(new AbortController());
  // StrictMode runs an effect's cleanup once on mount: `alive` is set again by the effect itself.
  useEffect(() => {
    alive.current = true;
    leaving.current = new AbortController();
    return () => {
      alive.current = false;
      // Nobody is waiting for the answer of a call on its way any more (and it must not be kept on this device afterwards).
      leaving.current.abort();
      controller.current?.abort();
      lock.current?.release();
      // Covers uploaded for recipes that were never saved are given back; saved ones are theirs.
      saverRef.current?.dispose();
      saverRef.current = null;
      void releaseHeld();
      pagesRef.current?.dispose();
      pagesRef.current = null;
    };
    // once: `releaseHeld` only reads refs and props that stay the same for this screen's life
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // F7: an unfinished scan of this very file, by this person, is offered ("המשך" / "להתחיל מחדש"). Entries older than a week go first.
  useEffect(() => {
    let live = true;
    void (async () => {
      await purgeOldWindows(Date.now());
      const stored = await storedWindowsOf(fingerprintOf(file, user.uid));
      // The kept answers are trusted like a fresh one and no more (L5): the same schema, covers and pages cut to the
      // window, and a window whose recipes were all unusable is read again.
      const windows = restorableWindows(stored, options, numPages);
      const first = windows[0];
      if (!live || !first) return;
      const range = first.range;
      // Only windows that belong to the range the scan was told to read, and are still inside the book.
      const inRange = windows.filter((w) => w.range.from === range.from && w.range.to === range.to && w.end <= numPages);
      if (inRange.length === 0) return;
      setResume({
        windows: inRange.map((w) => ({ start: w.start, end: w.end, recipes: w.recipes })),
        covered: coveredRanges(inRange),
        range,
      });
    })();
    return () => {
      live = false;
    };
    // once, for this file and this person: the options only decide which ids survive
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The windows' answers as one list in book page numbers (F4); recomputed only when the answers change.
  const recipes = useMemo(
    () => mergeBook(outcomes.flatMap((o) => (o.status === 'ok' ? [{ start: o.start, end: o.end, recipes: o.recipes }] : []))),
    [outcomes],
  );
  const existing = useMemo(() => existingTitleKeys(existingRecipes.map((r) => r.title)), [existingRecipes]);

  /**
   * Gives back covers held for a recipe that is not saved again (a new scan, or the screen left): unless the earlier write landed or is
   * still on its way with it. Best effort; a check that fails counts as "no".
   */
  async function releaseHeld() {
    const held = [...heldCovers.current];
    const ids = recipeIds.current; // (a new scan replaces the map while this waits)
    heldCovers.current = new Map();
    for (const [key, cover] of held) {
      const id = ids.get(key);
      try {
        if (id && ((await recipeLanded(familyId, id, user.uid)) || (await recipeInLocalCache(familyId, id)))) continue;
      } catch {
        // unknown: not kept
      }
      coverEnv?.destroy(cover);
    }
  }

  /** Reads `windows` (all of the chosen range, or those that did not work). */
  async function read(windows: PageWindow[]) {
    const ctl = new AbortController();
    controller.current = ctl;
    const wake = createWakeLock();
    lock.current = wake;
    void wake.request();
    // The review is gone while the next run reads: its pictures are given back, and made again when it returns.
    pagesRef.current?.dispose();
    pagesRef.current = null;
    setPages(null);
    setPhase('run');
    setProgress(null);
    setStopping(false);
    setOpenError(null);
    setStartedAt(Date.now());
    try {
      const result = await runBook({
        open: () => openPdf(file),
        windows,
        totalPages: numPages,
        call: (images, window) => extract({ ...deps, signal: leaving.current.signal }, { familyId, options, mode: 'images', from: 'pdf', images, window }),
        onProgress: (p) => {
          if (alive.current) setProgress(p);
        },
        // F7: each finished window is kept on the device (text only), so a reload does not lose the scan.
        onWindow: (o) => {
          // Never after the screen was left (a sign-out unmounts it): the answer of a call that was still on its way must not
          // bring the database back with the previous person's recipes in it.
          // ("עצירה" does not count: the window that was in hand when the person stopped is kept.)
          if (o.status === 'ok' && alive.current && !leaving.current.signal.aborted) void putWindow({ fingerprint: fingerprint(), start: o.start, end: o.end, total: numPages, range: rangeRef.current, savedAt: Date.now(), recipes: o.recipes });
        },
        signal: ctl.signal,
      });
      if (!alive.current) return;
      setOutcomes((before) => mergeOutcomes(before, result.outcomes));
      setStop(result.stopped === 'hard' && result.hardError ? { kind: 'hard', message: importErrorMessage(result.hardError) } : result.stopped === 'aborted' ? { kind: 'user' } : null);
    } catch (e) {
      if (!alive.current) return;
      // The PDF could not be opened for reading (it opened a moment ago for the page count).
      setOpenError(importErrorMessage(e instanceof ImportError ? e : new Error('open')));
      setStop(null);
    } finally {
      wake.release();
    }
    if (alive.current) showResult();
  }

  /** The review opens: its pictures are made on demand from the file. */
  function showResult() {
    pagesRef.current?.dispose();
    const made = createBookPages(() => openPdf(file));
    pagesRef.current = made;
    setPages(made);
    setPhase('result');
  }

  /** Saves the recipes ticked in the review (F6): ids and titles are fixed first, then the writes and the covers run. */
  function save(chosen: BookRecipe[]) {
    if (saverRef.current || chosen.length === 0) return; // one save at a time (a second tap must not write everything again)
    // A recipe that was tried before keeps its id (a write that timed out may still land): see `planSave`.
    // (R2a: the titles of those recipes' own earlier tries are left out of the taken ones, so the same document keeps its title.)
    const taken = takenTitleKeys(existingRecipes, chosen, recipeIds.current);
    const items = planSave(chosen, taken, () => newRecipeId(familyId), recipeIds.current);
    for (const item of items) recipeIds.current.set(item.key, item.id);
    // R2b: a cover left by the earlier saver of one of these recipes is used again, not uploaded a second time.
    const adopt = new Map<string, string>();
    for (const item of items) {
      const held = heldCovers.current.get(item.key);
      if (held) adopt.set(item.key, held);
      heldCovers.current.delete(item.key);
    }
    const made = new BookSaver(items, {
      makeCover: async (recipe, signal) => {
        const c = recipe.cover;
        const source = pagesRef.current;
        if (!c || !coverEnv || !source) return null;
        // The page is drawn again, big, only for this cover, and not kept.
        const crop = await cropBox(await source.blob(c.page, COVER_PAGE_SIDE), c);
        return (await coverEnv.upload(crop, () => {}, signal)).publicId;
      },
      destroyCover: (id) => coverEnv?.destroy(id),
      create: (item, coverImageId) => {
        // The content may be refused here (it throws, and that recipe is "invalid"); the write itself is not awaited by
        // the editor's instant path but by this saver: a refusal by the rules is seen and reported per recipe.
        const content = freshProfileBasis(bookRecipeContent(item.recipe, lists, coverImageId, familyId, item.title));
        return startCreateRecipe(user, familyId, content, bookSource(file.name, item.recipe.pages), undefined, undefined, item.id).done;
      },
      landed: (id) => recipeLanded(familyId, id, user.uid),
      pending: (id) => recipeInLocalCache(familyId, id),
      confirm: async (id) => {
        try {
          return (await confirmedRecipe(familyId, id, 30_000)) !== null;
        } catch (e) {
          if (e instanceof CreateNotConfirmedError) throw new SaveTimeoutError();
          throw e;
        }
      },
    }, adopt);
    saverRef.current = made;
    setSaver(made);
    // Skipped = left out by the person, not counting what an earlier save of this scan already put in the book.
    const chosenKeys = new Set(chosen.map(recipeKey));
    const skippedNow = recipes.filter((r) => !chosenKeys.has(recipeKey(r)) && !savedKeys.has(recipeKey(r))).length;
    setSkipped(skippedNow);
    setPhase('saving');
    const wake = createWakeLock();
    lock.current = wake;
    void wake.request();
    void made.start().finally(() => {
      wake.release();
      // Every recipe of the scan is in the book (none skipped, failed or waiting): nothing is left to resume ("המשך" would only
      // offer a finished book). With anything left over the kept windows stay, so the rest is reachable after a reload (final review L2).
      const s = made.getSnapshot();
      if (alive.current && s.saved > 0 && s.failed === 0 && s.waiting === 0 && skippedNow === 0) void forgetBook(fingerprint());
    });
  }

  /** "חזרה לרשימה" on the saving summary: the review again, with what was saved marked. What was not saved gives its covers back. */
  function backToList() {
    const finished = saverRef.current;
    if (!finished) return;
    const done = finished.savedKeys();
    setSavedKeys((before) => new Set([...before, ...done]));
    finished.dispose();
    // A write still unanswered keeps its cover: the next save of that recipe takes it over (R2b).
    for (const [key, cover] of finished.handOverCovers()) heldCovers.current.set(key, cover);
    saverRef.current = null;
    setSaver(null);
    setSkipped(0);
    setPhase('result');
  }

  function start(range: { from: number; to: number }) {
    // A new scan: what an earlier one of this file kept is of no use (another range, maybe) and goes.
    void forgetBook(fingerprint());
    setResume(null);
    rangeRef.current = range;
    const windows = planRange(range.from, range.to);
    setPlanned(windows);
    setOutcomes([]);
    setChoices({});
    setSavedKeys(new Set());
    void releaseHeld(); // (before the ids are forgotten: it looks each recipe up by its id)
    recipeIds.current = new Map();
    void read(windows);
  }

  /** "המשך": the windows kept from the earlier scan are the starting point; only the rest is read. */
  function continueScan() {
    if (!resume) return;
    rangeRef.current = resume.range;
    const windows = planRange(resume.range.from, resume.range.to);
    const kept: WindowOutcome[] = resume.windows.map((w) => ({ status: 'ok', start: w.start, end: w.end, recipes: w.recipes }));
    setPlanned(windows);
    setOutcomes(kept);
    setChoices({});
    setResume(null);
    const todo = pendingWindows(windows, kept);
    if (todo.length > 0) void read(todo);
    else {
      setStop(null);
      showResult();
    }
  }

  function restartScan() {
    void forgetBook(fingerprint());
    setResume(null);
  }

  if (phase === 'plan') {
    return (
      <>
        <p role="status" className="text-ink-muted empty:hidden">
          {note}
        </p>
        <BookPlan
          fileName={file.name}
          numPages={numPages}
          personalKey={hasPersonalGeminiKey()}
          resume={resume ? { ranges: resume.covered, onContinue: continueScan, onRestart: restartScan } : undefined}
          onStart={start}
          onCancel={onExit}
        />
      </>
    );
  }
  if (phase === 'run') {
    return (
      <BookProgressView
        progress={progress}
        totalPages={numPages}
        startedAt={startedAt}
        stopping={stopping}
        onStop={() => {
          setStopping(true);
          controller.current?.abort();
        }}
      />
    );
  }
  if (phase === 'saving' && saver) return <BookSaving saver={saver} skipped={skipped} onExit={onExit} onBack={backToList} />;
  const unitLabel = (id: string) => options.unit.find((u) => u.id === id)?.label ?? null;
  return (
    <>
      {openError && (
        <p role="alert" className="rounded-xl border border-danger bg-danger-soft px-4 py-3">
          {openError}
        </p>
      )}
      {pages && (
        <BookReview
          planned={planned}
          outcomes={outcomes}
          recipes={recipes}
          stop={stop}
          existing={existing}
          saved={savedKeys}
          choices={choices}
          onChoices={setChoices}
          pages={pages}
          unitLabel={unitLabel}
          lists={lists}
          onSave={save}
          onRetry={(windows) => void read(pendingWindows(planned, outcomes).filter((w) => windows.some((x) => x.start === w.start)))}
          onExit={onExit}
        />
      )}
    </>
  );
}
