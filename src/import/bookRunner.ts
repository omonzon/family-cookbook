import { ImportError } from '../ai/aiError';
import type { AiRecipe, BookWindow, ExtractResponse } from '../model/importSchema';
import type { PageWindow } from './book';
import { prepareAiImage, type PreparedImage } from './files';
import { mapLimit } from './mapLimit';

// IMPORT_PLAN F3: reads a book window by window. Each window's pages are rendered (two at a time), shrunk
// for the AI and sent in one call; the next window starts only when the call has answered. A transient
// failure is retried twice, a window that still fails is recorded and the run goes on, a hard error
// ends it with what was found, and an abort stops after the call in hand. Everything that touches the
// outside (the PDF, the AI, the clock) is passed in, so the rules are tested without waiting.

/** The width of the picture the AI is given and the cover is cut from: the same 1600 px render. */
export const RENDER_SIDE = 1600;
/** Pages of one window rendered at the same time (memory: a phone decodes one big canvas per page). */
const RENDER_AT_ONCE = 2;
/** After a transient failure: wait this long, then try again (two retries, so three attempts in all). */
export const RETRY_DELAYS_MS = [5000, 15000] as const;
/** A rate-limit answer may ask for a longer wait; nobody waits more than this for one call. */
const MAX_WAIT_MS = 120_000;
/** This many windows failing one after another ends the run like a hard error (a dead service would cost minutes per window). */
const MAX_FAILED_IN_A_ROW = 3;
/** Gemini's own per-minute limit answers with a short retry time; a long one (a daily quota) ends the run. */
const MAX_QUOTA_WAIT_SEC = 120;

/** What the runner needs from an opened PDF (see `OpenedPdf` in files.ts). */
export interface BookPdf {
  renderPage(n: number, longSide: number): Promise<Blob>;
  destroy(): void;
}

export type WindowOutcome =
  | { status: 'ok'; start: number; end: number; recipes: AiRecipe[] }
  | { status: 'failed'; start: number; end: number; code: string };

export interface BookProgress {
  /** "finished" is the last report of a run, however it ended. */
  phase: 'rendering' | 'reading' | 'waiting' | 'finished';
  /** Windows that have an outcome (read or failed) of those this run reads. */
  done: number;
  total: number;
  /** The window in hand (null once the run is over). */
  window: PageWindow | null;
  /** Recipes the AI has returned so far (before any merge). */
  found: number;
  /** Windows that failed so far. */
  failed: PageWindow[];
  /** The attempt in hand (1 = the first) while reading; the one that just failed while waiting. */
  attempt: number;
  /** While waiting to try again: how long. */
  waitMs: number | null;
}

export interface BookRunResult {
  outcomes: WindowOutcome[];
  stopped: 'finished' | 'aborted' | 'hard';
  /** The error that ended the run (only when `stopped` is "hard"). */
  hardError: ImportError | null;
}

