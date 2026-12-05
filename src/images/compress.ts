// Browser-side photo compression: decode -> resize -> re-encode (WebP, JPEG fallback).
//
// Privacy: drawing the decoded bitmap onto a canvas and encoding the canvas produces a brand-new
// file. Nothing from the original is copied across, so EXIF (including GPS position, camera
// model and timestamps) is dropped. Orientation is applied while decoding
// (imageOrientation: 'from-image'), so the output pixels are already upright and carry no
// orientation tag. exif.ts can be used to assert this in tests.

export const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'] as const;
const EXTRA_ACCEPTED_TYPES = ['image/jpg', 'image/pjpeg', 'image/heic-sequence', 'image/heif-sequence', 'image/avif'] as const;

/** Largest file we accept before compression. */
export const MAX_INPUT_BYTES = 25 * 1024 * 1024;
/** Largest compressed blob we will send to Cloudinary. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
/** Default target ceiling for compressed output (< 1 MB). */
export const DEFAULT_MAX_OUTPUT_BYTES = 1024 * 1024;

export const DEFAULT_MAX_SIDE = 1600;
export const DEFAULT_QUALITY = 0.82;
export const THUMBNAIL_MAX_SIDE = 320;

export type FileCheck = 'ok' | 'type' | 'size';
export type OutputType = 'image/webp' | 'image/jpeg';

/**
 * Phase 8a item 5 (PLAN.md §13ג): an image that only goes to the AI (and is never stored) is sent
 * smaller and lighter; the scan kept as the recipe's original stays 1600 px WebP.
 */
export const COMPRESSION_PROFILES = {
  ai: { maxSide: 1280, quality: 0.6, type: 'image/webp' },
  archive: { maxSide: DEFAULT_MAX_SIDE, quality: DEFAULT_QUALITY, type: 'image/webp' },
} as const satisfies Record<string, Required<Pick<CompressOptions, 'maxSide' | 'quality' | 'type'>>>;

export interface CompressOptions {
  maxSide?: number;
  quality?: number;
  type?: OutputType;
  /** Maximum compressed output size in bytes (defaults to DEFAULT_MAX_OUTPUT_BYTES = 1 MB). */
  maxBytes?: number;
}

export interface CompressedImage {
  blob: Blob;
  width: number;
  height: number;
}

/** The browser could not decode the file (HEIC in Chrome, corrupt data, ...). */
export class ImageDecodeError extends Error {
  constructor(message = 'Could not decode image', options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ImageDecodeError';
  }
}

/** The compressed image is still bigger than MAX_UPLOAD_BYTES. */
export class ImageTooLargeError extends Error {
  constructor(message = 'Compressed image exceeds the upload limit') {
    super(message);
    this.name = 'ImageTooLargeError';
  }
}

const EXTENSION_TYPES: Record<string, (typeof ACCEPTED_TYPES)[number]> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  heif: 'image/heif',
  avif: 'image/webp',
};

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

function isAcceptedType(type: string): boolean {
  return (ACCEPTED_TYPES as readonly string[]).includes(type) || (EXTRA_ACCEPTED_TYPES as readonly string[]).includes(type);
}

/**
 * Pre-compression gate. Some browsers (and iOS/iPadOS share sheets) report an empty type for HEIC,
 * so when the type is blank we fall back to the file extension.
 */
export function isAcceptedFile(file: { type: string; name: string; size: number }): FileCheck {
  const type = file.type.trim().toLowerCase();
  const typeKnown = type === '' || type === 'application/octet-stream';
  const byType = isAcceptedType(type);
  const byExtension = typeKnown && extensionOf(file.name) in EXTENSION_TYPES;
  if (!byType && !byExtension) return 'type';
  if (!(file.size > 0) || file.size > MAX_INPUT_BYTES) return 'size';
  return 'ok';
}

/** Scale (w, h) down so the longer side is at most maxSide. Never upscales; result is >= 1x1. */
export function fitWithin(w: number, h: number, maxSide: number): { width: number; height: number } {
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return { width: 1, height: 1 };
  const longest = Math.max(w, h);
  const scale = Number.isFinite(maxSide) && maxSide > 0 ? Math.min(1, maxSide / longest) : 1;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
  };
}

