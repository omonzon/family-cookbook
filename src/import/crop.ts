import { outputSize, toPixels, warpPerspective, type Corners } from './perspective';

// Applies a 4-corner crop to a photo in the browser (Phase 8a item 4). The result is a new image:
// like compressImage, nothing from the original file (EXIF, GPS) is carried over.

/** Work on at most this many pixels on the long side (speed on phones); the archive keeps ≤1600. */
const WORK_MAX_SIDE = 2400;
const OUT_MAX_SIDE = 1600;

// ---------------------------------------------------------------------------------------------
// IMPORT_PLAN G5: the main photo of a recipe, cut out of the original photo or page by the box the AI found.

/** The longest side of a cover (the recipe page never shows more, and Cloudinary resizes to it anyway). */
export const COVER_MAX_SIDE = 1600;

/** A box in fractions (0-1) of a picture: `{x, y}` its top-left corner, `{w, h}` its size. */
export interface BoxFractions {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The box as a whole-pixel rectangle of a `width × height` picture, never reaching past it, at least 1 px each way. */
export function cropRect(width: number, height: number, box: BoxFractions): { sx: number; sy: number; sw: number; sh: number } {
  const sx = Math.min(Math.max(0, Math.round(box.x * width)), width - 1);
  const sy = Math.min(Math.max(0, Math.round(box.y * height)), height - 1);
  const sw = Math.max(1, Math.min(Math.round(box.w * width), width - sx));
  const sh = Math.max(1, Math.min(Math.round(box.h * height), height - sy));
  return { sx, sy, sw, sh };
}

/** The output size of a crop: as it is, or scaled down so the long side is at most `maxSide`. */
export function coverOutputSize(sw: number, sh: number, maxSide: number = COVER_MAX_SIDE): { width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  return { width: Math.max(1, Math.round(sw * scale)), height: Math.max(1, Math.round(sh * scale)) };
}

/**
 * Cuts the box out of a photo (or a rendered PDF page) and re-encodes it as WebP (quality 0.9, long side
 * at most 1600). No perspective, and like the other crops here the result is drawn on a canvas, so
 * nothing from the original file (EXIF, GPS) is carried over. The picture is read the way it is shown
 * (orientation applied), which is how the AI saw it, so the fractions fit.
 */
export async function cropBox(file: Blob, box: BoxFractions): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const { sx, sy, sw, sh } = cropRect(bitmap.width, bitmap.height, box);
    const { width, height } = coverOutputSize(sw, sh);
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const ctx = out.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => out.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/webp', 0.9));
  } finally {
    bitmap.close();
  }
}

export async function cropToCorners(file: Blob, corners: Corners): Promise<Blob> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const scale = Math.min(1, WORK_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const sw = Math.max(1, Math.round(bitmap.width * scale));
    const sh = Math.max(1, Math.round(bitmap.height * scale));
    const srcCanvas = document.createElement('canvas');
    srcCanvas.width = sw;
    srcCanvas.height = sh;
    const sctx = srcCanvas.getContext('2d', { willReadFrequently: true });
    if (!sctx) throw new Error('2D canvas is not available');
    sctx.drawImage(bitmap, 0, 0, sw, sh);
    const src = sctx.getImageData(0, 0, sw, sh);
    const quad = toPixels(corners, sw, sh);
    const { width, height } = outputSize(quad, OUT_MAX_SIDE);
    const warped = warpPerspective({ width: sw, height: sh, data: src.data }, quad, width, height);
    const out = document.createElement('canvas');
    out.width = width;
    out.height = height;
    const octx = out.getContext('2d');
    if (!octx) throw new Error('2D canvas is not available');
    const image = octx.createImageData(width, height);
    image.data.set(warped.data);
    octx.putImageData(image, 0, 0);
    return await new Promise<Blob>((resolve, reject) => out.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/webp', 0.92));
  } finally {
    bitmap.close();
  }
}
