// Tiny EXIF sniffers used to assert that compressed output carries no metadata (esp. GPS).
// They never throw: truncated or garbage input just reports "no EXIF".

export interface ExifInfo {
  hasExif: boolean;
  hasGps: boolean;
}

const TAG_GPS_INFO = 0x8825;

function u16(bytes: Uint8Array, offset: number, little: boolean): number | undefined {
  if (offset < 0 || offset + 2 > bytes.length) return undefined;
  const a = bytes[offset] as number;
  const b = bytes[offset + 1] as number;
  return little ? a | (b << 8) : (a << 8) | b;
}

function u32(bytes: Uint8Array, offset: number, little: boolean): number | undefined {
  if (offset < 0 || offset + 4 > bytes.length) return undefined;
  const hi = u16(bytes, offset, little);
  const lo = u16(bytes, offset + 2, little);
  if (hi === undefined || lo === undefined) return undefined;
  return little ? (lo * 0x10000 + hi) >>> 0 : (hi * 0x10000 + lo) >>> 0;
}

function matches(bytes: Uint8Array, offset: number, ascii: string): boolean {
  if (offset < 0 || offset + ascii.length > bytes.length) return false;
  for (let i = 0; i < ascii.length; i++) {
    if (bytes[offset + i] !== ascii.charCodeAt(i)) return false;
  }
  return true;
}

/** Does the TIFF block (starting at `tiff`, ending before `end`) have a GPSInfo tag in IFD0? */
function tiffHasGps(bytes: Uint8Array, tiff: number, end: number): boolean {
  const view = end >= bytes.length ? bytes : bytes.subarray(0, end);
  let little: boolean;
  if (matches(view, tiff, 'II')) little = true;
  else if (matches(view, tiff, 'MM')) little = false;
  else return false;
  if (u16(view, tiff + 2, little) !== 42) return false;
  const ifd0 = u32(view, tiff + 4, little);
  if (ifd0 === undefined) return false;
  const base = tiff + ifd0;
  const count = u16(view, base, little);
  if (count === undefined) return false;
  for (let i = 0; i < count; i++) {
    const tag = u16(view, base + 2 + i * 12, little);
    if (tag === undefined) return false; // ran off the end
    if (tag === TAG_GPS_INFO) return true;
  }
  return false;
}

export function jpegExif(bytes: Uint8Array): ExifInfo {
  const none: ExifInfo = { hasExif: false, hasGps: false };
  try {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return none;
    let pos = 2;
    while (pos + 4 <= bytes.length) {
      if (bytes[pos] !== 0xff) return none; // lost sync: not a well-formed header section
      const marker = bytes[pos + 1] as number;
      if (marker === 0xff) {
        pos += 1; // fill byte
        continue;
      }
      if (marker === 0xd9 || marker === 0xda) return none; // EOI / start of scan: headers are over
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        pos += 2; // standalone markers carry no length
        continue;
      }
      const length = u16(bytes, pos + 2, false);
      if (length === undefined || length < 2) return none;
      const segmentEnd = pos + 2 + length;
      if (marker === 0xe1 && matches(bytes, pos + 4, 'Exif\0\0')) {
        return { hasExif: true, hasGps: tiffHasGps(bytes, pos + 10, Math.min(segmentEnd, bytes.length)) };
      }
      pos = segmentEnd;
    }
    return none;
  } catch {
    return none;
  }
}

/** WebP is a RIFF container; EXIF lives in its own 'EXIF' chunk. */
export function webpHasExif(bytes: Uint8Array): boolean {
  try {
    if (!matches(bytes, 0, 'RIFF') || !matches(bytes, 8, 'WEBP')) return false;
    let pos = 12;
    while (pos + 8 <= bytes.length) {
      if (matches(bytes, pos, 'EXIF')) return true;
      const size = u32(bytes, pos + 4, true);
      if (size === undefined) return false;
      pos += 8 + size + (size % 2); // chunks are padded to even length
    }
    return false;
  } catch {
    return false;
  }
}
