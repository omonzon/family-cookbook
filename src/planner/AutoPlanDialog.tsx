import { RefreshCw, ShieldCheck, Shuffle, ShoppingCart, Wand2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { adviseErrorMessage } from '../advisor/api';
import { NUTRITION_DISCLAIMER } from '../calc/nutrition';
import { Dialog } from '../components/Dialog';
import { Button, Notice, SelectField, TextField } from '../components/ui';
import { LIST_LABELS, type OptionItem } from '../model/options';
import type { Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import {
  DEFAULT_PROTEIN_G,
  NO_FILTERS,
  PROTEIN_MAX_G,
  TAG_LISTS,
  autoPlan,
  loadAutoPrefs,
  proteinPerServingG,
  replaceCells,
  saveAutoPrefs,
  swapCell,
  targetCells,
  type AutoFilters,
  type AutoPlanResult,
  type AutoPrefs,
  type Proposal,
  type TagList,
} from './autoPlan';
import { buildCheckRequest, workerCheck, type CheckSend } from './checkPlan';
import { DAYS, DAY_NAMES, mealsForDay, parseCellKey, type Cells, type Day } from './week';

// "תכנון אוטומטי" (FEATURE_PLAN_RECIME row 5): choose days, meals and filters, see a proposal for
// the week's empty meals, swap or rebuild it, and only "שמור לתכנון" writes it. Then the week can go
// to a shopping list. The proposal is local, with no AI. FEATURE_PLAN_BATCH2 item 3: a chosen diet
// is checked against the ingredients too ("לא נכללו" lists what was left out and why), lunch and
// dinner aim at a protein target, and an optional "בדיקה עם AI" sends the dishes (content only) for
// a second look and replaces what doesn't fit.

const TIMES = [15, 30, 45, 60, 90, 120] as const;
const TAG_HINT: Record<TagList, string> = { course: 'אחד מהמסומנים', diet: 'כל המסומנים', mainIngredient: 'אחד מהמסומנים', occasion: 'אחד מהמסומנים' };
/** A fresh seed for each proposal (module level: a handler that calls it stays "pure" to the lint rules). */
const randomSeed = () => Math.floor(Math.random() * 2 ** 31);

const visibleMeals = (meals: readonly OptionItem[]) => [...meals].filter((m) => !m.archived && !m.hidden).sort((a, b) => a.order - b.order);

function defaultPrefs(meals: readonly OptionItem[]): AutoPrefs {
  const dinner = visibleMeals(meals).find((m) => m.systemKey === 'dinner');
  return { days: [...DAYS], mealIds: dinner ? [dinner.id] : [], shabbatLunch: true, filters: { ...NO_FILTERS, proteinMinG: DEFAULT_PROTEIN_G } };
}

const PROTEIN_MEAL_KEYS = new Set(['lunch', 'dinner']);

function checkSummary(rejected: number, left: number): string {
  if (rejected === 0) return 'הבדיקה עם AI: כל המנות מתאימות.';
  const base = rejected === 1 ? 'מנה אחת לא התאימה' : `${rejected} מנות לא התאימו`;
  const end =
    left === 0
      ? rejected === 1
        ? ' והוחלפה.'
        : ' והוחלפו.'
      : `. ${left === 1 ? 'ארוחה אחת נשארה ריקה' : `${left} ארוחות נשארו ריקות`}: אין עוד מתכונים מתאימים.`;
  return `${base}${end}${rejected > left ? ' המנות החדשות עוד לא נבדקו עם AI.' : ''}`;
}

function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex min-h-11 min-w-0 items-center gap-2">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-5 shrink-0 accent-accent" />
      <span className="min-w-0 break-words">{children}</span>
    </label>
  );
}

const toggle = <T,>(list: readonly T[], v: T, on: boolean): T[] => (on ? [...new Set([...list, v])] : list.filter((x) => x !== v));

export interface ShoppingTarget {
  id: string;
  name: string;
}