export function isWithinUploadLimit(blob: { size: number }): boolean {
  return blob.size <= MAX_UPLOAD_BYTES;
}

// --- canvas & HEIC plumbing (browser only; not unit tested) ---------------------------------

function looksLikeHeic(file: Blob): boolean {
  if (/image\/hei[cf]/i.test(file.type)) return true;
  const name = (file as { name?: string }).name ?? '';
  return /\.(heic|heif)$/i.test(name);
}

/**
 * Converts Apple HEIC/HEIF photos to a browser-decodable JPEG blob using `heic-to` (lazy-loaded
 * only when needed), matching the TravelPlatform implementation.
 */
export async function toDecodableBlob(file: Blob): Promise<Blob> {
  let isHeicFile = looksLikeHeic(file);
  const { heicTo, isHeic } = await import('heic-to');
  if (!isHeicFile && file instanceof File) {
    try {
      isHeicFile = await isHeic(file);
    } catch {
      isHeicFile = false;
    }
  }
  if (!isHeicFile) return file;
  try {
    const jpeg = await Promise.race([
      heicTo({ blob: file, type: 'image/jpeg', quality: 0.82 }),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error('heic-timeout')), 25000)),
    ]);
    return jpeg as Blob;
  } catch {
    // Safari / iPadOS can often decode HEIC natively via <img> or createImageBitmap.
    return file;
  }
}

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

interface Surface {
  ctx: Ctx2D;
  encode(type: OutputType, quality: number): Promise<Blob>;
}

function createHtmlCanvasSurface(width: number, height: number): Surface {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is not available');
  return {
    ctx,
    encode: (type, quality) =>
      new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Canvas encoding failed'))), type, quality);
      }),
  };
}

function createSurface(width: number, height: number): Surface {
  if (typeof document !== 'undefined') {
    // Prefer HTMLCanvasElement when available: on iPadOS Safari, OffscreenCanvas.convertToBlob
    // throws on 'image/webp' instead of falling back cleanly.
    return createHtmlCanvasSurface(width, height);
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (ctx) return { ctx, encode: (type, quality) => canvas.convertToBlob({ type, quality }) };
  }
  throw new Error('2D canvas is not available');
}

interface DecodedSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  close(): void;
}

async function decodeViaImgElement(blob: Blob): Promise<DecodedSource> {
  if (typeof Image === 'undefined' || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    throw new ImageDecodeError('HTMLImageElement decoding is not available');
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('img.onerror'));
      img.src = url;
    });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) throw new Error('zero dimensions');
    return {
      source: img,
      width,
      height,
      close: () => URL.revokeObjectURL(url),
    };
  } catch (cause) {
    URL.revokeObjectURL(url);
    throw new ImageDecodeError('Could not decode image', { cause });
  }
}

async function decodeBlobOnce(blob: Blob): Promise<DecodedSource> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
    } catch {
      try {
        // Fallback for older iPadOS Safari that rejects the options dictionary.
        const bmp = await createImageBitmap(blob);
        return { source: bmp, width: bmp.width, height: bmp.height, close: () => bmp.close() };
      } catch {
        // Fall through to <img> decoding.
      }
    }
  }
  return decodeViaImgElement(blob);
}

async function decode(file: Blob): Promise<DecodedSource> {
  const preloadHeic = looksLikeHeic(file);
  const initialBlob = preloadHeic ? await toDecodableBlob(file) : file;
  try {
    return await decodeBlobOnce(initialBlob);
  } catch (firstErr) {
    if (!preloadHeic) {
      try {
        const converted = await toDecodableBlob(file);
        if (converted !== file) return await decodeBlobOnce(converted);
      } catch {
        // Ignore and rethrow the decode error below.
      }
    }
    if (firstErr instanceof ImageDecodeError) throw firstErr;
    throw new ImageDecodeError('Could not decode image', { cause: firstErr });
  }
}

