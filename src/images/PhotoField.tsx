import { Camera, ImagePlus, RotateCcw, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Button, Notice } from '../components/ui';
import { CloudImage } from './CloudImage';
import { compressImage, isAcceptedFile, makeThumbnail } from './compress';
import { idToken, photoConfig } from './config';
import { UploadCancelled, uploadErrorMessage, uploadPhoto, type UploadKind } from './upload';

type State =
  | { s: 'idle' }
  | { s: 'working'; phase: 'preparing' | 'uploading'; progress: number }
  | { s: 'error'; message: string; file: File | null };

const ASPECT_CLASS: Record<string, string> = { '4:3': 'aspect-[4/3]', '3:2': 'aspect-[3/2]' };

/**
 * Camera or gallery → compressed WebP (EXIF/GPS dropped) → signed direct upload to Cloudinary.
 * Only the public_id goes into the form; removing just clears it (the editor destroys replaced
 * images after a successful save, so cancelling an edit never loses a saved photo).
 */
export function PhotoField({
  familyId,
  kind,
  value,
  onChange,
  onUploaded,
  label,
  aspect = [4, 3],
  testId,
}: {
  familyId: string;
  kind: UploadKind;
  value: string | null;
  onChange: (publicId: string | null) => void;
  onUploaded?: (publicId: string) => void;
  /** What the photo is, e.g. "תמונה ראשית" or "תמונה לשלב 3"; used in button names. */
  label: string;
  aspect?: [number, number];
  testId: string;
}) {
  const [state, setState] = useState<State>({ s: 'idle' });
  const [preview, setPreview] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);

  // Revoke local previews; cancel an upload in flight when the field goes away.
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview);
  }, [preview]);

  if (!photoConfig) {
    return <p className="text-sm text-ink-muted">העלאת תמונות תופעל אחרי שיוגדר שירות התמונות.</p>;
  }
  const config = photoConfig;

  async function start(file: File) {
    const check = isAcceptedFile(file);
    if (check !== 'ok') {
      setState({ s: 'error', message: check === 'type' ? 'אפשר להעלות תמונות JPG, PNG, WebP או HEIC בלבד.' : 'הקובץ גדול מדי (עד 25MB).', file: null });
      return;
    }
    const controller = new AbortController();
    abort.current?.abort();
    abort.current = controller;
    setState({ s: 'working', phase: 'preparing', progress: 0 });
    try {
      const thumb = await makeThumbnail(file).catch(() => null);
      if (thumb && !controller.signal.aborted) setPreview(URL.createObjectURL(thumb));
      const { blob } = await compressImage(file);
      if (controller.signal.aborted) throw new UploadCancelled();
      setState({ s: 'working', phase: 'uploading', progress: 0 });
      const { publicId } = await uploadPhoto({
        workerUrl: config.workerUrl,
        getToken: idToken,
        familyId,
        kind,
        blob,
        signal: controller.signal,
        onProgress: (progress) => setState({ s: 'working', phase: 'uploading', progress }),
      });
      onChange(publicId);
      onUploaded?.(publicId);
      setState({ s: 'idle' });
    } catch (e) {
      if (e instanceof UploadCancelled || controller.signal.aborted) setState({ s: 'idle' });
      else setState({ s: 'error', message: uploadErrorMessage(e), file });
    } finally {
      setPreview(null);
      if (abort.current === controller) abort.current = null;
    }
  }

  function picked(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ''; // picking the same file again still fires change
    if (file) void start(file);
  }

  const working = state.s === 'working';
  const percent = working ? Math.round(state.progress * 100) : 0;

  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid={testId}>
      {value && !working && <CloudImage publicId={value} alt={label} aspect={aspect} sizes="(min-width: 768px) 50vw, 100vw" className="rounded-xl" />}
      {working && preview && (
        <img src={preview} alt="" data-aspect={`${aspect[0]}:${aspect[1]}`} className={`w-full rounded-xl object-cover opacity-70 ${ASPECT_CLASS[`${aspect[0]}:${aspect[1]}`] ?? 'aspect-[4/3]'}`} />
      )}

      {working ? (
        <div className="flex min-w-0 flex-wrap items-center gap-3" role="status">
          <progress className="h-3 min-w-0 flex-1 accent-accent" max={100} value={state.phase === 'preparing' ? undefined : percent} aria-label={`העלאת ${label}`} />
          <span className="text-sm">{state.phase === 'preparing' ? 'מכינים את התמונה…' : `מעלים… ${percent}%`}</span>
          <Button onClick={() => abort.current?.abort()} aria-label={`ביטול ההעלאה: ${label}`}>
            <X aria-hidden="true" className="size-5" />
            ביטול
          </Button>
        </div>
      ) : (
        <div className="flex min-w-0 flex-wrap gap-2">
          <Button onClick={() => camera.current?.click()} aria-label={`צילום ${label}`}>
            <Camera aria-hidden="true" className="size-5" />
            צילום
          </Button>
          <Button onClick={() => gallery.current?.click()} aria-label={value ? `החלפה: ${label}` : `בחירת ${label} מהגלריה`}>
            <ImagePlus aria-hidden="true" className="size-5" />
            {value ? 'החלפה' : 'מהגלריה'}
          </Button>
          {value && (
            <Button variant="danger" onClick={() => onChange(null)} aria-label={`הסרה: ${label}`}>
              <Trash2 aria-hidden="true" className="size-5" />
              הסרה
            </Button>
          )}
        </div>
      )}

      {state.s === 'error' && (
        <Notice tone="error">
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="min-w-0">{state.message}</span>
            {state.file && (
              <Button onClick={() => state.file && void start(state.file)}>
                <RotateCcw aria-hidden="true" className="size-5" />
                ניסיון נוסף
              </Button>
            )}
          </span>
        </Notice>
      )}

      {/* Hidden inputs: the buttons above open them. capture opens the rear camera on phones. */}
      <input ref={camera} type="file" accept="image/*,.heic,.heif" capture="environment" hidden onChange={picked} data-testid={`${testId}-camera`} />
      <input ref={gallery} type="file" accept="image/*,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif" hidden onChange={picked} data-testid={`${testId}-gallery`} />
    </div>
  );
}
