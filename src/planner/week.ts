// Weekly meal planner (Phase 7 item 3; every meal of the day since 1113b item 2):
// families/{f}/plans/{weekId}. Pure helpers.
// Weeks run Sunday to Saturday (Israel). The id is ISO-style "YYYY-Www": the ISO week of the
// week's Monday, so ids sort and read like ISO weeks while the week itself starts a day earlier.
//
// Stored form v2: slots = { "<day>_<meal item id>": "recipeId,recipeId" } (at most 8 per meal).
// The rules check every key and value with one regex over the joined lists (they can't loop).
// v1 (Phase 7) had seven fixed slots of id lists; it is read and migrated to v2 on the first edit.

import { ID_RE } from '../model/recipe';
import type { OptionItem } from '../model/options';

export const PLAN_LIMITS = { perSlot: 8, cells: 84 } as const;

export const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type Day = (typeof DAYS)[number];
export const DAY_NAMES: Record<Day, string> = { sun: 'ראשון', mon: 'שני', tue: 'שלישי', wed: 'רביעי', thu: 'חמישי', fri: 'שישי', sat: 'שבת' };

/** v1 slot keys (Phase 7). */
export const LEGACY_SLOT_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'friDinner', 'satLunch'] as const;
export type LegacySlotKey = (typeof LEGACY_SLOT_KEYS)[number];
export type LegacySlots = Partial<Record<LegacySlotKey, string[]>>;

/** Recipe ids per cell; a cell is one meal of one day, keyed "<day>_<mealId>". */
export type Cells = Record<string, string[]>;

const CELL_RE = /^(sun|mon|tue|wed|thu|fri|sat)_([A-Za-z0-9_-]{1,40})$/;

export const cellKey = (day: Day, mealId: string) => `${day}_${mealId}`;
export function parseCellKey(key: string): { day: Day; mealId: string } | null {
  const m = CELL_RE.exec(key);
  return m ? { day: m[1] as Day, mealId: m[2] as string } : null;
}

export interface MealRefs {
  lunch: string | null;
  dinner: string | null;
}

/** The family's lunch and dinner items, by systemKey (they can be renamed). */
export function mealRefsOf(meals: readonly OptionItem[]): MealRefs {
  return { lunch: meals.find((m) => m.systemKey === 'lunch')?.id ?? null, dinner: meals.find((m) => m.systemKey === 'dinner')?.id ?? null };
}

export interface MealRow {
  mealId: string;
  label: string;
  /** Friday's dinner and Shabbat lunch: shown with their Shabbat names and colours. */
  shabbat: boolean;
  /** Hidden or archived meal, shown only because this day already has recipes in it. */
  hidden: boolean;
}

const SHABBAT_NAMES: Partial<Record<Day, Record<string, string>>> = {
  fri: { dinner: 'ארוחת ליל שבת' },
  sat: { lunch: 'סעודת צהרי שבת' },
};
const REMOVED_MEAL = 'ארוחה שהוסרה';

/** The meal rows of one day: visible meals in the family's order, plus any meal that already has recipes. */
export function mealsForDay(day: Day, meals: readonly OptionItem[], cells: Cells): MealRow[] {
  const byId = new Map(meals.map((m) => [m.id, m]));
  const filled = (id: string) => (cells[cellKey(day, id)] ?? []).length > 0;
  const rows: MealRow[] = [...meals]
    .sort((a, b) => a.order - b.order || a.label.localeCompare(b.label, 'he'))
    .filter((m) => (!m.archived && !m.hidden) || filled(m.id))
    .map((m) => {
      const special = m.systemKey ? SHABBAT_NAMES[day]?.[m.systemKey] : undefined;
      return { mealId: m.id, label: special ?? m.label, shabbat: special !== undefined, hidden: m.archived || m.hidden === true };
    });
  for (const key of Object.keys(cells).sort()) {
    const p = parseCellKey(key);
    if (!p || p.day !== day || byId.has(p.mealId) || !filled(p.mealId)) continue;
    // A v1 week read before the meal list was seeded keeps stand-in ids ("dinner", "lunch").
    const special = SHABBAT_NAMES[day]?.[p.mealId];
    const standIn = p.mealId === 'dinner' ? 'ארוחת ערב' : p.mealId === 'lunch' ? 'ארוחת צהריים' : null;
    rows.push({ mealId: p.mealId, label: special ?? standIn ?? REMOVED_MEAL, shabbat: special !== undefined, hidden: false });
  }
  return rows;
}