export interface RunBookArgs {
  /** Opens the PDF (called once, after the abort check). The runner closes it, however the run ends. */
  open: () => Promise<BookPdf>;
  /** The windows to read, in order (the whole plan, or only those that failed before). */
  windows: readonly PageWindow[];
  /** The book's page count (sent as `window.total`). */
  totalPages: number;
  /** One AI call for one window (the page images are already shrunk). */
  call: (images: { mimeType: PreparedImage['mimeType']; data: string }[], window: BookWindow) => Promise<ExtractResponse>;
  /** A rendered page → the AI copy (the default shrinks it to 1280 px). */
  prepare?: (blob: Blob) => Promise<{ mimeType: PreparedImage['mimeType']; data: string }>;
  onProgress?: (p: BookProgress) => void;
  /** Called with each window's final outcome, once (for keeping it on the device). */
  onWindow?: (o: WindowOutcome) => void;
  signal?: AbortSignal;
  /** Waits `ms`; returns early when the signal aborts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  retryDelaysMs?: readonly number[];
}

export function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

/**
 * What a failure of one call means for the run: `transient` (try again after a wait: the network, the
 * AI being busy, a rate limit with a short wait), `hard` (nothing further can work: not signed in, no
 * permission, the personal key rejected, a quota with no short wait), or `window` (this window only:
 * the AI answered nonsense or refused it; go on with the next).
 */
export function classifyBookError(e: unknown): 'transient' | 'hard' | 'window' {
  if (!(e instanceof ImportError)) return 'window';
  switch (e.code) {
    case 'network':
    case 'upstream_timeout':
    case 'ai_busy':
    case 'rate_limited':
      return 'transient';
    case 'upstream':
      // The family database's own daily quota (Firebase's free plan) does not come back in seconds.
      return /Firestore returned 429/.test(e.message) ? 'hard' : 'transient';
    case 'ai_quota':
      return e.retryAfterSec !== undefined && e.retryAfterSec <= MAX_QUOTA_WAIT_SEC ? 'transient' : 'hard';
    case 'unauthenticated':
    case 'email_unverified':
    case 'forbidden':
    case 'ai_key_rejected':
    case 'ai_model_unavailable':
    case 'ai_unavailable':
      return 'hard';
    default:
      return 'window';
  }
}

const codeOf = (e: unknown) => (e instanceof ImportError ? e.code : 'unknown');

export async function runBook(a: RunBookArgs): Promise<BookRunResult> {
  const outcomes: WindowOutcome[] = [];
  const failed: PageWindow[] = [];
  const aborted = () => a.signal?.aborted === true;
  if (aborted()) return { outcomes, stopped: 'aborted', hardError: null };

  const prepare = a.prepare ?? prepareAiImage;
  const sleep = a.sleep ?? defaultSleep;
  const delays = a.retryDelaysMs ?? RETRY_DELAYS_MS;
  let found = 0;
  let current: PageWindow | null = null;
  let attempt = 1;
  /** Windows that failed one after another: the service is down, there is no point in going on. */
  let streak = 0;
  let lastFailure: ImportError | null = null;
  const emit = (phase: BookProgress['phase'], waitMs: number | null = null) =>
    a.onProgress?.({ phase, done: outcomes.length, total: a.windows.length, window: current, found, failed: [...failed], attempt, waitMs });
  const finishWindow = (o: WindowOutcome, cause?: unknown) => {
    outcomes.push(o);
    if (o.status === 'ok') {
      found += o.recipes.length;
      streak = 0;
    } else {
      failed.push({ start: o.start, end: o.end });
      streak += 1;
      lastFailure = cause instanceof ImportError ? cause : new ImportError(o.code, 0, o.code);
    }
    a.onWindow?.(o);
  };

  const pdf = await a.open();
  try {
    for (const w of a.windows) {
      if (aborted()) break;
      current = w;
      attempt = 1;
      emit('rendering');
      const pages = Array.from({ length: w.end - w.start + 1 }, (_, i) => w.start + i);
      let images: { mimeType: PreparedImage['mimeType']; data: string }[];
      try {
        // Page order is kept whatever order the renders finish in.
        images = await mapLimit(pages, RENDER_AT_ONCE, async (n) => prepare(await pdf.renderPage(n, RENDER_SIDE)));
      } catch {
        finishWindow({ status: 'failed', start: w.start, end: w.end, code: 'render' });
        continue;
      }
      if (aborted()) break; // stopped while the pages were being drawn: nothing was sent for this window

      let outcome: WindowOutcome | null = null;
      let cause: unknown;
      while (outcome === null) {
        emit('reading');
        try {
          const res = await a.call(
            images.map((i) => ({ mimeType: i.mimeType, data: i.data })),
            { start: w.start, total: a.totalPages },
          );
          if (res.status === 'ok') outcome = { status: 'ok', start: w.start, end: w.end, recipes: res.recipes };
          else if (res.status === 'no_recipe') outcome = { status: 'ok', start: w.start, end: w.end, recipes: [] };
          else outcome = { status: 'failed', start: w.start, end: w.end, code: 'ai_bad_output' };
        } catch (e) {
          const kind = classifyBookError(e);
          if (kind === 'hard') {
            finishWindow({ status: 'failed', start: w.start, end: w.end, code: codeOf(e) });
            current = null;
            emit('finished');
            return { outcomes, stopped: 'hard', hardError: e as ImportError };
          }
          const delay = delays[attempt - 1];
          if (kind === 'window' || delay === undefined) {
            outcome = { status: 'failed', start: w.start, end: w.end, code: codeOf(e) };
            cause = e;
          } else {
            const waitMs = Math.min(MAX_WAIT_MS, Math.max(delay, (e instanceof ImportError ? (e.retryAfterSec ?? 0) : 0) * 1000));
            emit('waiting', waitMs);
            await sleep(waitMs, a.signal);
            if (aborted()) {
              // Stopped while waiting: the window is not lost, it is listed as one to read again.
              finishWindow({ status: 'failed', start: w.start, end: w.end, code: codeOf(e) });
              current = null;
              emit('finished');
              return { outcomes, stopped: 'aborted', hardError: null };
            }
            attempt += 1;
          }
        }
      }
      finishWindow(outcome, cause);
      if (streak >= MAX_FAILED_IN_A_ROW && lastFailure) {
        current = null;
        emit('finished');
        return { outcomes, stopped: 'hard', hardError: lastFailure };
      }
    }
    const stopped = aborted() ? 'aborted' : 'finished';
    current = null;
    emit('finished');
    return { outcomes, stopped, hardError: null };
  } finally {
    pdf.destroy();
  }
}
