import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragStartEvent,
  type KeyboardCoordinateGetter,
} from '@dnd-kit/core';
import type { User } from 'firebase/auth';
import { ArrowRight, ChevronLeft, ChevronRight, GripVertical, Plus, Share2, ShoppingCart, Wand2, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { NUTRITION_DISCLAIMER } from '../calc/nutrition';
import { Loading } from '../components/states';
import { Button, Notice, SelectField, TextField } from '../components/ui';
import { useMinWidth } from '../components/useMinWidth';
import { PlanPickerDialog } from '../planner/PlanPickerDialog';
import { normalizeText } from '../model/normalize';
import type { Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { addWeekToShopping, readWeeksRecipeIds, usePlan, writeCells } from '../planner/api';
import { AutoPlanDialog } from '../planner/AutoPlanDialog';
import type { Proposal } from '../planner/autoPlan';
import { dayNutritionNotes, formatDayNutritionText, summarizeDayNutrition } from '../planner/dayNutrition';
import { formatWeeklyPlanForWhatsApp, openPlanWhatsAppShare } from '../planner/sharePlan';
import {
  DAYS,
  DAY_NAMES,
  PLAN_LIMITS,
  addToSlot,
  addWeeks,
  cellKey,
  dayLabel,
  mealRefsOf,
  mealsForDay,
  moveBetweenSlots,
  planRecipeIds,
  forgetPending,
  prunePending,
  recordPending,
  removeFromSlot,
  slotAvailability,
  weekDays,
  weekIdOf,
  weekLabel,
  withPending,
  type Cells,
  type Day,
  type MealRow,
  type Pending,
} from '../planner/week';
import { useShoppingLists } from '../shopping/api';

// "תכנון שבועי" (Phase 7 item 3; every meal of the day since 1113b item 2): recipes dragged (mouse,
// touch or keyboard) into a day's meals, or added with each meal's own picker. Days are an
// accordion (today open; all open on wide screens), so 7 days × N meals stays usable at 360px.
// Editors plan; everyone in the family sees it live.

const INSTRUCTIONS =
  'כדי לשבץ מתכון: לחצו על רווח או על Enter כדי להרים אותו, השתמשו בחצים כדי לעבור בין הארוחות (החץ פונה לכיוון הארוחה שעל המסך), ברווח כדי להניח וב-Escape כדי לבטל.';
const MAX_PICKER = 60;
const WIDE = '(min-width: 64rem)';
/** Why a meal's "הוספת מתכון" button is off (as text, not only greyed out). */
const FULL_REASON = { full: `בארוחה הזאת כבר ${PLAN_LIMITS.perSlot} מתכונים`, 'week-full': `אין מקום ליותר ארוחות בשבוע (עד ${PLAN_LIMITS.cells})` } as const;
/** The clock, read here so a handler is not "impure" to the lint rules (a pick's time stamp). */
const nowMs = () => Date.now();

/** Arrow keys jump to the nearest meal on that side of the screen, so RTL just works. */
const jumpBetweenSlots: KeyboardCoordinateGetter = (event, { context }) => {
  const dirs: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const dir = dirs[event.code];
  const { collisionRect, droppableRects, droppableContainers } = context;
  if (!dir || !collisionRect) return undefined;
  event.preventDefault();
  const cx = collisionRect.left + collisionRect.width / 2;
  const cy = collisionRect.top + collisionRect.height / 2;
  let best: { left: number; top: number; width: number; height: number } | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const c of droppableContainers.getEnabled()) {
    const r = droppableRects.get(c.id);
    // A meal inside a closed day has no box: never jump there.
    if (!r || r.width === 0 || r.height === 0) continue;
    const dx = r.left + r.width / 2 - cx;
    const dy = r.top + r.height / 2 - cy;
    const along = dx * dir[0] + dy * dir[1];
    if (along <= 8) continue;
    const across = Math.abs(dx * dir[1]) + Math.abs(dy * dir[0]);
    const score = along + across * 3;
    if (score < bestScore) {
      best = r;
      bestScore = score;
    }
  }
  if (!best) return undefined;
  return { x: best.left + best.width / 2 - collisionRect.width / 2, y: best.top + best.height / 2 - collisionRect.height / 2 };
};

type DragData = { recipeId: string; from: string | null };

function Chip({ title }: { title: string }) {
  return (
    <span className="inline-flex min-h-11 max-w-full min-w-0 items-center gap-2 rounded-full border border-accent bg-surface px-3 font-semibold shadow-card">
      <GripVertical aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />
      <bdi className="min-w-0 break-words">{title}</bdi>
    </span>
  );
}

function DraggableRecipe({ id, data, title, label }: { id: string; data: DragData; title: string; label: string }) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id, data });
  return (
    <button
      type="button"
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      aria-label={label}
      aria-roledescription="מתכון שאפשר לגרור"
      className={`inline-flex min-h-11 max-w-full min-w-0 touch-none items-center gap-2 rounded-full border border-line bg-surface px-3 text-start font-semibold hover:border-accent ${isDragging ? 'opacity-40' : ''}`}
    >
      <GripVertical aria-hidden="true" className="size-4 shrink-0 text-ink-muted" />
      <bdi className="min-w-0 break-words">{title}</bdi>
    </button>
  );
}