export const WEEK_ID_RE = /^20\d{2}-W(0[1-9]|[1-4]\d|5[0-3])$/;

const DAY = 86_400_000;
/** ISO week-numbering year and week of a date (by its Thursday). */
function isoWeek(d: Date): { year: number; week: number } {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dow = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dow);
  const yearStart = Date.UTC(t.getUTCFullYear(), 0, 1);
  return { year: t.getUTCFullYear(), week: Math.ceil(((t.getTime() - yearStart) / DAY + 1) / 7) };
}

export function weekIdOf(date: Date): string {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate() - date.getDay() + 1);
  const { year, week } = isoWeek(monday);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** The Sunday a week starts on (local midnight). */
export function weekStart(weekId: string): Date {
  const m = /^(\d{4})-W(\d{2})$/.exec(weekId);
  const year = Number(m?.[1] ?? 2026);
  const week = Number(m?.[2] ?? 1);
  // ISO week 1 holds 4 January; its Monday is 4 Jan minus (weekday − 1).
  const jan4 = new Date(year, 0, 4);
  const monday1 = new Date(year, 0, 4 - ((jan4.getDay() || 7) - 1));
  return new Date(monday1.getFullYear(), monday1.getMonth(), monday1.getDate() + (week - 1) * 7 - 1);
}

export function weekDays(weekId: string): Date[] {
  const s = weekStart(weekId);
  return Array.from({ length: 7 }, (_, i) => new Date(s.getFullYear(), s.getMonth(), s.getDate() + i));
}

export function addWeeks(weekId: string, n: number): string {
  const s = weekStart(weekId);
  return weekIdOf(new Date(s.getFullYear(), s.getMonth(), s.getDate() + 7 * n));
}

export function weekLabel(weekId: string): string {
  const days = weekDays(weekId);
  const first = days[0] ?? new Date();
  const last = days[6] ?? new Date();
  return new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long', year: 'numeric' }).formatRange(first, last);
}

export const dayLabel = (d: Date) => new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'numeric' }).format(d);

/** Recipe ids only: the rules check the shape, not that the recipes exist. */
const ids = (v: unknown): string[] => {
  const list = typeof v === 'string' ? (v === '' ? [] : v.split(',')) : [];
  return [...new Set(list.filter((x) => ID_RE.test(x)))].slice(0, PLAN_LIMITS.perSlot);
};
const legacyIds = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && ID_RE.test(x)).slice(0, PLAN_LIMITS.perSlot) : [];

/** A stored plan doc as it is (for backups): v1 slot lists or v2 cells, cleaned. */
export function readStoredPlan(data: unknown): { version: 1; slots: LegacySlots } | { version: 2; slots: Cells } {
  const d = typeof data === 'object' && data !== null ? (data as { slots?: unknown; schemaVersion?: unknown }) : {};
  const slots = typeof d.slots === 'object' && d.slots !== null ? (d.slots as Record<string, unknown>) : {};
  if (d.schemaVersion === 2) {
    const cells: Cells = {};
    for (const [k, v] of Object.entries(slots)) {
      if (!parseCellKey(k)) continue;
      const list = ids(v);
      if (list.length) cells[k] = list;
    }
    return { version: 2, slots: cells };
  }
  const legacy: LegacySlots = {};
  for (const k of LEGACY_SLOT_KEYS) {
    const list = legacyIds(slots[k]);
    if (list.length) legacy[k] = list;
  }
  return { version: 1, slots: legacy };
}

