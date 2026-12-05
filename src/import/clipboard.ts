import { IMPORT_LIMITS } from '../model/importSchema';
import { isSupportedLink } from '../model/reelUrl';

// IMPORT_PLAN E1: what was pasted decides what the import does. Pure (no DOM, no state): the
// paste event and the "הדבקה" button both build the same input and get the same answer.

export interface ClipboardInput {
  files: readonly File[];
  text: string;
  /**
   * The clipboard's HTML flavour. Accepted so callers can pass the whole clipboard, but not read:
   * the plain text is what the text box takes, and markup from another program is never trusted.
   */
  html?: string;
}

export type ClipboardKind =
  /** `extra`: usable files that were left out (the picker's limit is ten photos). */
  | { kind: 'images'; files: File[]; extra: number }
  /** `extra`: other usable files (more PDFs, photos) that were left out: one PDF per import. */
  | { kind: 'pdf'; file: File; extra: number }
  | { kind: 'link'; url: string }
  | { kind: 'text'; text: string }
  | { kind: 'empty' };

const isPdfFile = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
/** Some browsers (iOS share sheets) give HEIC an empty or generic type: the extension decides then. */
const isImageFile = (f: File) => f.type.startsWith('image/') || /\.(heic|heif)$/i.test(f.name);

/**
 * A link only when the whole text is one address (surrounding whitespace aside). A sentence with a
 * link in it, or a title above a link, stays text: the person may want to edit it before importing.
 */
function singleLink(t: string): string | null {
  if (t.length > IMPORT_LIMITS.url || /\s/.test(t)) return null;
  return isSupportedLink(t) ? t : null;
}

/** The part of the Clipboard API the button needs (`read` is missing in some browsers). */
export interface ClipboardReader {
  read?: () => Promise<readonly { types: readonly string[]; getType: (type: string) => Promise<Blob> }[]>;
  readText: () => Promise<string>;
}

const EXTENSION: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif', 'image/heic': 'heic', 'image/heif': 'heif' };

/**
 * IMPORT_PLAN E3: everything on the clipboard, for the "הדבקה" button. `read()` gives photos, a PDF
 * and text; where it is missing or fails (a browser that only lets text through), `readText()`
 * is today's behaviour. Throws when the browser refuses both: the button then explains how to paste by hand.
 * Only called on the person's tap: nothing is read before.
 */
export async function readClipboardInput(clipboard: ClipboardReader): Promise<ClipboardInput> {
  if (typeof clipboard.read === 'function') {
    try {
      const files: File[] = [];
      let text = '';
      for (const item of await clipboard.read()) {
        // One picture comes in several formats (png, html, text): the first image type of an item is the picture.
        const image = item.types.find((t) => t.startsWith('image/'));
        if (image) {
          const blob = await item.getType(image);
          files.push(new File([blob], `pasted-image-${files.length + 1}.${EXTENSION[image] ?? image.slice(6)}`, { type: blob.type || image }));
        } else if (item.types.includes('application/pdf')) {
          // Browsers don't hand a PDF over through read() today (Chromium: png, html, text only); kept for those that may.
          files.push(new File([await item.getType('application/pdf')], `pasted-${files.length + 1}.pdf`, { type: 'application/pdf' }));
        }
        if (!text && item.types.includes('text/plain')) text = await (await item.getType('text/plain')).text();
      }
      return { files, text };
    } catch {
      // Not allowed, or a format it can't hand over: readText() says whether the plain text can be read.
    }
  }
  return { files: [], text: await clipboard.readText() };
}

/**
 * Text pasted outside the text box goes after what is already there (a blank line between), so
 * nothing the person typed is lost. Never longer than the box takes: the pasted end is cut.
 */
export function appendPasted(existing: string, pasted: string): string {
  // A box holding exactly one link is what an earlier link import left behind: it is replaced, not added to.
  const before = existing.trim() && !singleLink(existing.trim()) ? existing.trimEnd() : '';
  return (before ? `${before}\n\n${pasted}` : pasted).slice(0, IMPORT_LIMITS.text);
}

/** A box the import may fill by itself: empty, or holding nothing but one link (left by an earlier import). */
export function boxIsFree(boxText: string): boolean {
  const t = boxText.trim();
  return !t || singleLink(t) !== null;
}

/** What the paste event should do (Fable review of E, M1 and M2). */
export type PasteAction = { do: 'native' } | { do: 'apply'; clip: ClipboardKind; prevent: boolean };

/**
 * Who handles a paste, given where it landed. In a text field the browser's own paste wins whenever
 * plain text came along (so a spreadsheet's text and bitmap paste as text), and a link is taken over
 * only when the box has nothing of the person's in it (typed text is never replaced). A photo or PDF
 * with no text is taken wherever the focus is; outside a field a file still wins over text.
 */
export function pasteAction(input: { files: readonly File[]; text: string; inField: boolean; boxText: string }): PasteAction {
  const clip = classifyClipboard({ files: input.files, text: input.text });
  if (clip.kind === 'empty') return { do: 'native' };
  if (input.inField && input.text.trim()) {
    return clip.kind === 'link' && boxIsFree(input.boxText) ? { do: 'apply', clip, prevent: true } : { do: 'native' };
  }
  return { do: 'apply', clip, prevent: clip.kind !== 'text' };
}

/** The button never imports a link over text the person typed: the link is added to the box instead. */
export function buttonClip(clip: ClipboardKind, boxText: string): ClipboardKind {
  return clip.kind === 'link' && !boxIsFree(boxText) ? { kind: 'text', text: clip.url } : clip;
}

/** The note for files that were left out of a paste (null when nothing was). */
export function pastedFilesNote(clip: ClipboardKind): string | null {
  if (clip.kind === 'images' && clip.extra > 0) return `הודבקו ${clip.files.length + clip.extra} קבצים; לקחנו את הראשונים`;
  if (clip.kind === 'pdf' && clip.extra > 0) return `הודבקו PDF ועוד ${clip.extra} קבצים; מייבאים רק את ה-PDF`;
  return null;
}

/** In this order: a PDF, images, one link, other text, else nothing. A file wins over text. */
export function classifyClipboard(input: ClipboardInput): ClipboardKind {
  const pdfs = input.files.filter(isPdfFile);
  const [firstPdf] = pdfs;
  const images = input.files.filter((f) => !isPdfFile(f) && isImageFile(f));
  if (firstPdf) return { kind: 'pdf', file: firstPdf, extra: pdfs.length - 1 + images.length };
  if (images.length) {
    const taken = images.slice(0, IMPORT_LIMITS.images);
    return { kind: 'images', files: taken, extra: images.length - taken.length };
  }
  const text = input.text.trim();
  if (!text) return { kind: 'empty' };
  const url = singleLink(text);
  if (url) return { kind: 'link', url };
  return { kind: 'text', text: text.slice(0, IMPORT_LIMITS.text) };
}
