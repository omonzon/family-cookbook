import type { User } from 'firebase/auth';
import { ArrowRight, Plus, Redo2, RotateCcw, Save, Undo2 } from 'lucide-react';
import { useEffect, useReducer, useRef, useState } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { useSuppressBottomNav } from '../components/suppressBottomNav';
import { Button, Notice } from '../components/ui';
import { BlockList } from '../layout/editor/BlockList';
import { historyReducer, initHistory } from '../layout/editor/history';
import { BlockSettings, DecorPanel, PhotosPanel, ThemePanel } from '../layout/editor/panels';
import { SIZE_LABELS, warningText, type PreviewSize } from '../layout/editor/warnings';
import { RecipeLayoutView } from '../layout/RecipeLayoutView';
import { runLayoutGuardsLive, waitForLayoutReady } from '../layout-guards';
import { LAYOUT_LIMITS, applyTemplate, defaultLayout, newTextBlock, placedImages, sanitizeLayout, type RecipeLayout } from '../model/layout';
import { LayoutValidationError, prepareLayout } from '../model/layoutSchema';
import { contentOf, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { saveLayout } from '../recipes/api';
import { forceNavigate, setNavigationGuard } from '../router';

// "עריכת עמוד" (PLAN.md §13א feature 4): a separate mode from viewing, owners and editors only
// (the route and the rules both check). Live preview in three sizes, undo/redo, reset to the
// template, the layout guards before saving (warnings, never a block), and version checks so a
// second editor never overwrites silently.

type Tab = 'blocks' | 'design' | 'photos' | 'decor';
const TABS: Record<Tab, string> = { blocks: 'מבנה', design: 'תבנית ועיצוב', photos: 'תמונות', decor: 'עיטורים' };
const PREVIEW_WIDTH: Record<PreviewSize, string> = { phone: 'w-[360px]', desktop: 'w-full', a4: 'w-[186mm]' };
const SIZES: PreviewSize[] = ['phone', 'desktop', 'a4'];
const FRAME = '[data-preview-frame]';

interface Warning {
  text: string;
  size: PreviewSize;
  el: Element | undefined;
}

const frames = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60))));

async function checkPreview(size: PreviewSize): Promise<Warning[]> {
  await waitForLayoutReady();
  const report = runLayoutGuardsLive({ rootSelector: FRAME, frameSelector: FRAME, rules: ['outside-frame', 'clipped-text', 'overlap', 'broken-image', 'scrim'] });
  return report.violations.map((v) => ({ text: warningText(v, size), size, el: v.elements[0] }));
}

function highlight(warnings: Warning[]) {
  for (const el of Array.from(document.querySelectorAll('[data-guard-hit]'))) el.removeAttribute('data-guard-hit');
  for (const w of warnings) w.el?.setAttribute('data-guard-hit', '');
}