export function AutoPlanDialog({
  familyId,
  recipes,
  options,
  cells,
  loadRecent,
  onSave,
  onShopping,
  lists,
  onClose,
  opener,
  seed = randomSeed,
  check = workerCheck,
}: {
  familyId: string;
  /** Every recipe of the book (the trash too: it is left out here). */
  recipes: readonly Recipe[];
  options: OptionLists;
  /** The week as the page shows it now. */
  cells: Cells;
  /** Recipe ids of the previous two weeks. */
  loadRecent: () => Promise<string[]>;
  /** Writes the proposal into the week's empty meals; the week as written and how many meals were added. */
  onSave: (proposal: Proposal) => { cells: Cells; added: number };
  /** `target`: 'new' (a new list for the week) or a list id. */
  onShopping: (cells: Cells, target: string) => Promise<{ listId: string; added: number; merged: number }>;
  lists: readonly ShoppingTarget[];
  onClose: () => void;
  opener?: HTMLElement | null;
  seed?: () => number;
  /** "בדיקה עם AI"; null hides it (no Worker in this build). */
  check?: CheckSend | null;
}) {
  const meals = options.meal;
  const [prefs, setPrefs] = useState<AutoPrefs>(() => {
    const saved = loadAutoPrefs(familyId);
    if (!saved) return defaultPrefs(meals);
    const ids = new Set(visibleMeals(meals).map((m) => m.id));
    return { ...saved, mealIds: saved.mealIds.filter((id) => ids.has(id)) };
  });
  const [step, setStep] = useState<'choose' | 'preview' | 'saved'>('choose');
  const [loading, setLoading] = useState(false);
  const [recent, setRecent] = useState<string[] | null>(null);
  const [plan, setPlan] = useState<{ result: AutoPlanResult; proposal: Proposal; tried: Record<string, string[]>; seed: number } | null>(null);
  const [saved, setSaved] = useState<{ cells: Cells; added: number } | null>(null);
  const [target, setTarget] = useState('new');
  const [shopping, setShopping] = useState<{ listId: string; added: number; merged: number } | null>(null);
  const [shopError, setShopError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [announce, setAnnounce] = useState('');
  // The AI check: rejected recipe ids (kept out of rebuilds and swaps until the next "הצג הצעה"),
  // their reasons, and protein estimates per serving for recipes with no nutrition.
  const [banned, setBanned] = useState<string[]>([]);
  const [aiReasons, setAiReasons] = useState<Record<string, string>>({});
  const [estimates, setEstimates] = useState<Record<string, number>>({});
  const [checking, setChecking] = useState(false);
  const [checkMsg, setCheckMsg] = useState<string | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  // A new step replaces the button that was pressed: the focus (and the scroll) goes to the step's heading.
  const stepRef = useRef<HTMLHeadingElement>(null);
  const firstStep = useRef(true);
  useEffect(() => {
    if (firstStep.current) {
      firstStep.current = false;
      return;
    }
    stepRef.current?.focus();
  }, [step]);

  const byId = useMemo(() => new Map(recipes.map((r) => [r.id, r])), [recipes]);
  const live = recipes.filter((r) => !r.deletedAt);
  const vis = visibleMeals(meals);
  const lunch = vis.find((m) => m.systemKey === 'lunch');
  const targets = targetCells(prefs.days, prefs.mealIds, prefs.shabbatLunch, meals);
  const input = (seedValue: number, rec: readonly string[], ban: readonly string[] = banned) => ({
    recipes,
    cells,
    targets,
    filters: prefs.filters,
    recent: rec,
    seed: seedValue,
    diets: options.diet,
    meals,
    banned: ban,
  });
  const proteinTarget = prefs.filters.proteinMinG ?? null;
  const proteinMeals = new Set(vis.filter((m) => m.systemKey !== null && PROTEIN_MEAL_KEYS.has(m.systemKey)).map((m) => m.id));
  const targetOf = (cell: string) => {
    const p = parseCellKey(cell);
    return proteinTarget !== null && p && proteinMeals.has(p.mealId) ? proteinTarget : null;
  };
  const chosenDiets = options.diet.filter((d) => (prefs.filters.tags.diet ?? []).includes(d.id));

  const setFilters = (f: Partial<AutoFilters>) => setPrefs((p) => ({ ...p, filters: { ...p.filters, ...f } }));
  const setTag = (list: TagList, id: string, on: boolean) => setPrefs((p) => ({ ...p, filters: { ...p.filters, tags: { ...p.filters.tags, [list]: toggle(p.filters.tags[list] ?? [], id, on) } } }));

  const cellTitle = (key: string) => {
    const p = parseCellKey(key);
    if (!p) return key;
    const row = mealsForDay(p.day, meals, {}).find((r) => r.mealId === p.mealId);
    return `${DAY_NAMES[p.day]}, ${row?.label ?? ''}`;
  };

  function build(rec: readonly string[], ban: readonly string[] = banned) {
    const s = seed();
    const result = autoPlan(input(s, rec, ban));
    setPlan({ result, proposal: result.proposal, tried: {}, seed: s });
    setCheckMsg(null);
    setCheckError(null);
  }

  async function preview() {
    saveAutoPrefs(familyId, prefs);
    setLoading(true);
    let rec = recent;
    if (rec === null) {
      // The previous weeks only steer the choice: if they can't be read (offline, no cache), plan without them.
      rec = await loadRecent().catch(() => []);
      setRecent(rec);
    }
    // The filters may have changed: an earlier AI verdict is about the old ones.
    setBanned([]);
    setAiReasons({});
    build(rec, []);
    setLoading(false);
    setStep('preview');
  }

  async function aiCheck() {
    if (!plan || !check) return;
    const current = plan;
    setChecking(true);
    setCheckMsg(null);
    setCheckError(null);
    try {
      const dishes = Object.values(current.proposal).flatMap((id) => byId.get(id) ?? []);
      const res = await check(buildCheckRequest(familyId, dishes, chosenDiets.map((d) => d.label), proteinTarget, options.unit));
      if (res.status === 'off_topic') {
        setCheckError('הבדיקה עם AI לא הצליחה הפעם. אפשר לנסות שוב.');
        return;
      }
      const rejected = new Map(res.matches.map((m) => [m.id, m.reason]));
      const nextBanned = [...new Set([...banned, ...rejected.keys()])];
      const replace = Object.entries(current.proposal).filter(([, id]) => rejected.has(id)).map(([k]) => k);
      const proposal = replace.length ? replaceCells(input(current.seed, recent ?? [], nextBanned), current.proposal, replace) : current.proposal;
      setBanned(nextBanned);
      setAiReasons((a) => ({ ...a, ...Object.fromEntries(rejected) }));
      setEstimates((e) => ({ ...e, ...Object.fromEntries((res.estimates ?? []).map((x) => [x.id, x.proteinG])) }));
      setPlan({ ...current, proposal, tried: {} });
      const msg = checkSummary(replace.length, replace.filter((k) => !proposal[k]).length);
      setCheckMsg(msg);
      setAnnounce(msg);
    } catch (e) {
      setCheckError(adviseErrorMessage(e));
    } finally {
      setChecking(false);
    }
  }

  function swap(cell: string) {
    if (!plan) return;
    const old = plan.proposal[cell];
    const next = swapCell(input(plan.seed, recent ?? []), plan.proposal, cell, plan.tried[cell] ?? []);
    if (!next || !old) return;
    const tried = next.restart ? [old] : [...(plan.tried[cell] ?? []), old];
    setPlan({ ...plan, proposal: { ...plan.proposal, [cell]: next.id }, tried: { ...plan.tried, [cell]: tried } });
    setAnnounce(`${cellTitle(cell)}: ${byId.get(next.id)?.title ?? ''}`);
  }

  function save() {
    if (!plan) return;
    setSaved(onSave(plan.proposal));
    setStep('saved');
  }

  async function shop() {
    if (!saved) return;
    setBusy(true);
    setShopError(false);
    try {
      setShopping(await onShopping(saved.cells, target));
    } catch {
      setShopError(true);
    } finally {
      setBusy(false);
    }
  }

  const proposed = plan ? Object.entries(plan.proposal) : [];
  // "לא נכללו": the ingredient check's findings, then what the AI check rejected.
  const excludedList = [
    ...(plan?.result.excluded ?? []).filter((x) => !aiReasons[x.id]),
    ...banned.flatMap((id) => (aiReasons[id] ? [{ id, reasons: [`בדיקת AI: ${aiReasons[id]}`] }] : [])),
  ];
  const emptyTargets = targets.filter((k) => (cells[k] ?? []).length === 0).length;

  return (
    <Dialog title="תכנון אוטומטי" onClose={onClose} opener={opener}>
      <p role="status" className="sr-only">
        {announce}
      </p>
      {live.length === 0 ? (
        <>
          <Notice>אין עדיין מתכונים בספר. כשיהיו מתכונים, אפשר יהיה לתכנן את השבוע אוטומטית.</Notice>
          <Button onClick={onClose} className="self-start">
            סגירה
          </Button>
        </>
      ) : step === 'choose' ? (
        <>
          <h3 ref={stepRef} tabIndex={-1} className="text-lg font-bold outline-none">
            מה לתכנן
          </h3>
          <p className="text-ink-muted">ההצעה ממלאת רק ארוחות ריקות, ולא נשמרת עד שתלחצו „שמור לתכנון”. הבחירה נעשית במכשיר, בלי בינה מלאכותית.</p>
          <fieldset className="flex min-w-0 flex-col gap-1">
            <legend className="text-base font-bold">ימים</legend>
            <div className="flex min-w-0 flex-wrap gap-x-4">
              {DAYS.map((d: Day) => (
                <Check key={d} checked={prefs.days.includes(d)} onChange={(on) => setPrefs((p) => ({ ...p, days: DAYS.filter((x) => (x === d ? on : p.days.includes(x))) }))}>
                  {DAY_NAMES[d]}
                </Check>
              ))}
            </div>
          </fieldset>
          <fieldset className="flex min-w-0 flex-col gap-1">
            <legend className="text-base font-bold">ארוחות</legend>
            <div className="flex min-w-0 flex-wrap gap-x-4">
              {vis.map((m) => (
                <Check key={m.id} checked={prefs.mealIds.includes(m.id)} onChange={(on) => setPrefs((p) => ({ ...p, mealIds: toggle(p.mealIds, m.id, on) }))}>
                  {m.label}
                </Check>
              ))}
              {lunch && !prefs.mealIds.includes(lunch.id) && (
                <Check checked={prefs.shabbatLunch} onChange={(on) => setPrefs((p) => ({ ...p, shabbatLunch: on }))}>
                  סעודת צהרי שבת
                </Check>
              )}
            </div>
          </fieldset>
          <SelectField
            label="זמן הכנה כולל, עד"
            value={prefs.filters.maxTotalMin ?? ''}
            onChange={(e) => setFilters({ maxTotalMin: e.target.value ? Number(e.target.value) : null })}
          >
            <option value="">בלי הגבלה</option>
            {TIMES.map((t) => (
              <option key={t} value={t}>
                {t < 60 ? `${t} דקות` : t === 60 ? 'שעה' : t === 90 ? 'שעה וחצי' : 'שעתיים'}
              </option>
            ))}
          </SelectField>
          <Check checked={prefs.filters.knownTimeOnly} onChange={(on) => setFilters({ knownTimeOnly: on })}>
            רק מתכונים שרשום להם זמן
          </Check>
          <TextField
            label="יעד חלבון למנה בצהריים ובערב (גר׳)"
            hint="מתכונים עם ערכי תזונה שמגיעים ליעד מקבלים עדיפות. ריק: בלי יעד."
            name="proteinMinG"
            type="number"
            inputMode="numeric"
            min={1}
            max={PROTEIN_MAX_G}
            value={prefs.filters.proteinMinG ?? ''}
            onChange={(e) => {
              const n = Number(e.target.value);
              setFilters({ proteinMinG: e.target.value === '' || !Number.isFinite(n) || n < 1 ? null : Math.min(PROTEIN_MAX_G, Math.round(n)) });
            }}
          />
          {TAG_LISTS.map((list) => {
            const items = options[list].filter((i) => !i.archived);
            if (!items.length) return null;
            const chosen = prefs.filters.tags[list] ?? [];
            return (
              <details key={list} className="min-w-0 rounded-xl border border-line" open={chosen.length > 0}>
                <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3 font-semibold">
                  {LIST_LABELS[list]}
                  <span className="text-sm font-normal text-ink-muted">{chosen.length ? `${chosen.length} מסומנים · ${TAG_HINT[list]}` : 'הכול'}</span>
                </summary>
                <fieldset className="flex min-w-0 flex-wrap gap-x-4 px-3 pb-2">
                  <legend className="sr-only">{`${LIST_LABELS[list]} (${TAG_HINT[list]})`}</legend>
                  {items.map((i) => (
                    <Check key={i.id} checked={chosen.includes(i.id)} onChange={(on) => setTag(list, i.id, on)}>
                      {i.label}
                    </Check>
                  ))}
                </fieldset>
              </details>
            );
          })}
          {targets.length === 0 && <p className="text-ink-muted">בחרו לפחות יום אחד וארוחה אחת.</p>}
          <Button variant="primary" disabled={targets.length === 0 || loading} onClick={() => void preview()} className="self-start">
            <Wand2 aria-hidden="true" className="size-5" />
            הצג הצעה
          </Button>
        </>
      ) : step === 'preview' && plan ? (
        <>
          <h3 ref={stepRef} tabIndex={-1} className="text-lg font-bold outline-none">
            ההצעה לשבוע
          </h3>
          {emptyTargets === 0 ? (
            <Notice>כל הארוחות שבחרתם כבר מתוכננות. ההצעה ממלאת רק ארוחות ריקות.</Notice>
          ) : plan.result.suitable === 0 ? (
            <Notice>אין מתכונים שמתאימים לסינון (או שכולם כבר בשבוע הזה). אפשר להרחיב את הסינון.</Notice>
          ) : plan.result.shortage > 0 ? (
            <Notice>
              רק {plan.result.suitable} מתכונים מתאימים, אז {plan.result.shortage} ארוחות יישארו ריקות. אפשר להרחיב את הסינון.
            </Notice>
          ) : null}
          {plan.result.noRoom > 0 && <Notice>בשבוע כבר יש כמעט 84 ארוחות מתוכננות, ולכן {plan.result.noRoom} ארוחות לא ימולאו.</Notice>}
          {proposed.length > 0 && (
            <ul className="flex min-w-0 flex-col gap-2" aria-label="ההצעה לשבוע" data-testid="auto-preview">
              {proposed.map(([cell, id]) => {
                const r = byId.get(id);
                const title = r?.title ?? '';
                const known = r ? proteinPerServingG(r) : null;
                const estimate = estimates[id];
                const value = known ?? estimate ?? null;
                const target = targetOf(cell);
                const low = target !== null && value !== null && value < target;
                return (
                  <li key={cell} data-cell={cell} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface p-3">
                    <div className="flex min-w-0 flex-col">
                      <span className="text-sm text-ink-muted">{cellTitle(cell)}</span>
                      <bdi className="min-w-0 break-words font-semibold" data-testid="auto-title">
                        {title}
                      </bdi>
                      <span className="text-sm text-ink-muted" data-testid="auto-protein">
                        {known !== null ? `חלבון: ${known} גר׳` : estimate !== undefined ? `חלבון: כ-${estimate} גר׳ (הערכת AI)` : 'חלבון: לא ידוע'}
                        {low && <span className="font-semibold text-danger"> · פחות מהיעד ({target} גר׳)</span>}
                      </span>
                    </div>
                    <Button onClick={() => swap(cell)} aria-label={`החלף: ${cellTitle(cell)}`} className="px-4">
                      <Shuffle aria-hidden="true" className="size-5" />
                      החלף
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
          {proposed.length > 0 && <p className="text-sm text-ink-muted">ערכי החלבון למנה: {NUTRITION_DISCLAIMER}.</p>}
          {excludedList.length > 0 && (
            <details className="min-w-0 rounded-xl border border-line" data-testid="auto-excluded">
              <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3 font-semibold">
                לא נכללו
                <span className="text-sm font-normal text-ink-muted">{excludedList.length === 1 ? 'מתכון אחד' : `${excludedList.length} מתכונים`} · לא מתאימים לסינון</span>
              </summary>
              <div className="flex min-w-0 flex-col gap-2 px-3 pb-3">
                <p className="text-sm text-ink-muted">אם הסיבה שגויה, אפשר לתקן את המתכון או את התגית שלו.</p>
                <ul className="flex min-w-0 flex-col gap-2">
                  {excludedList.map((x) => (
                    <li key={x.id} className="flex min-w-0 flex-col">
                      <bdi className="min-w-0 break-words font-semibold">{byId.get(x.id)?.title ?? ''}</bdi>
                      <span className="min-w-0 break-words text-sm text-ink-muted">{x.reasons.join(' · ')}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          )}
          {check && proposed.length > 0 && (chosenDiets.length > 0 || proteinTarget !== null) && (
            <div className="flex min-w-0 flex-col gap-2">
              <Button disabled={checking} onClick={() => void aiCheck()} className="self-start">
                <ShieldCheck aria-hidden="true" className="size-5" />
                בדיקה עם AI
              </Button>
              <p className="text-sm text-ink-muted">
                {checking ? 'בודקים את המנות…' : 'נשלחים רק שמות המנות, המצרכים והכמויות והסינון שבחרתם. נספר במכסת ה-AI היומית, ועלול לטעות.'}
              </p>
              {checkMsg && <Notice tone="success">{checkMsg}</Notice>}
              {checkError && (
                <div data-testid="auto-check-error">
                  <Notice tone="error">{checkError}</Notice>
                </div>
              )}
            </div>
          )}
          <div className="flex min-w-0 flex-wrap gap-3">
            <Button variant="primary" disabled={proposed.length === 0} onClick={save}>
              שמור לתכנון
            </Button>
            {proposed.length > 0 && (
              <Button onClick={() => build(recent ?? [])}>
                <RefreshCw aria-hidden="true" className="size-5" />
                בנה מחדש
              </Button>
            )}
            <Button onClick={() => setStep('choose')}>חזרה לבחירה</Button>
          </div>
        </>
      ) : saved ? (
        <>
          <h3 ref={stepRef} tabIndex={-1} className="text-lg font-bold outline-none">
            נשמר בתכנון
          </h3>
          <Notice tone="success">{saved.added === 1 ? 'נוספה ארוחה אחת לתכנון השבוע.' : saved.added ? `נוספו ${saved.added} ארוחות לתכנון השבוע.` :'לא נוספו ארוחות: בינתיים הן כבר תוכננו.'}</Notice>
          <SelectField label="לאיזו רשימה" value={target} onChange={(e) => setTarget(e.target.value)}>
            <option value="new">רשימה חדשה לשבוע הזה</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </SelectField>
          <div className="flex min-w-0 flex-wrap gap-3">
            <Button variant="primary" disabled={busy} onClick={() => void shop()}>
              <ShoppingCart aria-hidden="true" className="size-5" />
              הוסף לרשימת קניות
            </Button>
            <Button onClick={onClose}>סגירה</Button>
          </div>
          {shopping && (
            <Notice tone="success">
              נוספו {shopping.added} פריטים{shopping.merged ? ` ו-${shopping.merged} אוחדו עם פריטים קיימים` : ''}.{' '}
              <a href={`#/shopping/${shopping.listId}`} className="font-semibold text-accent-strong underline">
                לרשימה
              </a>
            </Notice>
          )}
          {shopError && <Notice tone="error">לא הצלחנו להוסיף לרשימת הקניות. נסו שוב.</Notice>}
        </>
      ) : null}
    </Dialog>
  );
}
