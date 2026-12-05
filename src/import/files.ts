import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { COMPRESSION_PROFILES, compressImage, compressImageVariants, isAcceptedFile } from '../images/compress';
import { IMPORT_LIMITS, VIDEO_MIME } from '../model/importSchema';

// Files for import: photos (camera/gallery), PDF pages rendered to images in the browser
// (pdf.js, loaded only when a PDF is chosen), and the person's own video (metadata check only).

export const MAX_IMPORT_IMAGES = IMPORT_LIMITS.images;
export const MAX_PDF_PAGES = IMPORT_LIMITS.images;

export interface PreparedImage {
  /** The archive copy (WebP ≤1600px, EXIF gone): previews and the scan kept with the recipe. */
  blob: Blob;
  /** The AI copy's type and base64 (≤1280px, quality 0.6, Phase 8a item 5): sent, never stored. */
  mimeType: 'image/webp' | 'image/jpeg';
  data: string;
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

const mimeOf = (b: Blob): PreparedImage['mimeType'] => (b.type === 'image/jpeg' ? 'image/jpeg' : 'image/webp');

/**
 * Import photos: a small copy for the AI, and the 1600 px archive copy kept as the scan. The file
 * is decoded once and both copies are drawn from that one bitmap (UX D1); what they contain
 * (sizes, formats, EXIF dropped) is unchanged.
 */
export async function prepareImage(file: Blob): Promise<PreparedImage> {
  const [archive, ai] = await compressImageVariants(file, [{ ...COMPRESSION_PROFILES.archive }, { ...COMPRESSION_PROFILES.ai }]);
  if (!archive || !ai) throw new Error('no output');
  return { blob: archive.blob, mimeType: mimeOf(ai.blob), data: await blobToBase64(ai.blob) };
}

/** A photo that only goes to the AI (the advisor's fridge photo): the small copy only. */
export async function prepareAiImage(file: Blob): Promise<PreparedImage> {
  const { blob } = await compressImage(file, { ...COMPRESSION_PROFILES.ai });
  return { blob, mimeType: mimeOf(blob), data: await blobToBase64(blob) };
}

export function checkImageFile(file: File): 'ok' | 'type' | 'size' {
  return isAcceptedFile(file);
}

export function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
}

/** pdf.js, loaded only when a PDF is chosen: the library and its worker (no WebAssembly, the CSP has no 'wasm-unsafe-eval'). */
async function loadPdfjs() {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  return pdfjs;
}

/** No XFA, no external font or CMap fetches. */
const pdfSource = async (file: Blob) => ({ data: new Uint8Array(await file.arrayBuffer()), useWasm: false, enableXfa: false, useSystemFonts: true });

/** One pdf.js page drawn on a white canvas whose long side is `longSide` px (the scale is capped at 3×), as a WebP. */
async function drawPdfPage(page: PDFPageProxy, longSide: number): Promise<Blob> {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(3, longSide / Math.max(base.width, base.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/webp', 0.85));
  if (!blob) throw new Error('encode failed');
  return blob;
}

/**
 * Renders the first pages of an already opened PDF to images (long side ≤1600px), entirely in the browser (final review L7:
 * the import opens a short PDF once, for the page count and for this, instead of parsing it twice). The caller closes it.
 */
export async function renderFirstPages(pdf: Pick<OpenedPdf, 'numPages' | 'renderPage'>, maxPages: number = MAX_PDF_PAGES): Promise<{ images: Blob[]; totalPages: number }> {
  const images: Blob[] = [];
  const count = Math.min(pdf.numPages, maxPages);
  for (let p = 1; p <= count; p++) images.push(await pdf.renderPage(p, 1600));
  return { images, totalPages: pdf.numPages };
}

/** A PDF opened once (IMPORT_PLAN F2): pages are rendered one at a time, on request, and nothing is kept between requests. */
export interface OpenedPdf {
  numPages: number;
  /** Page `n` (1-based) as a WebP image whose long side is about `longSide` px. Rejects for a page or size out of range, and once the PDF is closed. */
  renderPage(n: number, longSide: number): Promise<Blob>;
  /** Closes the document and frees what pdf.js holds. Safe to call again. */
  destroy(): void;
}

/** The largest page render asked for (the book uses 1600 for the AI and 2000 for a cover). */
const MAX_RENDER_SIDE = 4000;

/**
 * The rules around a pdf.js document, apart from pdf.js itself (so they are tested with a fake): the
 * page and size are checked before the document is touched, a page is cleaned up after its render
 * (also when the render fails), and after `destroy` nothing renders (a render that was already waiting
 * for its page is dropped and its page cleaned up).
 */
export function wrapPdf<P extends { cleanup(): void }>(doc: { numPages: number; getPage(n: number): Promise<P> }, draw: (page: P, longSide: number) => Promise<Blob>, close: () => void): OpenedPdf {
  let closed = false;
  return {
    numPages: doc.numPages,
    async renderPage(n, longSide) {
      if (closed) throw new Error('the PDF is closed');
      if (!Number.isInteger(n) || n < 1 || n > doc.numPages) throw new Error(`no such page: ${String(n)}`);
      if (!Number.isFinite(longSide) || longSide < 1 || longSide > MAX_RENDER_SIDE) throw new Error(`bad render size: ${String(longSide)}`);
      const page = await doc.getPage(n);
      try {
        if (closed) throw new Error('the PDF is closed');
        return await draw(page, longSide);
      } finally {
        page.cleanup();
      }
    },
    destroy() {
      if (closed) return;
      closed = true;
      close();
    },
  };
}

/** Opens a PDF for page-by-page rendering. The file is handed to pdf.js once (up to 80 MB); `destroy()` ends its loading task. */
export async function openPdf(file: Blob): Promise<OpenedPdf> {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument(await pdfSource(file));
  let doc: PDFDocumentProxy;
  try {
    doc = await task.promise;
  } catch (e) {
    void task.destroy();
    throw e;
  }
  return wrapPdf(doc, drawPdfPage, () => void task.destroy());
}

export type VideoCheck = { ok: true; seconds: number | null } | { ok: false; reason: 'type' | 'size' | 'duration'; seconds?: number };

export function videoTypeOk(file: { type: string; name: string }): boolean {
  if ((VIDEO_MIME as readonly string[]).includes(file.type)) return true;
  return !file.type && /\.(mp4|mov|webm|3gp)$/i.test(file.name);
}

/** Reads the duration from the file's metadata (no upload). null when the browser can't tell. */
export function videoDuration(file: Blob, timeoutMs = 8000): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    const done = (d: number | null) => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      v.removeAttribute('src');
      resolve(d);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    v.onloadedmetadata = () => done(Number.isFinite(v.duration) ? v.duration : null);
    v.onerror = () => done(null);
    v.src = url;
  });
}

/** §13ב: at most 100 MB and 3 minutes, checked before anything is uploaded. */
export async function checkVideoFile(file: File, readDuration: (f: Blob) => Promise<number | null> = videoDuration): Promise<VideoCheck> {
  if (!videoTypeOk(file)) return { ok: false, reason: 'type' };
  if (file.size > IMPORT_LIMITS.videoBytes) return { ok: false, reason: 'size' };
  const seconds = await readDuration(file);
  if (seconds !== null && seconds > IMPORT_LIMITS.videoSeconds + 0.5) return { ok: false, reason: 'duration', seconds };
  return { ok: true, seconds };
}
