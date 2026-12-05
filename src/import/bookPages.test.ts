import { describe, expect, it, vi } from 'vitest';
import type { BookRecipe } from './bookMerge';
import { createBookPages } from './bookPages';

// IMPORT_PLAN F5: pictures for the review of a book, made on demand: a thumbnail per recipe (the cover's crop,
// else a small render of its first page) and a page for the preview. One render at a time, nothing kept
// but the small pictures, everything given back when the review is left.

const recipe = (over: Partial<BookRecipe> = {}): BookRecipe =>
  ({ title: 'עוגת שוקולד', titleOriginal: '', pages: { from: 12, to: 13 }, cover: null, incomplete: null, ...over }) as BookRecipe;

function setup(over: { render?: (n: number, side: number) => Promise<Blob>; crop?: (b: Blob, box: unknown) => Promise<Blob> } = {}) {
  const log: string[] = [];
  let active = 0;
  let peak = 0;
  const destroy = vi.fn();
  const open = vi.fn(async () => ({
    numPages: 150,
    renderPage:
      over.render ??
      (async (n: number, side: number) => {
        active++;
        peak = Math.max(peak, active);
        log.push(`render ${n}@${side}`);
        await new Promise((r) => setTimeout(r, 2));
        active--;
        return new Blob([`page${n}`], { type: 'image/webp' });
      }),
    destroy,
  }));
  const created: string[] = [];
  const revoked: string[] = [];
  const urls = {
    create: (b: Blob) => {
      const u = `blob:test-${created.length + 1}-${b.size}`;
      created.push(u);
      return u;
    },
    revoke: (u: string) => void revoked.push(u),
  };
  const crop = vi.fn(over.crop ?? (async (b: Blob) => new Blob([`crop-of-${await b.text()}`], { type: 'image/webp' })));
  const pages = createBookPages(open, { urls, crop });
  return { pages, open, destroy, log, created, revoked, crop, peak: () => peak };
}

describe('createBookPages', () => {
  it('a recipe with a cover box: the page of the cover is rendered and the box cut from it', async () => {
    const s = setup();
    const url = await s.pages.thumb(recipe({ cover: { page: 13, x: 0.1, y: 0.2, w: 0.5, h: 0.3 } }));
    expect(url).toMatch(/^blob:test-/);
    expect(s.log).toEqual(['render 13@900']);
    expect(s.crop).toHaveBeenCalledTimes(1);
    expect(s.crop.mock.calls[0]?.[1]).toEqual({ x: 0.1, y: 0.2, w: 0.5, h: 0.3 });
  });

  it('a recipe without a cover: a small render of its first page, nothing cropped', async () => {
    const s = setup();
    await s.pages.thumb(recipe());
    expect(s.log).toEqual(['render 12@360']);
    expect(s.crop).not.toHaveBeenCalled();
  });

  it('a page for the preview is rendered larger', async () => {
    const s = setup();
    await s.pages.page(12);
    await s.pages.page(13, 700);
    expect(s.log).toEqual(['render 12@1000', 'render 13@700']);
  });

  it('blob gives a page as a Blob, in the same queue, and keeps nothing (no URL, asked twice = rendered twice)', async () => {
    const s = setup();
    const a = await s.pages.blob(13, 2000);
    expect(a).toBeInstanceOf(Blob);
    await s.pages.blob(13, 2000);
    expect(s.log).toEqual(['render 13@2000', 'render 13@2000']);
    expect(s.created).toEqual([]);
  });

  it('blob waits behind the pictures already asked for, and is refused once the pages are closed', async () => {
    const s = setup();
    const order: string[] = [];
    const first = s.pages.thumb(recipe()).then(() => order.push('thumb'));
    const second = s.pages.blob(40, 2000).then(() => order.push('blob'));
    await Promise.all([first, second]);
    expect(order).toEqual(['thumb', 'blob']);
    expect(s.peak()).toBe(1);
    s.pages.dispose();
    await expect(s.pages.blob(3, 2000)).rejects.toThrow(/closed/i);
  });

  it('opens the PDF once, however many pictures are asked for', async () => {
    const s = setup();
    await Promise.all([s.pages.thumb(recipe()), s.pages.thumb(recipe({ pages: { from: 20, to: 20 } })), s.pages.page(5)]);
    expect(s.open).toHaveBeenCalledTimes(1);
  });

  it('renders one at a time, in the order asked', async () => {
    const s = setup();
    await Promise.all(Array.from({ length: 6 }, (_, i) => s.pages.thumb(recipe({ pages: { from: i + 1, to: i + 1 } }))));
    expect(s.peak()).toBe(1);
    expect(s.log).toEqual(['render 1@360', 'render 2@360', 'render 3@360', 'render 4@360', 'render 5@360', 'render 6@360']);
  });

  it('asking again for the same picture gives the same one without rendering again', async () => {
    const s = setup();
    const a = await s.pages.thumb(recipe());
    const b = await s.pages.thumb(recipe());
    expect(a).toBe(b);
    expect(s.log).toHaveLength(1);
  });

  it('one failed render rejects that picture only; the next one still works', async () => {
    let n = 0;
    const s = setup({
      render: async (page) => {
        if (++n === 1) throw new Error('canvas gone');
        return new Blob([String(page)], { type: 'image/webp' });
      },
    });
    await expect(s.pages.thumb(recipe())).rejects.toThrow('canvas gone');
    await expect(s.pages.thumb(recipe({ pages: { from: 30, to: 30 } }))).resolves.toMatch(/^blob:/);
  });

  it('a PDF that will not open rejects the pictures; asking again tries to open it again', async () => {
    const s = setup();
    s.open.mockRejectedValueOnce(new Error('not a pdf'));
    await expect(s.pages.thumb(recipe())).rejects.toThrow('not a pdf');
    await expect(s.pages.thumb(recipe())).resolves.toMatch(/^blob:/);
    expect(s.open).toHaveBeenCalledTimes(2);
  });

  it('dispose gives back every picture, closes the PDF, and nothing more is rendered', async () => {
    const s = setup();
    const a = await s.pages.thumb(recipe());
    const b = await s.pages.page(3);
    s.pages.dispose();
    s.pages.dispose();
    expect(s.revoked.sort()).toEqual([a, b].sort());
    expect(s.destroy).toHaveBeenCalledTimes(1);
    await expect(s.pages.thumb(recipe({ pages: { from: 40, to: 40 } }))).rejects.toThrow(/closed/i);
  });

  it('dispose while a render is waiting: that picture is dropped (and given back), the PDF still closed', async () => {
    const s = setup();
    const waiting = s.pages.thumb(recipe());
    s.pages.dispose();
    await expect(waiting).rejects.toThrow(/closed/i);
    expect(s.destroy.mock.calls.length).toBeLessThanOrEqual(1);
    for (const u of s.created) expect(s.revoked).toContain(u);
  });

  it('a picture that was asked for before dispose and finishes after it is revoked at once', async () => {
    let finish: (b: Blob) => void = () => {};
    const s = setup({ render: () => new Promise<Blob>((r) => (finish = r)) });
    const p = s.pages.page(2);
    await new Promise((r) => setTimeout(r, 5)); // the render is in flight
    s.pages.dispose();
    finish(new Blob(['x'], { type: 'image/webp' }));
    await expect(p).rejects.toThrow(/closed/i);
    for (const u of s.created) expect(s.revoked).toContain(u);
  });
});
