import { useId, useMemo, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { TextField } from '../components/ui';
import type { Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { buildIndex, toSearchDoc } from '../search/index';
import { PLAN_LIMITS } from './week';

// UX C4: "הוספת מתכון" on a meal. A search (the home page's index), then the favourites and every
// recipe; a tap adds the recipe to the meal and closes the dialog, or, with "הוספת כמה", marks it
// "נוסף ✓" and stays open. ("בישלנו לאחרונה" waits for the home page's data: UX_PLAN Decisions, B3.)

const MAX_ALL = 200;

export function PlanPickerDialog({
  title,
  recipes,
  favorites,
  options,
  ids,
  onPick,
  onClose,
  opener,
}: {
  /** The button that opened the dialog: the focus goes back to it. */
  opener?: HTMLElement | null;
  /** "הוספת מתכון: שלישי, ארוחת ערב" */
  title: string;
  /** The family's recipes that are not in the trash. */
  recipes: readonly Recipe[];
  favorites: readonly string[];
  options: OptionLists;
  /** Recipes already in this meal (as the page last saw them). */
  ids: readonly string[];
  /** Adds to the meal; false when the plan refused (a duplicate, a full meal). */
  onPick: (recipeId: string) => boolean;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [several, setSeveral] = useState(false);
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  /** "נוסף: <title>", in a live region (sr-only): the row's own "נוסף ✓" is not announced when it appears. */
  const [announce, setAnnounce] = useState('');
  const favId = useId();
  const allId = useId();
  const resultsId = useId();

  const byId = useMemo(() => new Map(recipes.map((r) => [r.id, r])), [recipes]);
  const index = useMemo(() => {
    const labels = new Map<string, string>();
    for (const list of [options.course, options.mainIngredient, options.cuisine, options.diet, options.occasion]) for (const item of list) labels.set(item.id, item.label);
    return buildIndex(recipes.map((r) => toSearchDoc(r, (id) => labels.get(id) ?? null)));
  }, [recipes, options]);
  const sorted = useMemo(() => [...recipes].sort((a, b) => a.title.localeCompare(b.title, 'he')), [recipes]);
  const q = query.trim();
  const hits = useMemo(() => (q ? index.search(q).flatMap((h) => byId.get(h.id) ?? []) : null), [index, q, byId]);

  const taken = new Set([...ids, ...added]);
  const full = taken.size >= PLAN_LIMITS.perSlot;

  function pick(r: Recipe) {
    // An added row is aria-disabled, not disabled: a disabled button that was just tapped drops the focus to the page.
    if (taken.has(r.id) || full) return;
    if (!onPick(r.id)) return;
    if (several) {
      setAdded((s) => new Set([...s, r.id]));
      setAnnounce(`נוסף: ${r.title}`);
    } else onClose();
  }

  const row = (r: Recipe, prefix: string) => {
    const done = taken.has(r.id);
    return (
      <li key={`${prefix}${r.id}`} className="min-w-0">
        <button
          type="button"
          aria-disabled={done || full ? true : undefined}
          onClick={() => pick(r)}
          className={`flex min-h-11 w-full min-w-0 items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3 py-2 text-start font-semibold ${
            done || full ? 'cursor-not-allowed opacity-60' : 'hover:border-accent'
          }`}
        >
          <bdi className="min-w-0 break-words">{r.title}</bdi>
          {done && <span className="shrink-0 text-sm font-normal text-ink-muted">{added.has(r.id) ? 'נוסף ✓' : 'כבר בארוחה'}</span>}
        </button>
      </li>
    );
  };

  const favs = recipes.length ? sorted.filter((r) => favorites.includes(r.id)) : [];

  return (
    <Dialog title={title} onClose={onClose} opener={opener}>
      <TextField label="חיפוש מתכון" type="search" data-autofocus="" value={query} onChange={(e) => setQuery(e.target.value)} />
      <label className="flex min-h-11 min-w-0 items-center gap-3">
        <input type="checkbox" checked={several} onChange={(e) => setSeveral(e.target.checked)} className="size-5 shrink-0 accent-accent" />
        <span className="min-w-0">הוספת כמה</span>
      </label>
      <p role="status" className="sr-only">
        {announce}
      </p>
      {full && <p className="text-ink-muted">בארוחה הזאת כבר {PLAN_LIMITS.perSlot} מתכונים.</p>}
      {hits ? (
        hits.length ? (
          <ul id={resultsId} className="flex min-w-0 flex-col gap-2" aria-label="תוצאות החיפוש">
            {hits.slice(0, MAX_ALL).map((r) => row(r, 'hit:'))}
          </ul>
        ) : (
          <p className="text-ink-muted">לא נמצאו מתכונים.</p>
        )
      ) : recipes.length === 0 ? (
        <p className="text-ink-muted">אין עדיין מתכונים בספר.</p>
      ) : (
        <>
          {favs.length > 0 && (
            <div role="group" aria-labelledby={favId} className="flex min-w-0 flex-col gap-2">
              <h3 id={favId} className="text-base font-bold">
                מועדפים
              </h3>
              <ul className="flex min-w-0 flex-col gap-2">{favs.map((r) => row(r, 'fav:'))}</ul>
            </div>
          )}
          <div role="group" aria-labelledby={allId} className="flex min-w-0 flex-col gap-2">
            <h3 id={allId} className="text-base font-bold">
              כל המתכונים
            </h3>
            <ul className="flex min-w-0 flex-col gap-2">{sorted.slice(0, MAX_ALL).map((r) => row(r, 'all:'))}</ul>
            {sorted.length > MAX_ALL && <p className="text-sm text-ink-muted">מוצגים {MAX_ALL} מתכונים. חפשו כדי למצוא את השאר.</p>}
          </div>
        </>
      )}
    </Dialog>
  );
}
