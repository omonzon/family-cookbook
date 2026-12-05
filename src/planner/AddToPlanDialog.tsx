import type { User } from 'firebase/auth';
import { useMemo, useState } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { Dialog } from '../components/Dialog';
import { Button, Notice, SelectField } from '../components/ui';
import type { OptionItem } from '../model/options';
import { addRecipeToWeek } from './api';
import { announceAdded } from './announceAdded';
import { DAYS, DAY_NAMES, PLAN_LIMITS, cellKey, dayLabel, defaultMealId, mealRefsOf, mealsForDay, weekDays, weekIdOf, type Day, type SlotAvailability } from './week';

// UX C4: "הוספה לתכנון השבועי" on the recipe page: this week's day (default: today) and meal
// (default: the next one by the time of day), then "הוספה". Writes through the planner's own API.

const WHY: Record<Exclude<SlotAvailability, 'ok'>, string> = {
  duplicate: 'המתכון כבר בארוחה הזאת.',
  full: `בארוחה הזאת כבר ${PLAN_LIMITS.perSlot} מתכונים.`,
  'week-full': `אין מקום ליותר ארוחות בשבוע (עד ${PLAN_LIMITS.cells}).`,
};

export function AddToPlanDialog({ user, familyId, recipeId, meals, onClose }: { user: User; familyId: string; recipeId: string; meals: readonly OptionItem[]; onClose: () => void }) {
  const [now] = useState(() => new Date());
  const week = weekIdOf(now);
  const dates = useMemo(() => weekDays(week), [week]);
  const [day, setDay] = useState<Day>(DAYS[now.getDay()] ?? 'sun');
  const [mealId, setMealId] = useState<string>(() => defaultMealId(meals, now) ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // The meals of the chosen day, under that day's names (Friday night's dinner is the Shabbat dinner).
  const rows = mealsForDay(day, meals, {}).filter((r) => !r.hidden);
  const chosen = rows.some((r) => r.mealId === mealId) ? mealId : (rows[0]?.mealId ?? '');

  async function add() {
    if (!chosen) return;
    setBusy(true);
    setProblem(null);
    try {
      const { verdict, written } = await addRecipeToWeek(user, familyId, week, cellKey(day, chosen), recipeId, mealRefsOf(meals));
      if (verdict !== 'ok' || !written) {
        setProblem(WHY[verdict === 'ok' ? 'duplicate' : verdict]);
        setBusy(false);
        return;
      }
      announceAdded(written);
      onClose();
    } catch (e) {
      setProblem(dataErrorMessage(e));
      setBusy(false);
    }
  }

  return (
    <Dialog title="הוספה לתכנון השבועי" onClose={onClose}>
      {rows.length === 0 ? (
        <Notice>רשימת הארוחות עוד לא נוצרה בספר הזה. היא תיווצר בפעם הבאה שעורך/ת יפתח/תפתח את הספר.</Notice>
      ) : (
        <>
          <SelectField label="יום" value={day} onChange={(e) => setDay(e.target.value as Day)}>
            {DAYS.map((d, i) => (
              <option key={d} value={d}>
                {DAY_NAMES[d]} {dayLabel(dates[i] ?? now)}
              </option>
            ))}
          </SelectField>
          <SelectField label="ארוחה" value={chosen} onChange={(e) => setMealId(e.target.value)}>
            {rows.map((r) => (
              <option key={r.mealId} value={r.mealId}>
                {r.label}
              </option>
            ))}
          </SelectField>
        </>
      )}
      {problem && <Notice tone="error">{problem}</Notice>}
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button variant="primary" disabled={busy || !chosen} onClick={() => void add()}>
          הוספה
        </Button>
        <Button onClick={onClose}>ביטול</Button>
      </div>
    </Dialog>
  );
}
