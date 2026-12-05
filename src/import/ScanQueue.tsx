import { ArrowDown, ArrowUp, Crop, ScanLine, Sparkles, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Button, Notice } from '../components/ui';
import { toDecodableBlob } from '../images/compress';
import { checkImageFile } from './files';
import { CropEditor } from './CropEditor';
import { cropToCorners } from './crop';
import type { Corners } from './perspective';

// "סריקה במצלמה" (Phase 8a item 4, PLAN.md §13ג): photograph a recipe page by page. Pages can be
// added, reordered, deleted and cropped by their four corners; the queue then feeds the usual
// photo import as several images, in this order.

interface ScanPage {
  id: number;
  original: Blob;
  /** The original photo's preview (the crop editor always starts from it). */
  originalUrl: string;
  current: Blob;
  url: string;
  corners: Corners | null;
}

interface Props {
  max: number;
  disabled: boolean;
  onSubmit: (pages: Blob[]) => void;
}

let nextId = 1;

export function ScanQueue({ max, disabled, onSubmit }: Props) {
  const [pages, setPages] = useState<ScanPage[]>([]);
  const [cropping, setCropping] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cropError, setCropError] = useState<string | null>(null);
  const urls = useRef(new Set<string>());

  useEffect(() => {
    const live = urls.current;
    return () => {
      for (const u of live) URL.revokeObjectURL(u);
    };
  }, []);

  function urlFor(b: Blob): string {
    const u = URL.createObjectURL(b);
    urls.current.add(u);
    return u;
  }
  function drop(u: string) {
    URL.revokeObjectURL(u);
    urls.current.delete(u);
  }

  // Photos are decoded in parallel, but join the queue strictly in the order they were taken: each
  // add waits for the one before it. Pages still being read count against the limit.
  const addChain = useRef<Promise<void>>(Promise.resolve());
  const reading = useRef(0);

  function onAdd(e: ChangeEvent<HTMLInputElement>) {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    setError(null);
    if (!files.length) return;
    if (pages.length + reading.current + files.length > max) {
      setError(`אפשר עד ${max} עמודים בסריקה אחת.`);
      return;
    }
    const bad = files.find((f) => checkImageFile(f) !== 'ok');
    if (bad) {
      setError(checkImageFile(bad) === 'size' ? 'התמונה גדולה מדי (עד 25MB).' : 'הקובץ אינו תמונה נתמכת (JPG, PNG, WebP, HEIC).');
      return;
    }
    reading.current += files.length;
    setBusy(true);
    const decoding = Promise.all(files.map((f) => toDecodableBlob(f)));
    addChain.current = addChain.current.then(async () => {
      try {
        const decodables = await decoding;
        const added = decodables.map((f) => {
          const u = urlFor(f);
          return { id: nextId++, original: f, originalUrl: u, current: f, url: u, corners: null };
        });
        setPages((ps) => [...ps, ...added]);
      } catch {
        setError('הקובץ אינו תמונה נתמכת (JPG, PNG, WebP, HEIC).');
      } finally {
        reading.current -= files.length;
        if (reading.current === 0) setBusy(false);
      }
    });
  }

  function move(index: number, by: -1 | 1) {
    setPages((ps) => {
      const next = [...ps];
      const [p] = next.splice(index, 1);
      if (p) next.splice(index + by, 0, p);
      return next;
    });
  }

  function remove(id: number) {
    setPages((ps) => {
      const p = ps.find((x) => x.id === id);
      if (p) {
        drop(p.url);
        drop(p.originalUrl);
      }
      return ps.filter((x) => x.id !== id);
    });
  }

  async function applyCrop(id: number, corners: Corners) {
    const page = pages.find((p) => p.id === id);
    if (!page) return;
    setBusy(true);
    setCropError(null);
    try {
      const cropped = await cropToCorners(page.original, corners);
      const u = urlFor(cropped);
      if (page.url !== page.originalUrl) drop(page.url);
      setPages((ps) => ps.map((p) => (p.id === id ? { ...p, current: cropped, url: u, corners } : p)));
      setCropping(null);
    } catch {
      setCropError('לא הצלחנו ליישר את התמונה. אפשר לנסות שוב, או לשלוח אותה כמו שהיא.');
    } finally {
      setBusy(false);
    }
  }

  const croppingIndex = pages.findIndex((p) => p.id === cropping);
  const croppingPage = pages[croppingIndex];
  if (croppingPage) {
    return (
      <CropEditor
        key={croppingPage.id}
        // The crop always starts from the original photo, so cropping twice never loses more.
        url={croppingPage.originalUrl}
        pageLabel={`עמוד ${croppingIndex + 1}`}
        initial={croppingPage.corners}
        busy={busy}
        error={cropError}
        onApply={(c) => void applyCrop(croppingPage.id, c)}
        onCancel={() => {
          setCropError(null);
          setCropping(null);
        }}
      />
    );
  }

  return (
    // With pages in the queue a stray paste (a photo or a link) would start an import and throw them away: the import page leaves pastes alone.
    <div className="flex min-w-0 flex-col gap-3" data-testid="scan-queue" data-blocks-paste={pages.length > 0 ? '' : undefined}>
      <label className="inline-flex min-h-11 w-fit cursor-pointer items-center gap-2 rounded-full border border-line bg-surface px-5 font-semibold text-ink hover:border-accent focus-within:outline-2">
        <ScanLine aria-hidden="true" className="size-5 shrink-0" />
        {pages.length ? 'סריקת עמוד נוסף' : 'סריקה במצלמה'}
        <input type="file" accept="image/*,.heic,.heif" capture="environment" className="sr-only" data-testid="scan-input" disabled={disabled || pages.length >= max} onChange={onAdd} />
      </label>
      {error && <Notice tone="error">{error}</Notice>}
      {pages.length > 0 && (
        <>
          <ol className="flex min-w-0 flex-col gap-2" aria-label="עמודי הסריקה">
            {pages.map((p, i) => {
              const label = `עמוד ${i + 1}`;
              return (
                <li key={p.id} className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-line bg-surface p-2" data-testid="scan-page">
                  <img src={p.url} alt={label} className="aspect-[3/4] w-16 shrink-0 rounded-lg border border-line object-cover" data-aspect="3:4" />
                  <span className="min-w-0 flex-1 font-semibold">
                    {label}
                    {p.corners && <span className="block text-sm font-normal text-ink-muted">חתוך ומיושר</span>}
                  </span>
                  <div className="flex flex-wrap gap-1">
                    <IconAction label={`הזזה למעלה: ${label}`} disabled={i === 0} onClick={() => move(i, -1)}>
                      <ArrowUp aria-hidden="true" className="size-5" />
                    </IconAction>
                    <IconAction label={`הזזה למטה: ${label}`} disabled={i === pages.length - 1} onClick={() => move(i, 1)}>
                      <ArrowDown aria-hidden="true" className="size-5" />
                    </IconAction>
                    <IconAction label={`חיתוך: ${label}`} onClick={() => setCropping(p.id)}>
                      <Crop aria-hidden="true" className="size-5" />
                    </IconAction>
                    <IconAction label={`מחיקה: ${label}`} onClick={() => remove(p.id)}>
                      <Trash2 aria-hidden="true" className="size-5" />
                    </IconAction>
                  </div>
                </li>
              );
            })}
          </ol>
          <Button variant="primary" className="self-start" disabled={disabled} onClick={() => onSubmit(pages.map((p) => p.current))}>
            <Sparkles aria-hidden="true" className="size-5 shrink-0" />
            {pages.length === 1 ? 'קריאת המתכון מהעמוד' : `קריאת המתכון מ-${pages.length} העמודים`}
          </Button>
        </>
      )}
    </div>
  );
}

function IconAction({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex size-11 items-center justify-center rounded-full border border-line bg-surface text-ink hover:border-accent disabled:cursor-not-allowed disabled:opacity-40"
    >
      {children}
    </button>
  );
}