/** Stable test/selector name of a meal row: the systemKey when there is one ("fri-dinner"), else the id. */
const slotName = (day: Day, row: MealRow, systemKey: string | null) => `${day}-${systemKey ?? row.mealId}`;

function MealCell({
  day,
  row,
  systemKey,
  open,
  ids,
  byId,
  canEdit,
  pickable,
  wide,
  full,
  onAdd,
  onOpenPicker,
  onRemove,
}: {
  day: Day;
  row: MealRow;
  systemKey: string | null;
  open: boolean;
  ids: string[];
  byId: Map<string, Recipe>;
  canEdit: boolean;
  pickable: Recipe[];
  /** From 64rem up the meal keeps its select; below it, the "הוספת מתכון" dialog (UX C4). */
  wide: boolean;
  /** Why this meal can't take another recipe, or null. */
  full: 'full' | 'week-full' | null;
  onAdd: (recipeId: string) => void;
  onOpenPicker: (opener: HTMLElement) => void;
  onRemove: (recipeId: string) => void;
}) {
  const key = cellKey(day, row.mealId);
  const reasonId = useId();
  // Why the button is off, as text: a full meal, a full week, or a book with no recipes yet.
  const reason = full ? FULL_REASON[full] : pickable.length === 0 ? 'אין עדיין מתכונים בספר' : null;
  const { setNodeRef, isOver } = useDroppable({ id: `slot:${key}`, data: { slot: key }, disabled: !canEdit || !open });
  const title = `${DAY_NAMES[day]}, ${row.label}`;
  return (
    <li
      ref={setNodeRef}
      data-slot={slotName(day, row, systemKey)}
      aria-label={title}
      className={`flex min-w-0 flex-col gap-2 rounded-xl border-2 p-3 ${isOver ? 'border-accent bg-sunken' : row.shabbat ? 'border-olive bg-olive-soft' : 'border-line bg-surface'}`}
    >
      <h3 className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-base font-bold">
        <span className="break-words">{row.label}</span>
        {row.hidden && <span className="text-sm font-normal text-ink-muted">(מוסתרת)</span>}
      </h3>
      {ids.length ? (
        <ul className="flex min-w-0 flex-col gap-2">
          {ids.map((id) => {
            const r = byId.get(id);
            const name = r?.title ?? 'מתכון שנמחק';
            return (
              <li key={id} className="flex min-w-0 items-center gap-1" data-testid="planned">
                {canEdit && r ? (
                  <DraggableRecipe id={`in:${key}:${id}`} data={{ recipeId: id, from: key }} title={name} label={`הזזה: ${name} מ${title}`} />
                ) : r ? (
                  <a href={`#/recipe/${id}`} className="inline-flex min-h-11 min-w-0 items-center break-words text-accent-strong underline">
                    {name}
                  </a>
                ) : (
                  <span className="min-w-0 break-words text-ink-muted">{name}</span>
                )}
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => onRemove(id)}
                    aria-label={`הסרה: ${name} מ${title}`}
                    className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-sunken hover:text-danger"
                  >
                    <X aria-hidden="true" className="size-5" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-ink-muted">{canEdit ? 'אפשר לגרור לכאן מתכון' : 'עוד לא תוכנן'}</p>
      )}
      {canEdit && !wide && (
        <>
          <Button
            aria-label={`הוספת מתכון ל${title}`}
            aria-describedby={reason ? reasonId : undefined}
            disabled={reason !== null}
            onClick={(e) => onOpenPicker(e.currentTarget)}
            className="self-start"
          >
            <Plus aria-hidden="true" className="size-5" />
            הוספת מתכון
          </Button>
          {reason && (
            <p id={reasonId} className="text-sm text-ink-muted">
              {reason}
            </p>
          )}
        </>
      )}
      {canEdit && wide && pickable.length > 0 && (
        <SelectField
          label={`הוספה ל${title}`}
          value=""
          onChange={(e) => {
            if (e.target.value) onAdd(e.target.value);
          }}
        >
          <option value="">בחירת מתכון…</option>
          {pickable
            .filter((r) => !ids.includes(r.id))
            .map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
        </SelectField>
      )}
    </li>
  );
}

function initialOpenDays(weekId: string): Set<Day> {
  const wide = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(WIDE).matches;
  if (wide) return new Set(DAYS);
  const today = new Date();
  return new Set([weekId === weekIdOf(today) ? (DAYS[today.getDay()] ?? 'sun') : 'sun']);
}

export function PlannerPage({
  user,
  familyId,
  recipes,
  options,
  canEdit,
  weekId: routeWeek,
  favorites = [],
}: {
  user: User;
  familyId: string;
  recipes: readonly Recipe[];
  options: OptionLists;
  canEdit: boolean;
  weekId: string | null;
  /** My favourite recipe ids, offered first in the "הוספת מתכון" dialog. */
  favorites?: readonly string[];
}) {
  const wide = useMinWidth('64rem');
  // What this page wrote to a meal in the last few seconds: a pick builds on it, not on the older snapshot (see week.ts, Pending).
  const pendingRef = useRef<Pending>({});
  const [picker, setPicker] = useState<{ key: string; title: string; opener: HTMLElement } | null>(null);
  const [auto, setAuto] = useState<HTMLElement | null>(null);
  const weekId = routeWeek ?? weekIdOf(new Date());
  const thisWeek = weekIdOf(new Date());
  const meals = options.meal;
  const refs = useMemo(() => mealRefsOf(meals), [meals]);
  const plan = usePlan(familyId, weekId, refs);
  // Every snapshot settles what the page remembered of its own writes: what it shows is dropped, so another
  // device's edit made within the next seconds wins (it is not overwritten, a removed recipe is not resurrected).
  const readyCells = plan.status === 'ready' ? plan.cells : null;
  useEffect(() => {
    if (readyCells) pendingRef.current = prunePending(pendingRef.current, readyCells, nowMs(), weekId);
  }, [readyCells, weekId]);
  const lists = useShoppingLists(canEdit ? familyId : null);
  const [search, setSearch] = useState('');
  const [dragging, setDragging] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [target, setTarget] = useState('new');
  const [shopping, setShopping] = useState<{ listId: string; added: number; merged: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<{ week: string; days: Set<Day> }>(() => ({ week: weekId, days: initialOpenDays(weekId) }));
  // Another week: open its first day (or today) again, adjusting state during render.
  if (open.week !== weekId) setOpen({ week: weekId, days: initialOpenDays(weekId) });

  const live = useMemo(() => recipes.filter((r) => !r.deletedAt).sort((a, b) => a.title.localeCompare(b.title, 'he')), [recipes]);
  const byId = useMemo(() => new Map(recipes.map((r) => [r.id, r])), [recipes]);
  const systemKeyOf = useMemo(() => new Map(meals.map((m) => [m.id, m.systemKey])), [meals]);
  const q = normalizeText(search);
  const found = (q ? live.filter((r) => normalizeText(r.title).includes(q)) : live).slice(0, MAX_PICKER);
  const days = weekDays(weekId);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 150, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: jumpBetweenSlots }),
  );

  if (plan.status === 'error') return <Notice tone="error">{dataErrorMessage(plan.error)}</Notice>;
  if (plan.status === 'loading') return <Loading />;
  const cells = plan.cells;
  const legacy = plan.legacy;
  const rowsOf = (day: Day) => mealsForDay(day, meals, cells);

  const slotTitle = (k: string | number | undefined) => {
    const key = String(k ?? '').replace(/^slot:/, '');
    for (const day of DAYS) {
      const row = rowsOf(day).find((r) => cellKey(day, r.mealId) === key);
      if (row) return `${DAY_NAMES[day]}, ${row.label}`;
    }
    return '';
  };
  const recipeTitle = (data: unknown) => byId.get((data as DragData | undefined)?.recipeId ?? '')?.title ?? 'המתכון';
  const announcements: Announcements = {
    onDragStart: ({ active }) => `הרמת את ${recipeTitle(active.data.current)}.`,
    onDragOver: ({ active, over }) => (over ? `${recipeTitle(active.data.current)} מעל ${slotTitle(over.id)}.` : `${recipeTitle(active.data.current)} לא מעל אף ארוחה.`),
    onDragEnd: ({ active, over }) => (over ? `${recipeTitle(active.data.current)} שובץ ב${slotTitle(over.id)}.` : `${recipeTitle(active.data.current)} לא שובץ.`),
    onDragCancel: ({ active }) => `השיבוץ בוטל. ${recipeTitle(active.data.current)} לא זז.`,
  };

  /** The cells to build the next write on: the snapshot, with this page's own recent writes laid over it. */
  function current(): Cells {
    const now = nowMs();
    pendingRef.current = prunePending(pendingRef.current, cells, now, weekId);
    return withPending(cells, pendingRef.current, now, weekId);
  }
  function save(next: Cells, keys: string[]) {
    setError(null);
    const at = nowMs();
    pendingRef.current = recordPending(pendingRef.current, next, keys, at, weekId, cells); // `cells`: the snapshot this write was built on
    const week = weekId;
    writeCells(user, familyId, week, next, keys, legacy).catch((e: unknown) => {
      // Refused: what the page remembered of it is not true, so the snapshot rules again (unless a newer pick replaced it).
      pendingRef.current = forgetPending(pendingRef.current, keys, at, week);
      setError(dataErrorMessage(e));
    });
  }
  /** Adds to a meal; false when the plan refuses (a duplicate, eight in the meal, 84 meals in the week). */
  function addPick(key: string, recipeId: string): boolean {
    const base = current();
    const next = addToSlot(base, key, recipeId);
    if (next === base) return false;
    save(next, [key]);
    return true;
  }

  function onDragStart({ active }: DragStartEvent) {
    setDragging((active.data.current as DragData | undefined)?.recipeId ?? null);
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    setDragging(null);
    const data = active.data.current as DragData | undefined;
    const to = (over?.data.current as { slot?: string } | undefined)?.slot;
    if (!data || !to) return;
    if (data.from) {
      if (data.from !== to) save(moveBetweenSlots(current(), data.from, data.recipeId, to), [data.from, to]);
    } else {
      addPick(to, data.recipeId);
    }
  }

  /** The week's recipes to a shopping list: `to` is 'new' (a list named for the week) or a list id. */
  const shopFor = (week: Cells, to: string) =>
    addWeekToShopping(user, familyId, week, recipes, to === 'new' ? { newListName: `קניות לשבוע ${weekLabel(weekId)}`.slice(0, 60) } : { listId: to }, options.unit, options.aisle);

  /** "שמור לתכנון" of the automatic plan: each proposed recipe into its meal, only while that meal is still empty and the recipe not in the week. */
  function saveProposal(proposal: Proposal): { cells: Cells; added: number } {
    let next = current();
    const keys: string[] = [];
    for (const [k, id] of Object.entries(proposal)) {
      if ((next[k] ?? []).length > 0 || planRecipeIds(next).includes(id)) continue;
      const after = addToSlot(next, k, id);
      if (after === next) continue;
      next = after;
      keys.push(k);
    }
    if (keys.length) save(next, keys);
    return { cells: next, added: keys.length };
  }

  async function toShopping() {
    setBusy(true);
    setError(null);
    setShopping(null);
    try {
      setShopping(await shopFor(cells, target));
    } catch (e) {
      setError(dataErrorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  function toggleDay(day: Day, isOpen: boolean) {
    if (open.days.has(day) === isOpen) return;
    const next = new Set(open.days);
    if (isOpen) next.add(day);
    else next.delete(day);
    setOpen({ week: weekId, days: next });
  }

  const planned = planRecipeIds(cells).filter((id) => byId.get(id) && !byId.get(id)?.deletedAt);
  const grid = (
    <ol className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] items-start gap-4" aria-label={`השבוע ${weekLabel(weekId)}`} data-testid="planner-week">
      {DAYS.map((day, i) => {
        const rows = rowsOf(day);
        const count = rows.reduce((n, r) => n + (cells[cellKey(day, r.mealId)]?.length ?? 0), 0);
        const dayNut = summarizeDayNutrition(day, cells, meals, byId, options.unit);
        const isOpen = open.days.has(day);
        const shabbat = day === 'fri' || day === 'sat';
        return (
          <li key={day} data-day={day} className="min-w-0">
            <details
              open={isOpen}
              onToggle={(e) => toggleDay(day, e.currentTarget.open)}
              className={`group min-w-0 rounded-2xl border-2 ${shabbat ? 'border-olive' : 'border-line'} bg-surface`}
            >
              <summary className="flex min-h-11 min-w-0 cursor-pointer flex-wrap items-baseline gap-x-2 gap-y-1 rounded-2xl p-3">
                <h2 className="inline text-lg font-bold">{DAY_NAMES[day]}</h2>
                <span className="text-sm text-ink-muted">{dayLabel(days[i] ?? new Date())}</span>
                <span className="text-sm text-ink-muted" data-testid="day-count">
                  {count ? `${count} מתכונים` : 'ריק'}
                </span>
                {dayNut && (
                  <>
                    <span className="w-full text-xs font-semibold text-olive" data-testid="day-nutrition-summary">
                      סה״כ ליום (למנה): {formatDayNutritionText(dayNut)}
                    </span>
                    <span className="w-full text-xs text-ink-muted" data-testid="day-nutrition-note">
                      {[...dayNutritionNotes(dayNut), NUTRITION_DISCLAIMER].join(' · ')}
                    </span>
                  </>
                )}
              </summary>
              <ul className="flex min-w-0 flex-col gap-3 px-3 pb-3" aria-label={`הארוחות של יום ${DAY_NAMES[day]}`}>
                {rows.map((row) => {
                  const key = cellKey(day, row.mealId);
                  return (
                    <MealCell
                      key={row.mealId}
                      day={day}
                      row={row}
                      systemKey={systemKeyOf.get(row.mealId) ?? null}
                      open={isOpen}
                      ids={cells[key] ?? []}
                      byId={byId}
                      canEdit={canEdit}
                      pickable={live}
                      wide={wide}
                      full={(() => {
                        const v = slotAvailability(cells, key);
                        return v === 'full' || v === 'week-full' ? v : null;
                      })()}
                      onAdd={(id) => addPick(key, id)}
                      onOpenPicker={(opener) => setPicker({ key, title: `${DAY_NAMES[day]}, ${row.label}`, opener })}
                      onRemove={(id) => save(removeFromSlot(current(), key, id), [key])}
                    />
                  );
                })}
              </ul>
            </details>
          </li>
        );
      })}
    </ol>
  );

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <a href="#/" className="flex min-h-11 w-fit items-center gap-1 text-base font-semibold text-accent-strong">
        <ArrowRight aria-hidden="true" className="size-5 shrink-0" />
        חזרה לספר
      </a>
      <h1 className="font-display text-3xl font-bold sm:text-4xl">תכנון שבועי</h1>

      <nav aria-label="מעבר בין שבועות" className="flex min-w-0 flex-wrap items-center gap-3">
        <a href={`#/planner/${addWeeks(weekId, -1)}`} className="inline-flex min-h-11 items-center gap-1 rounded-full border border-line bg-surface px-4 font-semibold text-ink no-underline hover:border-accent">
          <ChevronRight aria-hidden="true" className="size-5" />
          השבוע הקודם
        </a>
        <p className="min-w-0 text-lg font-semibold" aria-live="polite" data-testid="week-label">
          {weekLabel(weekId)}
        </p>
        <a href={`#/planner/${addWeeks(weekId, 1)}`} className="inline-flex min-h-11 items-center gap-1 rounded-full border border-line bg-surface px-4 font-semibold text-ink no-underline hover:border-accent">
          השבוע הבא
          <ChevronLeft aria-hidden="true" className="size-5" />
        </a>
        {weekId !== thisWeek && (
          <a href="#/planner" className="inline-flex min-h-11 items-center font-semibold text-accent-strong underline">
            לשבוע הנוכחי
          </a>
        )}
        {planned.length > 0 && (
          <Button
            type="button"
            onClick={() => openPlanWhatsAppShare(formatWeeklyPlanForWhatsApp(weekId, cells, meals, byId, options.unit, `${window.location.origin}/#/planner/${weekId}`))}
            data-testid="share-plan-whatsapp"
          >
            <Share2 aria-hidden="true" className="size-5 shrink-0" />
            שיתוף ב-WhatsApp
          </Button>
        )}
      </nav>

      {meals.length === 0 && <Notice>רשימת הארוחות עוד לא נוצרה בספר הזה. היא תיווצר בפעם הבאה שעורך/ת יפתח/תפתח את הספר.</Notice>}
      {canEdit && (
        <p className="text-ink-muted">
          כל יום מחולק לארוחות. אפשר להוסיף ארוחות (למשל „ארוחת עשר” או „הפסקת ארבע”), לסדר אותן או להסתיר ארוחה מהתכנון ב
          <a href="#/categories" className="font-semibold text-accent-strong underline">
            ניהול קטגוריות
          </a>
          , ברשימה „ארוחות בתכנון השבועי”.
        </p>
      )}
      {canEdit && meals.length > 0 && (
        <Button variant="primary" onClick={(e) => setAuto(e.currentTarget)} className="self-start" data-testid="auto-plan">
          <Wand2 aria-hidden="true" className="size-5" />
          תכנון אוטומטי
        </Button>
      )}

      {canEdit ? (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragging(null)} accessibility={{ announcements, screenReaderInstructions: { draggable: INSTRUCTIONS } }}>
          <div className="grid min-w-0 gap-6 lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
            {/* UX C4: the drag source list is for wide screens; below 64rem each meal has its own "הוספת מתכון" dialog (drag between meals stays). */}
            {wide && (
              <section aria-labelledby="picker-h" className="flex min-w-0 flex-col gap-3 self-start rounded-2xl border border-line bg-surface p-3 shadow-card">
                <h2 id="picker-h" className="text-xl font-bold">
                  מתכונים לגרירה
                </h2>
                <TextField label="חיפוש מתכון" type="search" value={search} onChange={(e) => setSearch(e.target.value)} />
                {found.length ? (
                  <ul className="flex min-w-0 flex-wrap gap-2 lg:flex-col" data-testid="planner-picker">
                    {found.map((r) => (
                      <li key={r.id} className="min-w-0">
                        <DraggableRecipe id={`pick:${r.id}`} data={{ recipeId: r.id, from: null }} title={r.title} label={`גרירה לשבוע: ${r.title}`} />
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-ink-muted">{live.length ? 'לא נמצאו מתכונים.' : 'אין עדיין מתכונים בספר.'}</p>
                )}
              </section>
            )}
            {grid}
          </div>
          <DragOverlay>{dragging ? <Chip title={byId.get(dragging)?.title ?? ''} /> : null}</DragOverlay>
        </DndContext>
      ) : (
        grid
      )}

      {canEdit && (
        <section aria-labelledby="week-shop-h" className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card">
          <h2 id="week-shop-h" className="text-xl font-bold">
            רשימת קניות לשבוע
          </h2>
          <p>{planned.length ? `${planned.length} מתכונים מתוכננים השבוע. המצרכים יאוחדו לפי מחלקות.` : 'כשתשבצו מתכונים, אפשר יהיה להוסיף את כל המצרכים שלהם לרשימת קניות.'}</p>
          {planned.length > 0 && (
            <div className="flex min-w-0 flex-wrap items-end gap-3">
              <div className="min-w-0 flex-1 basis-60">
                <SelectField label="לאיזו רשימה" value={target} onChange={(e) => setTarget(e.target.value)}>
                  <option value="new">רשימה חדשה לשבוע הזה</option>
                  {lists.status === 'ready' &&
                    lists.data.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                </SelectField>
              </div>
              <Button variant="primary" disabled={busy} onClick={() => void toShopping()}>
                <ShoppingCart aria-hidden="true" className="size-5" />
                הוספת השבוע לרשימת הקניות
              </Button>
            </div>
          )}
          {shopping && (
            <Notice tone="success">
              נוספו {shopping.added} פריטים{shopping.merged ? ` ו-${shopping.merged} אוחדו עם פריטים קיימים` : ''}.{' '}
              <a href={`#/shopping/${shopping.listId}`} className="font-semibold text-accent-strong underline">
                לרשימה
              </a>
            </Notice>
          )}
        </section>
      )}
      {error && <Notice tone="error">{error}</Notice>}
      {picker && canEdit && (
        <PlanPickerDialog
          title={`הוספת מתכון: ${picker.title}`}
          recipes={live}
          favorites={favorites}
          options={options}
          ids={cells[picker.key] ?? []}
          opener={picker.opener}
          onPick={(id) => addPick(picker.key, id)}
          onClose={() => setPicker(null)}
        />
      )}
      {auto && canEdit && (
        <AutoPlanDialog
          familyId={familyId}
          recipes={recipes}
          options={options}
          cells={cells}
          loadRecent={() => readWeeksRecipeIds(familyId, [addWeeks(weekId, -1), addWeeks(weekId, -2)], refs)}
          onSave={saveProposal}
          onShopping={shopFor}
          lists={lists.status === 'ready' ? lists.data : []}
          opener={auto}
          onClose={() => setAuto(null)}
        />
      )}
    </div>
  );
}
