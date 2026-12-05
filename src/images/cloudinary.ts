// Cloudinary delivery URL builder. Pure functions, no network. Upload lives in upload.ts.
//
// Public ids are `families/{familyId}/{name}`; anything else (path traversal, odd characters)
// is rejected before it can end up in an <img src>.

export const CLOUDINARY_DELIVERY = 'https://res.cloudinary.com';

export const DEFAULT_WIDTHS: readonly number[] = [320, 480, 640, 960, 1280, 1600];

/** Photos in lists (recipe tiles): shown at most ~22rem wide, so nothing above 640 is ever fetched. */
export const LIST_WIDTHS: readonly number[] = [320, 480, 640];

const PUBLIC_ID_RE = /^families\/[A-Za-z0-9_-]{1,128}\/[A-Za-z0-9_\-/]{1,200}$/;
const CLOUD_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/;

export interface ImageUrlOptions {
  /** Delivered width in CSS pixels of the image file (not device pixels). */
  width: number;
  /** [w, h] ratio, e.g. [4, 3]. Adds `ar_` and `g_auto` (smart gravity) so crops keep the subject. */
  aspect?: [number, number];
  /** Defaults to `fill` when an aspect is given, otherwise `limit` (never upscales). */
  crop?: 'fill' | 'limit';
}

export type SrcSetOptions = Omit<ImageUrlOptions, 'width'>;

export function isValidPublicId(publicId: string): boolean {
  if (publicId.includes('..')) return false;
  if (!PUBLIC_ID_RE.test(publicId)) return false;
  // `a//b` and a trailing `/` are not valid Cloudinary paths.
  return publicId.split('/').every((segment) => segment.length > 0);
}

function positiveNumber(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export function imageUrl(cloudName: string, publicId: string, opts: ImageUrlOptions): string {
  if (!CLOUD_NAME_RE.test(cloudName)) throw new Error('Invalid Cloudinary cloud name');
  if (!isValidPublicId(publicId)) throw new Error('Invalid Cloudinary public id');
  if (!Number.isInteger(opts.width) || opts.width < 1) throw new Error('Invalid image width');

  const crop = opts.crop ?? (opts.aspect ? 'fill' : 'limit');
  const parts = ['f_auto', 'q_auto', `c_${crop}`, `w_${opts.width}`];
  if (opts.aspect) {
    const [a, b] = opts.aspect;
    if (!positiveNumber(a) || !positiveNumber(b)) throw new Error('Invalid aspect ratio');
    parts.push(`ar_${a}:${b}`, 'g_auto');
  }

  const path = publicId.split('/').map(encodeURIComponent).join('/');
  return `${CLOUDINARY_DELIVERY}/${encodeURIComponent(cloudName)}/image/upload/${parts.join(',')}/${path}`;
}

export function srcSet(
  cloudName: string,
  publicId: string,
  widths: readonly number[] = DEFAULT_WIDTHS,
  opts: SrcSetOptions = {},
): string {
  if (widths.length === 0) throw new Error('srcSet needs at least one width');
  return widths.map((width) => `${imageUrl(cloudName, publicId, { ...opts, width })} ${width}w`).join(', ');
}