export function PageEditorPage({ user, familyId, live, options }: { user: User; familyId: string; live: Recipe; options: OptionLists }) {
  useSuppressBottomNav();
  const [initial] = useState(() => live.layout ?? defaultLayout());
  const [hist, dispatch] = useReducer(historyReducer, initial, initHistory);
  const layout = hist.present;
  const [saved, setSaved] = useState(initial);
  const [baseVersion, setBaseVersion] = useState(live.version);
  const [pendingVersion, setPendingVersion] = useState<number | null>(null);
  const [size, setSize] = useState<PreviewSize>('phone');
  const [tab, setTab] = useState<Tab>('blocks');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<Warning[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  /** What the three-size check found when saving (the live list shows only the size in view). */
  const [sweepWarnings, setSweepWarnings] = useState<Warning[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const sweeping = useRef(false);

  const content = contentOf(live);
  const images = placedImages(layout, content);
  const dirty = JSON.stringify(layout) !== JSON.stringify(saved);
  const conflict = live.version !== baseVersion && live.version !== pendingVersion;
  const set = (next: RecipeLayout) => dispatch({ type: 'set', layout: next });
  const selected = layout.blocks.find((b) => b.id === selectedId) ?? null;
  const twoColumns = size !== 'phone';

  // Unsaved-changes guard: in-app navigation and closing the tab.
  useEffect(() => {
    if (!dirty) return;
    setNavigationGuard((next) => {
      setLeaveTo(next);
      return false;
    });
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      setNavigationGuard(null);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [dirty]);

  // Undo / redo from the keyboard (not while typing in a field, where the browser's own undo works).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) dispatch({ type: 'undo' });
      else if (k === 'y' || (k === 'z' && e.shiftKey)) dispatch({ type: 'redo' });
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Live layout guards on the visible preview, a moment after each change.
  useEffect(() => {
    let cancelled = false;
    const t = setTimeout(() => {
      if (sweeping.current) return;
      void checkPreview(size).then((w) => {
        if (cancelled || sweeping.current) return;
        setWarnings(w);
        highlight(w);
      });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [layout, size]);

  /** The guards in all three sizes (switching the preview), then back to the size in view. */
  async function sweep(): Promise<Warning[]> {
    sweeping.current = true;
    const back = size;
    const all: Warning[] = [];
    for (const s of SIZES) {
      setSize(s);
      await frames();
      all.push(...(await checkPreview(s)));
    }
    setSize(back);
    await frames();
    sweeping.current = false;
    return all;
  }

  async function save() {
    setSaveError(null);
    setStatus(null);
    setBusy(true);
    try {
      const found = await sweep();
      setSweepWarnings(found);
      highlight(found.filter((w) => w.size === size));
      const valid = prepareLayout(sanitizeLayout(layout, content), content);
      // "Save anyway" after a conflict: build on their version, so the rules accept it.
      const base = conflict ? live.version : baseVersion;
      setPendingVersion(base + 1);
      await saveLayout(user, familyId, live, valid, base);
      setBaseVersion(base + 1);
      setSaved(layout);
      setStatus(found.length ? `העמוד נשמר, עם ${found.length === 1 ? 'אזהרה אחת' : `${found.length} אזהרות`} עימוד:` : 'העמוד נשמר.');
    } catch (e) {
      setPendingVersion(null);
      setSaveError(e instanceof LayoutValidationError ? `יש בעמוד הגדרות שלא עברו בדיקה (${e.issues.map((i) => i.message).join(', ')}).` : dataErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function reloadTheirs() {
    const theirs = live.layout ?? defaultLayout();
    dispatch({ type: 'reset', layout: theirs });
    setSaved(theirs);
    setBaseVersion(live.version);
  }

  const textBlocks = layout.blocks.filter((b) => b.type === 'text').length;

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <a href={`#/recipe/${live.id}`} className="flex min-h-11 w-fit items-center gap-1 text-base font-semibold text-accent-strong">
        <ArrowRight aria-hidden="true" className="size-5 shrink-0" />
        חזרה למתכון
      </a>
      <h1 className="font-display text-4xl font-black break-words">
        עריכת עמוד: <bdi>{live.title}</bdi>
      </h1>

      {conflict && (
        <div role="alert" className="flex min-w-0 flex-col gap-3 rounded-xl border border-danger bg-danger-soft px-4 py-3">
          <p className="font-semibold">העמוד השתנה, לרענן?</p>
          <p>מישהו אחר במשפחה שמר את המתכון בזמן שערכת את העמוד. אפשר לטעון את הגרסה שלהם (השינויים שלך יימחקו), או לשמור את שלך במקומה.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={reloadTheirs}>רענון לגרסה שלהם</Button>
            <Button variant="danger" disabled={busy} onClick={() => void save()}>
              שמירת הגרסה שלי בכל זאת
            </Button>
          </div>
        </div>
      )}

      {leaveTo !== null && (
        <div role="alertdialog" aria-labelledby="leave-h" className="flex min-w-0 flex-col gap-3 rounded-xl border border-accent bg-sunken px-4 py-3">
          <p id="leave-h" className="font-semibold">
            יש שינויים שלא נשמרו. לצאת בלי לשמור?
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="danger" onClick={() => forceNavigate(leaveTo)}>
              יציאה בלי לשמור
            </Button>
            <Button autoFocus onClick={() => setLeaveTo(null)}>
              המשך עריכה
            </Button>
          </div>
        </div>
      )}

      <div className="sticky top-0 z-20 flex min-w-0 flex-wrap items-center gap-2 border-b border-line bg-paper py-2" data-overlay role="toolbar" aria-label="פעולות בעמוד">
        <Button aria-label="ביטול הפעולה האחרונה" disabled={!hist.past.length} onClick={() => dispatch({ type: 'undo' })}>
          <Undo2 aria-hidden="true" className="size-5" />
          ביטול
        </Button>
        <Button aria-label="שחזור הפעולה" disabled={!hist.future.length} onClick={() => dispatch({ type: 'redo' })}>
          <Redo2 aria-hidden="true" className="size-5" />
          שחזור
        </Button>
        <Button onClick={() => set(applyTemplate(layout, layout.templateId))}>
          <RotateCcw aria-hidden="true" className="size-5" />
          חזרה לתבנית
        </Button>
        <Button variant="primary" disabled={busy} onClick={() => void save()}>
          <Save aria-hidden="true" className="size-5" />
          {busy ? 'בודק ושומר…' : 'שמירת העמוד'}
        </Button>
        {dirty && <span className="text-sm text-ink-muted">יש שינויים שלא נשמרו</span>}
      </div>
      {status && (
        <Notice tone="success">
          {status}
          {sweepWarnings.length > 0 && (
            <ul className="mt-1 list-inside list-disc" data-testid="save-warnings">
              {sweepWarnings.map((w, i) => (
                <li key={i}>{w.text}</li>
              ))}
            </ul>
          )}
        </Notice>
      )}
      {saveError && <Notice tone="error">{saveError}</Notice>}

      <section aria-labelledby="settings-h" className="@container flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-surface p-4 shadow-card">
        <h2 id="settings-h" className="sr-only">
          הגדרות העמוד
        </h2>
        <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label="חלקי העורך">
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <Button key={t} aria-pressed={tab === t} className={tab === t ? 'border-accent bg-sunken' : ''} onClick={() => setTab(t)}>
              {TABS[t]}
            </Button>
          ))}
        </div>

        {tab === 'blocks' && (
          <div className="flex min-w-0 flex-col gap-4">
            <p className="text-ink-muted">
              {twoColumns ? 'כך מסודרים הבלוקים בשתי העמודות. גוררים בין המשבצות, או משתמשים בכפתורים.' : 'זה הסדר בטלפון (ובהדפסה צרה). בתצוגת מחשב אפשר לסדר גם את העמודות.'}
            </p>
            <BlockList
              layout={layout}
              twoColumns={twoColumns}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onChange={(blocks) => set({ ...layout, blocks })}
            />
            {selected && (
              <BlockSettings
                layout={layout}
                block={selected}
                onBlock={(b) => set({ ...layout, blocks: layout.blocks.map((x) => (x.id === b.id ? b : x)) })}
                onRemove={() => {
                  setSelectedId(null);
                  set(sanitizeLayout({ ...layout, blocks: layout.blocks.filter((x) => x.id !== selected.id) }, content));
                }}
              />
            )}
            <Button
              className="self-start"
              disabled={textBlocks >= LAYOUT_LIMITS.textBlocks}
              onClick={() => {
                const b = newTextBlock(layout.blocks.length);
                set({ ...layout, blocks: [...layout.blocks, b] });
                setSelectedId(b.id);
              }}
            >
              <Plus aria-hidden="true" className="size-5" />
              בלוק טקסט חופשי
            </Button>
          </div>
        )}
        {tab === 'design' && <ThemePanel layout={layout} onTemplate={(id) => set(applyTemplate(layout, id))} onTheme={(theme) => set({ ...layout, theme })} />}
        {tab === 'photos' && (
          <PhotosPanel
            recipe={live}
            layout={layout}
            images={images}
            onImage={(img) => {
              const { source: _source, ...entry } = img;
              void _source;
              set({ ...layout, images: [...layout.images.filter((i) => i.imageId !== img.imageId), entry] });
            }}
            onReset={(id) => set({ ...layout, images: layout.images.filter((i) => i.imageId !== id) })}
          />
        )}
        {tab === 'decor' && <DecorPanel recipe={live} layout={layout} images={images} onDecor={(decor) => set({ ...layout, decor })} />}
      </section>

      <section aria-labelledby="checks-h" className="flex min-w-0 flex-col gap-2">
        <h2 id="checks-h" className="text-xl font-bold">
          בדיקת עימוד
        </h2>
        {warnings.length === 0 ? (
          <p role="status" className="text-olive">
            לא נמצאו בעיות ב{SIZE_LABELS[size] === 'A4' ? 'עמוד A4' : `תצוגת ${SIZE_LABELS[size]}`}.
          </p>
        ) : (
          <ul role="status" className="flex min-w-0 flex-col gap-1" data-testid="layout-warnings">
            {warnings.map((w, i) => (
              <li key={i} className="flex min-w-0 flex-wrap items-center gap-2 text-danger">
                <span className="min-w-0 break-words">{w.text}</span>
                {w.el && w.size === size && (
                  <Button className="text-sm" onClick={() => w.el?.scrollIntoView({ block: 'center' })}>
                    הצגה
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="preview-h" className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h2 id="preview-h" className="text-xl font-bold">
            תצוגה מקדימה
          </h2>
          <div className="flex flex-wrap gap-2" role="group" aria-label="גודל התצוגה">
            {SIZES.map((s) => (
              <Button key={s} aria-pressed={size === s} className={size === s ? 'border-accent bg-sunken' : ''} onClick={() => setSize(s)}>
                {SIZE_LABELS[s]}
              </Button>
            ))}
          </div>
        </div>
        <div className="flex min-w-0 justify-center rounded-2xl bg-sunken p-2 @container">
          <div data-preview-frame data-preview-size={size} className={`${PREVIEW_WIDTH[size]} max-w-full min-w-0 rounded-xl bg-paper p-4`}>
            <RecipeLayoutView recipe={live} options={options} layout={layout} preview={{ showEmpty: true, selectedId }} />
          </div>
        </div>
      </section>
    </div>
  );
}
