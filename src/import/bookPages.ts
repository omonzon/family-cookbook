import type { BookRecipe } from './bookMerge';
import { cropBox, type BoxFractions } from './crop';

// IMPORT_PLAN F5: pictures for the review of a book, made when they are asked for and never all at once: a
// thumbnail per recipe (the cover's crop, else a small render of its first page) and the pages of a recipe
// for its preview. The PDF is opened on the first request, one render runs at a time (a phone draws one
// big canvas at once), only the small finished pictures are kept, and `dispose` gives them all back.

/** What it needs of an opened PDF (see `OpenedPdf` in files.ts). */
export interface PagesPdf {
  renderPage(n: number, longSide: number): Promise<Blob>;
  destroy(): void;
}

export interface BookPages {
  /** An object URL of the recipe's thumbnail. Rejects when it can't be made (the row then shows an icon). */
  thumb(r: BookRecipe): Promise<string>;
  /** An object URL of one page of the book, `longSide` px on its long side. */
  page(n: number, longSide?: number): Promise<string>;
  /** One page as a Blob (a cover is cut from it), in the same queue; nothing of it is kept. */
  blob(n: number, longSide: number): Promise<Blob>;
  /** Revokes every URL, closes the PDF and refuses further requests. Safe to call again. */
  dispose(): void;
}

interface PagesDeps {
  urls?: { create(b: Blob): string; revoke(u: string): void };
  crop?: (page: Blob, box: BoxFractions) => Promise<Blob>;
}

/** The page is drawn this big before the cover box is cut out of it (the crop is a few hundred px). */
const COVER_PAGE_SIDE = 900;
const THUMB_PAGE_SIDE = 360;
const PREVIEW_PAGE_SIDE = 1000;

export function createBookPages(open: () => Promise<PagesPdf>, deps: PagesDeps = {}): BookPages {
  const urls = deps.urls ?? { create: (b: Blob) => URL.createObjectURL(b), revoke: (u: string) => URL.revokeObjectURL(u) };
  const crop = deps.crop ?? cropBox;
  let pdf: Promise<PagesPdf> | null = null;
  /** The opened PDF once it is there (so `dispose` can close it at once). */
  let ready: PagesPdf | null = null;
  let closed = false;
  /** The render queue: each task starts when the one before has finished (or failed). */
  let tail: Promise<unknown> = Promise.resolve();
  const cache = new Map<string, Promise<string>>();
  const made = new Set<string>();

  const getPdf = (): Promise<PagesPdf> => {
    if (!pdf) {
      const opening = open();
      pdf = opening;
      opening.then(
        (p) => {
          // Opened after the review was left: close it at once.
          if (closed) p.destroy();
          else ready = p;
        },
        () => {
          // A PDF that would not open is tried again on the next request.
          if (pdf === opening) pdf = null;
        },
      );
    }
    return pdf;
  };

  /** One render in the queue (a failure does not stop the ones behind it). Finished after the pages were closed: dropped. */
  function queued(make: () => Promise<Blob>): Promise<Blob> {
    const task = async () => {
      if (closed) throw new Error('the pages are closed');
      const blob = await make();
      // Finished after the review was left: nobody will see it, and nothing of it is kept.
      if (closed) throw new Error('the pages are closed');
      return blob;
    };
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  }

  function once(key: string, make: () => Promise<Blob>): Promise<string> {
    const hit = cache.get(key);
    if (hit) return hit;
    const run = queued(make).then((blob) => {
      const url = urls.create(blob);
      made.add(url);
      return url;
    });
    cache.set(key, run);
    run.catch(() => {
      if (cache.get(key) === run) cache.delete(key); // a failure is not remembered
    });
    return run;
  }

  return {
    thumb(r) {
      const c = r.cover;
      if (c) {
        return once(`cover:${c.page}:${c.x}:${c.y}:${c.w}:${c.h}`, async () => crop(await (await getPdf()).renderPage(c.page, COVER_PAGE_SIDE), { x: c.x, y: c.y, w: c.w, h: c.h }));
      }
      return once(`first:${r.pages.from}`, async () => (await getPdf()).renderPage(r.pages.from, THUMB_PAGE_SIDE));
    },
    page(n, longSide = PREVIEW_PAGE_SIDE) {
      return once(`page:${n}:${longSide}`, async () => (await getPdf()).renderPage(n, longSide));
    },
    blob(n, longSide) {
      return queued(async () => (await getPdf()).renderPage(n, longSide));
    },
    dispose() {
      if (closed) return;
      closed = true;
      for (const u of made) urls.revoke(u);
      made.clear();
      cache.clear();
      pdf = null;
      ready?.destroy();
      ready = null;
    },
  };
}
