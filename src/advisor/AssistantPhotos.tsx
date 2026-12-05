import { ClipboardPaste, ImagePlus, X } from 'lucide-react';
import { useRef } from 'react';
import { Button, Notice } from '../components/ui';
import { classifyClipboard, readClipboardInput, type ClipboardReader } from '../import/clipboard';
import { ADAPT_PHOTOS } from '../model/adviseSchema';
import { PHOTO_MESSAGES, type AssistantPhotosState } from './photoAttachments';

// Batch 2 item 2: the attach / paste buttons and the thumbnails of the editor assistant's photos
// (the state and the rules are in photoAttachments.ts).

const clipboardOf = (): ClipboardReader | null => {
  const c = typeof navigator === 'undefined' ? undefined : (navigator.clipboard as (Clipboard & ClipboardReader) | undefined);
  return c && typeof c.read === 'function' ? c : null;
};

export function AssistantPhotos({ state, online, disabled }: { state: AssistantPhotosState; online: boolean; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const { photos, busy, error } = state;
  const full = photos.length >= ADAPT_PHOTOS.max;
  const off = disabled || !online || busy || full;
  const clipboard = clipboardOf();

  async function pasteFromButton() {
    if (!clipboard) return;
    state.setError(null);
    try {
      const clip = classifyClipboard(await readClipboardInput(clipboard));
      if (clip.kind !== 'images') {
        state.setError(PHOTO_MESSAGES.noImageOnClipboard);
        return;
      }
      await state.add(clip.files);
    } catch {
      state.setError(PHOTO_MESSAGES.clipboardBlocked);
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="ai-photos">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Button disabled={off} onClick={() => input.current?.click()} data-testid="ai-photo-attach">
          <ImagePlus aria-hidden="true" className="size-5 shrink-0" />
          צירוף תמונה
        </Button>
        {clipboard && (
          <Button disabled={off} onClick={() => void pasteFromButton()} data-testid="ai-photo-paste">
            <ClipboardPaste aria-hidden="true" className="size-5 shrink-0" />
            הדבקת תמונה
          </Button>
        )}
        <span className="text-sm text-ink-muted" data-testid="ai-photo-count">
          {busy ? 'מכינים את התמונה…' : `${photos.length}/${ADAPT_PHOTOS.max} תמונות`}
        </span>
        <input
          ref={input}
          type="file"
          accept="image/*"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          data-testid="ai-photo-input"
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            void state.add(files);
          }}
        />
      </div>
      <p className="text-sm text-ink-muted">
        {online ? 'צלמו או צרפו את דף המתכון (גם צילום מסך או כרטיס בכתב יד), והעוזר ישלים ממנו את מה שחסר בטופס. אפשר גם להדביק תמונה בתיבה עם Ctrl+V.' : PHOTO_MESSAGES.offline}
      </p>
      {photos.length > 0 && (
        <ul className="flex min-w-0 flex-wrap gap-3" aria-label="התמונות שצירפתם">
          {photos.map((p, i) => (
            <li key={p.key} className="relative" data-testid="ai-photo-thumb">
              <img src={p.url} alt={`תמונה ${i + 1} שצירפתם`} className="size-24 rounded-lg border border-line object-cover" />
              <button
                type="button"
                onClick={() => state.remove(p.key)}
                aria-label={`הסרת תמונה ${i + 1}`}
                data-testid="ai-photo-remove"
                className="absolute -end-2 -top-2 inline-flex size-11 items-center justify-center rounded-full border border-line bg-surface text-ink shadow hover:border-accent"
              >
                <X aria-hidden="true" className="size-5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <Notice tone="error">
          <span data-testid="ai-photo-error">{error}</span>
        </Notice>
      )}
    </div>
  );
}