/** v1 → cells: weekday dinners, Friday's (Shabbat) dinner, Shabbat lunch. */
export function migrateLegacy(slots: LegacySlots, refs: MealRefs): Cells {
  const dinner = refs.dinner ?? 'dinner';
  const lunch = refs.lunch ?? 'lunch';
  const to: Record<LegacySlotKey, string> = {
    sun: cellKey('sun', dinner),
    mon: cellKey('mon', dinner),
    tue: cellKey('tue', dinner),
    wed: cellKey('wed', dinner),
    thu: cellKey('thu', dinner),
    friDinner: cellKey('fri', dinner),
    satLunch: cellKey('sat', lunch),
  };
  const cells: Cells = {};
  for (const k of LEGACY_SLOT_KEYS) {
    const list = slots[k];
    if (list?.length) cells[to[k]] = [...list];
  }
  return cells;
}

/** The cells of a stored plan doc, leniently; `legacy` = still v1 (the next write replaces it whole). */
export function readPlan(data: unknown, refs: MealRefs): { cells: Cells; legacy: boolean } {
  if (typeof data !== 'object' || data === null) return { cells: {}, legacy: false };
  const stored = readStoredPlan(data);
  if (stored.version === 2) return { cells: stored.slots, legacy: false };
  return { cells: migrateLegacy(stored.slots, refs), legacy: true };
}

/** The stored v2 form; an emptied cell is null, which the caller turns into a field delete. */
export function encodeCells(cells: Cells): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const [k, list] of Object.entries(cells)) out[k] = list.length ? list.join(',') : null;
  return out;
}

/** Meals that hold at least one recipe: the ones the rules count against the 84-cell limit. */
const usedCells = (cells: Cells) => Object.values(cells).filter((l) => l.length > 0).length;

/** Why a meal can't take a recipe (UX C4): it is there already, the meal has eight, or the week has 84 meals in use. */
export type SlotAvailability = 'ok' | 'duplicate' | 'full' | 'week-full';
export function slotAvailability(cells: Cells, key: string, recipeId?: string): SlotAvailability {
  const list = cells[key] ?? [];
  if (recipeId !== undefined && list.includes(recipeId)) return 'duplicate';
  if (list.length >= PLAN_LIMITS.perSlot) return 'full';
  if (list.length === 0 && usedCells(cells) >= PLAN_LIMITS.cells) return 'week-full';
  return 'ok';
}

export function addToSlot(cells: Cells, key: string, recipeId: string): Cells {
  if (slotAvailability(cells, key, recipeId) !== 'ok') return cells;
  return { ...cells, [key]: [...(cells[key] ?? []), recipeId] };
}

/**
 * The meal a recipe is added to by default: the next one by the time of day (breakfast until 10:30,
 * lunch until 15:00, then dinner), found by systemKey so a renamed meal still counts. A family
 * without that meal gets the next visible one after it, else the last one.
 */
export function defaultMealId(meals: readonly OptionItem[], now: Date): string | null {
  const visible = [...meals].filter((m) => !m.archived && !m.hidden).sort((a, b) => a.order - b.order);
  if (visible.length === 0) return null;
  const minutes = now.getHours() * 60 + now.getMinutes();
  const rank: Record<string, number> = { breakfast: 1, lunch: 2, dinner: 3 };
  const wanted = minutes < 10 * 60 + 30 ? 1 : minutes < 15 * 60 ? 2 : 3;
  const ranked = visible.filter((m) => m.systemKey !== null && rank[m.systemKey] !== undefined);
  const exact = ranked.find((m) => rank[m.systemKey ?? ''] === wanted);
  if (exact) return exact.id;
  const later = ranked.find((m) => (rank[m.systemKey ?? ''] ?? 0) > wanted);
  return (later ?? ranked.at(-1) ?? visible.at(-1))?.id ?? null;
}

// The planner's lost update: a pick builds the meal's whole list from the cells the page last
// rendered, and a second pick that comes before the snapshot with the first has re-rendered used
// to start from the old list and overwrite it. The page remembers what it wrote for a few seconds
// and builds on that, until the snapshot shows it (or it is too old to be believed).
//
// Fable final review L7: the memory must not outlive another device's change. Each entry also keeps the
// lists the snapshot may still legitimately show for that meal while the write has not come back (`known`:
// the snapshot the write was built on, and the lists of our own earlier picks). A snapshot that is none
// of those and not the entry itself is someone else's data: the entry is dropped and the snapshot wins.
export type Pending = Record<string, { list: string[]; at: number; known?: string[] }>;
export const PENDING_TTL_MS = 5000;

