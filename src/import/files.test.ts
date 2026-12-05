import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { prepareAiImage, prepareImage, renderFirstPages, wrapPdf } from './files';

// UX D1: an import photo used to be decoded twice (once per copy). Now it is decoded once and both
// copies, the 1600 px archive scan and the 1280 px AI copy, are drawn from the same bitmap.

let decodes: number;
let canvasSizes: { width: number; height: number }[];

beforeEach(() => {
  decodes = 0;
  canvasSizes = [];
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => {
      decodes++;
      return { width: 3000, height: 2000, close: vi.fn() };
    }),
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    canvasSizes.push({ width: this.width, height: this.height });
    return { drawImage: vi.fn(), fillRect: vi.fn(), canvas: this, imageSmoothingQuality: 'high' } as unknown as CanvasRenderingContext2D;
  } as unknown as typeof HTMLCanvasElement.prototype.getContext);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (cb: BlobCallback, type?: string) {
    cb(new Blob(['x'.repeat(40)], { type: type ?? 'image/png' }));
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('prepareImage', () => {
  it('decodes the file once and draws both copies from that one bitmap', async () => {
    const p = await prepareImage(new File(['jpeg bytes'], 'סבתא.jpg', { type: 'image/jpeg' }));
    expect(decodes).toBe(1);
    // archive copy 1600 px on the long side, AI copy 1280 px, same shape
    expect(canvasSizes).toEqual([
      { width: 1600, height: 1067 },
      { width: 1280, height: 853 },
    ]);
    expect(p.blob.type).toBe('image/webp');
    expect(p.mimeType).toBe('image/webp');
    expect(p.data.length).toBeGreaterThan(0);
  });

  it('decodes once per file, for several files', async () => {
    for (const n of [1, 2, 3]) await prepareImage(new File(['x'], `עמוד ${n}.jpg`, { type: 'image/jpeg' }));
    expect(decodes).toBe(3);
  });

  it('prepareAiImage (the advisor) still decodes once', async () => {
    await prepareAiImage(new File(['x'], 'fridge.jpg', { type: 'image/jpeg' }));
    expect(decodes).toBe(1);
  });
});

// IMPORT_PLAN F2: a PDF opened once, its pages rendered one at a time on request. pdf.js itself is
// replaced by a small fake document, so the rules around it (range, clean-up, closing) are what is tested.
// Final review L7: a short PDF is opened once; the page count and the render share that document.
describe('renderFirstPages (one opened document for the count and the render)', () => {
  const webp = new Blob([new Uint8Array(3)], { type: 'image/webp' });
  const opened = (numPages: number) => {
    const calls: [number, number][] = [];
    return { calls, pdf: { numPages, renderPage: async (n: number, side: number) => (calls.push([n, side]), webp), destroy: () => {} } };
  };

  it('renders pages 1..n at 1600 px, in order, from the document it is given, and reports the page count', async () => {
    const { pdf, calls } = opened(4);
    const out = await renderFirstPages(pdf);
    expect(out.totalPages).toBe(4);
    expect(out.images).toHaveLength(4);
    expect(calls).toEqual([[1, 1600], [2, 1600], [3, 1600], [4, 1600]]);
  });

  it('stops at the page limit and still reports the whole count (the caller says "the first 10")', async () => {
    const { pdf, calls } = opened(10);
    const out = await renderFirstPages(pdf, 3);
    expect(out.totalPages).toBe(10);
    expect(calls.map((c) => c[0])).toEqual([1, 2, 3]);
  });

  it('a page that fails to render fails the whole call (the caller shows "לא הצלחנו לפתוח")', async () => {
    const pdf = { numPages: 3, renderPage: async (n: number) => (n === 2 ? Promise.reject(new Error('canvas gone')) : webp), destroy: () => {} };
    await expect(renderFirstPages(pdf)).rejects.toThrow('canvas gone');
  });
});

describe('wrapPdf (IMPORT_PLAN F2)', () => {
  function fakeDoc(numPages: number, over: { getPage?: (n: number) => Promise<{ cleanup: () => void }> } = {}) {
    const cleaned: number[] = [];
    const doc = {
      numPages,
      getPage: over.getPage ?? (async (n: number) => ({ cleanup: () => void cleaned.push(n) })),
    };
    return { doc, cleaned };
  }
  const webp = (size = 3) => new Blob([new Uint8Array(size)], { type: 'image/webp' });

  it('shows the page count and renders the page asked for, as an image Blob, at the size asked for', async () => {
    const { doc } = fakeDoc(24);
    const sizes: number[] = [];
    const pdf = wrapPdf(doc, async (_page, longSide) => (sizes.push(longSide), webp()), () => {});
    expect(pdf.numPages).toBe(24);
    const blob = await pdf.renderPage(7, 1600);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('image/webp');
    await pdf.renderPage(8, 2000);
    expect(sizes).toEqual([1600, 2000]);
  });

  it('cleans the page up after rendering it, also when the rendering fails', async () => {
    const { doc, cleaned } = fakeDoc(5);
    let fail = false;
    const pdf = wrapPdf(
      doc,
      async () => {
        if (fail) throw new Error('canvas gone');
        return webp();
      },
      () => {},
    );
    await pdf.renderPage(2, 1600);
    fail = true;
    await expect(pdf.renderPage(3, 1600)).rejects.toThrow('canvas gone');
    expect(cleaned).toEqual([2, 3]);
  });

  it.each([0, -1, 6, 2.5, Number.NaN])('page %s of 5 is refused without touching the document', async (n) => {
    const getPage = vi.fn(async () => ({ cleanup: () => {} }));
    const pdf = wrapPdf({ numPages: 5, getPage }, async () => webp(), () => {});
    await expect(pdf.renderPage(n, 1600)).rejects.toThrow(/page/i);
    expect(getPage).not.toHaveBeenCalled();
  });

  it.each([0, -5, Number.NaN, Number.POSITIVE_INFINITY, 100_000])('a size of %s px is refused', async (size) => {
    const { doc } = fakeDoc(5);
    const pdf = wrapPdf(doc, async () => webp(), () => {});
    await expect(pdf.renderPage(1, size)).rejects.toThrow(/size/i);
  });

  it('destroy closes the document once (calling it again does nothing) and later renders are refused', async () => {
    const { doc } = fakeDoc(5);
    const close = vi.fn();
    const pdf = wrapPdf(doc, async () => webp(), close);
    pdf.destroy();
    pdf.destroy();
    expect(close).toHaveBeenCalledTimes(1);
    await expect(pdf.renderPage(1, 1600)).rejects.toThrow(/closed/i);
  });

  it('a render that was already waiting for its page when the PDF was closed is dropped and its page cleaned', async () => {
    let release: (p: { cleanup: () => void }) => void = () => {};
    const cleanup = vi.fn();
    const pdf = wrapPdf({ numPages: 3, getPage: () => new Promise<{ cleanup: () => void }>((r) => (release = r)) }, async () => webp(), () => {});
    const pending = pdf.renderPage(1, 1600);
    pdf.destroy();
    release({ cleanup });
    await expect(pending).rejects.toThrow(/closed/i);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});