/** Draws the picture; JPEG has no alpha, so a transparent background is painted white first. */
export function paintForEncoding(ctx: Ctx2D, bitmap: CanvasImageSource, width: number, height: number, type: OutputType): void {
  if (type === 'image/jpeg') {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
}

async function encodeSurface(surface: Surface, type: OutputType, quality: number): Promise<Blob> {
  try {
    const blob = await surface.encode(type, quality);
    if (type === 'image/jpeg' || blob.type === type) return blob;
  } catch {
    // OffscreenCanvas/Safari threw on 'image/webp' — fall back to JPEG below.
  }
  // The browser returned PNG or threw on WebP (Safari / iPadOS): use JPEG at the same quality.
  // JPEG has no alpha, so paint white behind transparent pixels first (otherwise they turn black).
  surface.ctx.globalCompositeOperation = 'destination-over';
  surface.ctx.fillStyle = '#ffffff';
  surface.ctx.fillRect(0, 0, surface.ctx.canvas.width, surface.ctx.canvas.height);
  return surface.encode('image/jpeg', quality);
}

function renderAtSize(decoded: DecodedSource, width: number, height: number, type: OutputType): Surface {
  const surface = createSurface(width, height);
  surface.ctx.imageSmoothingQuality = 'high';
  paintForEncoding(surface.ctx, decoded.source, width, height, type);
  return surface;
}

/** Resizes and encodes an already decoded picture (the shared step of compressImage and compressImageVariants). */
async function compressDecoded(decoded: DecodedSource, opts: CompressOptions): Promise<CompressedImage> {
  const maxSide = opts.maxSide ?? DEFAULT_MAX_SIDE;
  const quality = opts.quality ?? DEFAULT_QUALITY;
  const type = opts.type ?? 'image/webp';
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_OUTPUT_BYTES;

  let { width, height } = fitWithin(decoded.width, decoded.height, maxSide);
  let surface = renderAtSize(decoded, width, height, type);
  let blob = await encodeSurface(surface, type, quality);

  // Step 1: Lower quality progressively if still >= maxBytes (default < 1 MB).
  const qualitySteps = [quality * 0.85, quality * 0.7, 0.55, 0.45].filter((q) => q < quality);
  for (const q of qualitySteps) {
    if (blob.size < maxBytes) break;
    blob = await encodeSurface(surface, type, Math.max(0.4, q));
  }

  // Step 2: Reduce dimensions progressively if a complex photo is still >= maxBytes.
  let currentSide = Math.max(width, height);
  for (let attempt = 0; attempt < 4 && blob.size >= maxBytes && currentSide > 480; attempt++) {
    currentSide = Math.max(480, Math.round(currentSide * 0.78));
    const nextDim = fitWithin(decoded.width, decoded.height, currentSide);
    width = nextDim.width;
    height = nextDim.height;
    surface = renderAtSize(decoded, width, height, type);
    blob = await encodeSurface(surface, type, 0.65);
  }

  if (!isWithinUploadLimit(blob)) throw new ImageTooLargeError();
  return { blob, width, height };
}

export async function compressImage(file: Blob, opts: CompressOptions = {}): Promise<CompressedImage> {
  const [one] = await compressImageVariants(file, [opts]);
  if (!one) throw new ImageDecodeError('no output');
  return one;
}

/**
 * Several outputs of one photo (UX D1: the 1600 px archive scan and the 1280 px AI copy), drawn
 * from a single decode. Each is exactly what `compressImage` would give with the same options
 * (same sizes, formats and quality, nothing of the original copied across, so EXIF is gone).
 */
export async function compressImageVariants(file: Blob, variants: readonly CompressOptions[]): Promise<CompressedImage[]> {
  const decoded = await decode(file);
  try {
    const out: CompressedImage[] = [];
    for (const opts of variants) out.push(await compressDecoded(decoded, opts));
    return out;
  } finally {
    decoded.close();
  }
}

/** Small preview for instant local display (URL.createObjectURL). Never uploaded. */
export async function makeThumbnail(file: Blob, maxSide: number = THUMBNAIL_MAX_SIDE): Promise<Blob> {
  const { blob } = await compressImage(file, { maxSide, quality: 0.7 });
  return blob;
}
