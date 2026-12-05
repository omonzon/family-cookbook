// @vitest-environment node
import { describe, expect, it } from 'vitest';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { makeBookPdf } from './make-pdf';

// The test PDF is read by the real pdf.js: the page count is what the book screen shows.
async function pageCount(bytes: Buffer): Promise<number> {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes), useWasm: false, useSystemFonts: false, verbosity: 0 });
  try {
    return (await task.promise).numPages;
  } finally {
    await task.destroy();
  }
}

describe('makeBookPdf', () => {
  it.each([1, 2, 10, 24, 151])('a %i-page PDF opens in pdf.js with that many pages', async (n) => {
    expect(await pageCount(makeBookPdf(n))).toBe(n);
  });

  it('starts like a PDF, ends with an xref pointer and %%EOF', () => {
    const text = makeBookPdf(3).toString('latin1');
    expect(text.startsWith('%PDF-1.4\n')).toBe(true);
    expect(text.endsWith('%%EOF\n')).toBe(true);
    expect(text).toMatch(/startxref\n\d+\n%%EOF/);
  });

  it('page 7 of 24 says "Page 7"', async () => {
    const task = pdfjs.getDocument({ data: new Uint8Array(makeBookPdf(24)), useWasm: false, verbosity: 0 });
    try {
      const doc = await task.promise;
      const page = await doc.getPage(7);
      const text = (await page.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join('');
      expect(text).toBe('Page 7');
    } finally {
      await task.destroy();
    }
  });

  it.each([0, -1, 2.5, 5000])('%s pages is refused', (n) => {
    expect(() => makeBookPdf(n)).toThrow();
  });
});
