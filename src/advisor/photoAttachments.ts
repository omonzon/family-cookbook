// Batch 2 item 2: photos of the recipe for the recipe editor's AI assistant. Chosen from the
// gallery or the camera (accept="image/*" lets the phone offer both), or pasted (Ctrl+V in the
// assistant box, or the "הדבקה" button where the browser can read pictures from the clipboard).
// Every photo is shrunk to the small AI copy before it is shown (prepareAiImage, 1280px WebP), so
// what is sent is what the thumbnail shows. Nothing is uploaded or saved: the photos go to the AI
// with the next request only and are dropped after a successful run.

import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import { pasteAction } from '../import/clipboard';
import { checkImageFile, prepareAiImage, type PreparedImage } from '../import/files';
import { ADAPT_PHOTOS, DEFAULT_PHOTO_INSTRUCTION, type AdviseRequest } from '../model/adviseSchema';

type ImagePart = NonNullable<Extract<AdviseRequest, { mode: 'adapt' }>['images']>[number];

export interface AssistantPhoto {
  key: string;
  /** An object URL of the prepared copy, for the thumbnail. */
  url: string;
  part: ImagePart;
}

export const PHOTO_MESSAGES = {
  full: `אפשר לצרף עד ${ADAPT_PHOTOS.max} תמונות. הסירו תמונה כדי להוסיף אחרת.`,
  someLeftOut: (taken: number) => `אפשר לצרף עד ${ADAPT_PHOTOS.max} תמונות, ולכן צירפנו רק ${taken === 1 ? 'תמונה אחת' : `${taken} תמונות`}.`,
  badFile: 'אפשר לצרף תמונה (JPG, PNG, WebP או HEIC מ-iPhone) עד 25MB.',
  unreadable: 'לא הצלחנו לקרוא את התמונה. אפשר לנסות תמונה אחרת.',
  noImageOnClipboard: 'אין תמונה בלוח ההעתקה. העתיקו תמונה (למשל צילום מסך של המתכון) ונסו שוב.',
  clipboardBlocked: 'הדפדפן לא אפשר לקרוא את לוח ההעתקה. אפשר ללחוץ בתיבת הטקסט ולהדביק עם Ctrl+V.',
  offline: 'צירוף תמונה דורש חיבור לאינטרנט.',
} as const;

/**
 * The assistant's words and photos for the adapt request. Photos and no words ask to fill in what
 * is missing; no photos and no words is null (nothing to do). The photos go as they were prepared.
 */
export function assistantRequestFields(instruction: string, photos: readonly AssistantPhoto[]): { question: string; images?: ImagePart[] } | null {
  const question = instruction.trim();
  if (photos.length === 0) return question ? { question } : null;
  return { question: question || DEFAULT_PHOTO_INSTRUCTION, images: photos.map((p) => p.part) };
}

let seq = 0;

/** The photos of one assistant box: add (with the limit of three), remove, clear. */
export function useAssistantPhotos(prepare: (file: Blob) => Promise<PreparedImage> = prepareAiImage) {
  const [photos, setPhotos] = useState<AssistantPhoto[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The count as it is now: a second paste may land while the first photo is still being shrunk.
  const live = useRef<AssistantPhoto[]>([]);
  const pending = useRef(0);

  useEffect(
    () => () => {
      for (const p of live.current) URL.revokeObjectURL(p.url);
    },
    [],
  );

  const commit = (next: AssistantPhoto[]) => {
    live.current = next;
    setPhotos(next);
  };

  async function add(files: readonly File[]) {
    setError(null);
    if (files.length === 0) return;
    const room = ADAPT_PHOTOS.max - live.current.length - pending.current;
    if (room <= 0) {
      setError(PHOTO_MESSAGES.full);
      return;
    }
    const usable = files.filter((f) => checkImageFile(f) === 'ok');
    if (usable.length === 0) {
      setError(PHOTO_MESSAGES.badFile);
      return;
    }
    const taken = usable.slice(0, room);
    pending.current += taken.length;
    setBusy(true);
    let failed = false;
    try {
      for (const file of taken) {
        try {
          const prepared = await prepare(file);
          seq += 1;
          commit([...live.current, { key: `photo-${seq}`, url: URL.createObjectURL(prepared.blob), part: { mimeType: prepared.mimeType, data: prepared.data } }]);
        } catch {
          failed = true;
        } finally {
          pending.current -= 1;
        }
      }
    } finally {
      setBusy(pending.current > 0);
    }
    if (failed) setError(PHOTO_MESSAGES.unreadable);
    else if (usable.length > taken.length) setError(PHOTO_MESSAGES.someLeftOut(live.current.length));
    else if (usable.length < files.length) setError(PHOTO_MESSAGES.badFile);
  }

  function remove(key: string) {
    const gone = live.current.find((p) => p.key === key);
    if (gone) URL.revokeObjectURL(gone.url);
    commit(live.current.filter((p) => p.key !== key));
    setError(null);
  }

  function clear() {
    for (const p of live.current) URL.revokeObjectURL(p.url);
    commit([]);
    setError(null);
  }

  return { photos, busy, error, setError, add, remove, clear };
}

export type AssistantPhotosState = ReturnType<typeof useAssistantPhotos>;

/**
 * Ctrl+V in the assistant's text box: a pasted picture (a screenshot of a recipe) becomes a photo.
 * Pasted text stays the browser's own paste, so typing and pasting words works as before.
 */
export function onAssistantPaste(e: ClipboardEvent<HTMLTextAreaElement>, state: AssistantPhotosState, online: boolean) {
  const files = Array.from(e.clipboardData.files);
  const action = pasteAction({ files, text: e.clipboardData.getData('text/plain'), inField: true, boxText: e.currentTarget.value });
  if (action.do !== 'apply' || action.clip.kind !== 'images') return;
  e.preventDefault();
  if (!online) {
    state.setError(PHOTO_MESSAGES.offline);
    return;
  }
  void state.add(action.clip.files);
}
