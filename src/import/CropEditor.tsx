import { Check, RotateCcw, X } from 'lucide-react';
import { useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Button, Notice } from '../components/ui';
import { DEFAULT_CORNERS, moveCorner, type Corners } from './perspective';

// Manual 4-corner crop (Phase 8a item 4): drag each corner onto the page's corner, or pick a
// corner and move it with the arrow keys (Shift = bigger steps). Coordinates are physical image
// positions, so the box is laid out left-to-right whatever the page direction.

const CORNER_LABELS = ['הפינה העליונה השמאלית', 'הפינה העליונה הימנית', 'הפינה התחתונה הימנית', 'הפינה התחתונה השמאלית'] as const;

interface Props {
  url: string;
  pageLabel: string;
  initial: Corners | null;
  busy: boolean;
  error: string | null;
  onApply: (corners: Corners) => void;
  onCancel: () => void;
}

export function CropEditor({ url, pageLabel, initial, busy, error, onApply, onCancel }: Props) {
  const [corners, setCorners] = useState<Corners>(initial ?? DEFAULT_CORNERS);
  const box = useRef<HTMLDivElement>(null);
  const dragging = useRef<number | null>(null);

  function pointTo(i: 0 | 1 | 2 | 3, clientX: number, clientY: number) {
    const r = box.current?.getBoundingClientRect();
    if (!r || r.width === 0 || r.height === 0) return;
    setCorners((c) => moveCorner(c, i, { x: (clientX - r.left) / r.width, y: (clientY - r.top) / r.height }));
  }

  function onPointerDown(e: PointerEvent<HTMLButtonElement>, i: 0 | 1 | 2 | 3) {
    e.currentTarget.setPointerCapture(e.pointerId);
    dragging.current = i;
  }
  function onPointerMove(e: PointerEvent<HTMLButtonElement>, i: 0 | 1 | 2 | 3) {
    if (dragging.current === i) pointTo(i, e.clientX, e.clientY);
  }
  function onPointerUp() {
    dragging.current = null;
  }
  function onKey(e: KeyboardEvent<HTMLButtonElement>, i: 0 | 1 | 2 | 3) {
    const step = e.shiftKey ? 0.05 : 0.01;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (!d) return;
    e.preventDefault();
    setCorners((c) => moveCorner(c, i, { x: c[i].x + (d[0] ?? 0), y: c[i].y + (d[1] ?? 0) }));
  }

  const poly = corners.map((p) => `${p.x * 100},${p.y * 100}`).join(' ');
  return (
    <section className="flex min-w-0 flex-col gap-4" aria-labelledby="crop-h" data-testid="crop-editor" data-blocks-paste>
      <h2 id="crop-h" className="text-2xl font-bold">
        חיתוך: {pageLabel}
      </h2>
      <p>גררו כל פינה אל פינת הדף, והתמונה תתיישר. אפשר גם בלי עכבר: בוחרים פינה עם Tab ומזיזים בחצים (Shift לצעד גדול).</p>
      <div className="flex min-w-0 justify-center rounded-2xl border border-line bg-sunken p-6">
        <div ref={box} dir="ltr" className="relative w-fit max-w-full touch-none select-none">
          <img src={url} alt={pageLabel} className="block max-h-[60vh] max-w-full" draggable={false} />
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full" aria-hidden="true">
            <polygon points={poly} fill="rgb(0 0 0 / 0.15)" stroke="currentColor" strokeWidth="0.6" vectorEffect="non-scaling-stroke" className="text-accent" />
          </svg>
          {corners.map((p, i) => {
            const idx = i as 0 | 1 | 2 | 3;
            return (
              <button
                key={idx}
                type="button"
                aria-label={`${CORNER_LABELS[idx]}: ${Math.round(p.x * 100)}% , ${Math.round(p.y * 100)}%`}
                data-corner={idx}
                className="absolute size-11 -translate-x-1/2 -translate-y-1/2 cursor-grab rounded-full border-4 border-accent bg-surface/80 focus-visible:outline-4 active:cursor-grabbing"
                style={{ insetInlineStart: `${p.x * 100}%`, top: `${p.y * 100}%` }}
                onPointerDown={(e) => onPointerDown(e, idx)}
                onPointerMove={(e) => onPointerMove(e, idx)}
                onPointerUp={onPointerUp}
                onPointerCancel={onPointerUp}
                onKeyDown={(e) => onKey(e, idx)}
              />
            );
          })}
        </div>
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button variant="primary" onClick={() => onApply(corners)} disabled={busy}>
          <Check aria-hidden="true" className="size-5 shrink-0" />
          {busy ? 'מיישרים…' : 'החלת החיתוך'}
        </Button>
        <Button onClick={() => setCorners(DEFAULT_CORNERS)} disabled={busy}>
          <RotateCcw aria-hidden="true" className="size-5 shrink-0" />
          כל התמונה
        </Button>
        <Button onClick={onCancel} disabled={busy}>
          <X aria-hidden="true" className="size-5 shrink-0" />
          ביטול
        </Button>
      </div>
    </section>
  );
}
