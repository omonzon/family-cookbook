import type { User } from 'firebase/auth';
import { ArrowRight, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { Button, Notice } from '../components/ui';
import type { Role } from '../families/api';
import { LIMITS, trashDaysLeft, type Recipe } from '../model/recipe';
import { purgeRecipe, restoreRecipe } from '../recipes/api';

const dateFmt = new Intl.DateTimeFormat('he-IL', { day: 'numeric', month: 'long' });

function TrashRow({ user, familyId, recipe, role, now }: { user: User; familyId: string; recipe: Recipe; role: Role; now: Date }) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canEdit = role !== 'viewer';
  const deletedAt = recipe.deletedAt ?? now;
  const left = trashDaysLeft(deletedAt, now);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(dataErrorMessage(e));
      setBusy(false);
    }
  }

  return (
    <li className="flex min-w-0 flex-col gap-3 border-b border-line py-4 last:border-b-0" data-testid="trash-row">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <a href={`#/recipe/${recipe.id}`} className="min-w-0 text-lg font-bold break-words text-ink">
          <bdi>{recipe.title || 'ללא שם'}</bdi>
        </a>
        <span className="text-sm text-ink-muted">
          נמחק ב-{dateFmt.format(deletedAt)} · {left > 0 ? `יימחק לגמרי בעוד ${left} ימים` : 'יימחק לגמרי בקרוב'}
        </span>
      </div>
      {canEdit && (
        <div className="flex min-w-0 flex-wrap gap-2">
          <Button disabled={busy} onClick={() => void run(() => restoreRecipe(user, familyId, recipe))} aria-label={`שחזור: ${recipe.title}`}>
            <RotateCcw aria-hidden="true" className="size-5" />
            שחזור
          </Button>
          {role === 'owner' &&
            (confirm ? (
              <div role="group" aria-label="אישור מחיקה לצמיתות" className="flex min-w-0 flex-wrap items-center gap-2">
                <span>למחוק לצמיתות? אי אפשר לבטל.</span>
                <Button variant="danger" disabled={busy} onClick={() => void run(() => purgeRecipe(familyId, recipe))}>
                  כן, למחוק
                </Button>
                <Button onClick={() => setConfirm(false)}>ביטול</Button>
              </div>
            ) : (
              <Button variant="danger" onClick={() => setConfirm(true)} aria-label={`מחיקה לצמיתות: ${recipe.title}`}>
                <Trash2 aria-hidden="true" className="size-5" />
                מחיקה לצמיתות
              </Button>
            ))}
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </li>
  );
}

export function TrashPage({ user, familyId, role, recipes }: { user: User; familyId: string; role: Role; recipes: Recipe[] }) {
  const [now] = useState(() => new Date());
  const trashed = recipes.filter((r) => r.deletedAt).sort((a, b) => (b.deletedAt?.getTime() ?? 0) - (a.deletedAt?.getTime() ?? 0));
  const expiredKey = role === 'viewer' ? '' : trashed.filter((r) => r.deletedAt && trashDaysLeft(r.deletedAt, now) === 0).map((r) => r.id).join(',');

  // There is no server job on Spark: an editor's visit purges what has been in the trash 30 days.
  const purging = useRef(new Set<string>());
  useEffect(() => {
    if (!expiredKey) return;
    for (const id of expiredKey.split(',')) {
      const r = recipes.find((x) => x.id === id);
      if (!r || purging.current.has(id)) continue;
      purging.current.add(id);
      purgeRecipe(familyId, r).catch(() => purging.current.delete(id));
    }
  }, [familyId, expiredKey, recipes]);

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <a href="#/" className="flex min-h-11 w-fit items-center gap-1 text-base font-semibold text-accent-strong">
        <ArrowRight aria-hidden="true" className="size-5 shrink-0" />
        חזרה לספר
      </a>
      <h1 className="font-display text-4xl font-black">סל המחזור</h1>
      <p className="max-w-[65ch] text-lg text-ink-muted">
        מתכונים שנמחקו נשמרים כאן {LIMITS.trashDays} יום ואז נמחקים לגמרי. {role === 'viewer' ? 'רק עורכים יכולים לשחזר.' : 'אפשר לשחזר אותם בלחיצה.'}
      </p>
      {trashed.length === 0 ? (
        <p className="text-lg">סל המחזור ריק.</p>
      ) : (
        <ul className="flex min-w-0 flex-col rounded-2xl border border-line bg-surface px-5 shadow-card" aria-label="מתכונים בסל המחזור">
          {trashed.map((r) => (
            <TrashRow key={r.id} user={user} familyId={familyId} recipe={r} role={role} now={now} />
          ))}
        </ul>
      )}
    </div>
  );
}