// Entries are kept per week ("<week>|<meal key>"): a pick in one week must never be laid over the
// next week's snapshot when the person moves on within the five seconds.
const pk = (week: string, key: string) => `${week}|${key}`;

const joined = (list: readonly string[] | undefined) => (list ?? []).join(',');

/**
 * `snapshot` = the raw snapshot cells (of `week`) the page had when it built this write: what the
 * snapshot may still show for these meals until the write comes back. Without it an entry is dropped
 * only when the snapshot equals it (older callers).
 */
export function recordPending(pending: Pending, next: Cells, changed: readonly string[], now: number, week = '', snapshot?: Cells): Pending {
  const out = { ...pending };
  for (const k of changed) {
    const prev = out[pk(week, k)];
    const known = snapshot !== undefined || prev?.known !== undefined ? [...new Set([...(prev?.known ?? []), ...(prev ? [joined(prev.list)] : []), ...(snapshot ? [joined(snapshot[k])] : [])])] : undefined;
    out[pk(week, k)] = { list: [...(next[k] ?? [])], at: now, ...(known ? { known } : {}) };
  }
  return out;
}

/** The snapshot's cells (of `week`) with the meals this page wrote lately in that week laid over them. */
export function withPending(cells: Cells, pending: Pending, now: number, week = ''): Cells {
  const out = { ...cells };
  const prefix = pk(week, '');
  for (const [k, p] of Object.entries(pending)) if (k.startsWith(prefix) && now - p.at <= PENDING_TTL_MS) out[k.slice(prefix.length)] = p.list;
  return out;
}

/** Forgets what the snapshot (of `week`) already shows, and anything too old: from then on the snapshot rules. */
export function prunePending(pending: Pending, cells: Cells, now: number, week = ''): Pending {
  const out: Pending = {};
  const prefix = pk(week, '');
  for (const [k, p] of Object.entries(pending)) {
    if (now - p.at > PENDING_TTL_MS) continue;
    if (k.startsWith(prefix)) {
      const shown = joined(cells[k.slice(prefix.length)]);
      if (shown === joined(p.list)) continue; // our own write came back
      if (p.known !== undefined && !p.known.includes(shown)) continue; // someone else's change: the snapshot wins
    }
    out[k] = p;
  }
  return out;
}

/** A write was refused: forget its entries, unless a newer pick has replaced them since (`at` tells). */
export function forgetPending(pending: Pending, keys: readonly string[], at: number, week = ''): Pending {
  const gone = new Set(keys.map((k) => pk(week, k)));
  return Object.fromEntries(Object.entries(pending).filter(([k, p]) => !(gone.has(k) && p.at === at)));
}

export function removeFromSlot(cells: Cells, key: string, recipeId: string): Cells {
  return { ...cells, [key]: (cells[key] ?? []).filter((x) => x !== recipeId) };
}

export function moveBetweenSlots(cells: Cells, from: string, recipeId: string, to: string): Cells {
  if (from === to) return cells;
  const target = cells[to] ?? [];
  if (target.length >= PLAN_LIMITS.perSlot && !target.includes(recipeId)) return cells;
  return addToSlot(removeFromSlot(cells, from, recipeId), to, recipeId);
}

/** Every planned recipe once, in day order (Sunday first). */
export function planRecipeIds(cells: Cells): string[] {
  const dayIndex = (k: string) => DAYS.indexOf(parseCellKey(k)?.day ?? 'sat');
  const keys = Object.keys(cells).sort((a, b) => dayIndex(a) - dayIndex(b) || a.localeCompare(b));
  const seen = new Set<string>();
  for (const k of keys) for (const id of cells[k] ?? []) seen.add(id);
  return [...seen];
}
