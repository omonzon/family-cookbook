import type { User } from 'firebase/auth';
import { GitBranchPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { Button, Notice, SelectField, TextField } from '../components/ui';
import { LIMITS, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { createVersion, setVersionLabel } from '../recipes/api';
import { diffLines, ingredientLines, stepLines, versionGroup, versionName, type DiffRow } from './diff';

// "גרסאות" on a recipe page (Phase 7 item 1): the original and its versions, a label per version,
// a side-by-side diff of ingredients and steps, and "create a version" (a copy without photos).

const MARK: Record<DiffRow['kind'], string> = { same: '', changed: 'שונה', removed: 'רק כאן', added: 'רק שם' };

function Cell({ text, kind, side }: { text: string | null; kind: DiffRow['kind']; side: 'this' | 'other' }) {
  const differs = kind !== 'same';
  return (
    <td className={`border-t border-line p-2 align-top break-words [overflow-wrap:anywhere] ${differs && text ? 'bg-olive-soft font-semibold' : ''}`}>
      {text === null ? (
        <span className="text-ink-muted">
          <span aria-hidden="true">—</span>
          <span className="sr-only">{side === 'this' ? 'אין כאן' : 'אין שם'}</span>
        </span>
      ) : (
        <>
          {differs && <span className="sr-only">{MARK[kind]}: </span>}
          <bdi>{text}</bdi>
        </>
      )}
    </td>
  );
}

function DiffTable({ caption, rows, thisName, otherName }: { caption: string; rows: DiffRow[]; thisName: string; otherName: string }) {
  if (!rows.length) return null;
  return (
    <table className="w-full table-fixed border-collapse text-start" data-testid="version-diff">
      <caption className="pb-2 text-start text-xl font-bold">{caption}</caption>
      <thead>
        <tr>
          <th scope="col" className="p-2 text-start break-words">
            <bdi>{thisName}</bdi> <span className="font-normal text-ink-muted">(המתכון הזה)</span>
          </th>
          <th scope="col" className="p-2 text-start break-words">
            <bdi>{otherName}</bdi>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} data-diff={r.kind}>
            <Cell text={r.left} kind={r.kind} side="this" />
            <Cell text={r.right} kind={r.kind} side="other" />
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function VersionsPanel({
  user,
  familyId,
  recipe,
  related,
  options,
  canEdit,
}: {
  user: User;
  familyId: string;
  recipe: Recipe;
  /** Every recipe of the family, the trash included. */
  related: readonly Recipe[];
  options: OptionLists;
  canEdit: boolean;
}) {
  const group = versionGroup(recipe, related);
  const others = group.filter((r) => r.id !== recipe.id);
  const [compareId, setCompareId] = useState<string | null>(null);
  const other = others.find((r) => r.id === compareId) ?? others[0];
  const [label, setLabel] = useState(recipe.versionLabel);
  const [creating, setCreating] = useState(false);
  const [newLabel, setNewLabel] = useState('');
  const [newTitle, setNewTitle] = useState(recipe.title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const inTrash = recipe.deletedAt !== null;
  if (!group.length && !(canEdit && !inTrash)) return null;

  // The new version points at the group's original while it exists (in the trash counts too).
  const rootId = recipe.parentRecipeId ?? recipe.id;
  const parentId = related.some((r) => r.id === rootId) ? rootId : recipe.id;

  async function saveLabel(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      await setVersionLabel(user, familyId, recipe, label);
      setSaved(true);
    } catch (err) {
      setError(dataErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const id = await createVersion(user, familyId, recipe, parentId, newLabel, newTitle);
      window.location.hash = `#/recipe/${id}/edit`;
    } catch (err) {
      setError(dataErrorMessage(err));
      setBusy(false);
    }
  }

  const units = options.unit;
  return (
    <section aria-labelledby="versions-h" data-print-hide data-testid="versions-panel" className="flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-surface p-4 shadow-card">
      <h2 id="versions-h" className="text-2xl font-bold">
        גרסאות
      </h2>
      {group.length > 0 && (
        <ul className="flex min-w-0 flex-col gap-1" data-testid="versions">
          {group.map((v) => (
            <li key={v.id} className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              {v.id === recipe.id ? (
                <span aria-current="page" className="inline-flex min-h-11 items-center font-semibold break-words">
                  {v.title}
                </span>
              ) : (
                <a href={`#/recipe/${v.id}`} className="inline-flex min-h-11 items-center break-words text-accent-strong underline">
                  {v.title}
                </a>
              )}
              {v.versionLabel && (
                <span className="break-words text-ink-muted">
                  · <bdi>{v.versionLabel}</bdi>
                </span>
              )}
              {v.id === group[0]?.id && !v.parentRecipeId && <span className="text-sm text-ink-muted">(המקור)</span>}
              {v.id === recipe.id && <span className="text-sm text-ink-muted">(המתכון הזה)</span>}
            </li>
          ))}
        </ul>
      )}

      {canEdit && !inTrash && group.length > 0 && (
        <form onSubmit={(e) => void saveLabel(e)} className="flex min-w-0 flex-wrap items-end gap-3">
          <div className="min-w-0 flex-1 basis-60">
            <TextField label="שם הגרסה" hint="למשל: הגרסה של אמא" maxLength={LIMITS.versionLabel} value={label} onChange={(e) => setLabel(e.target.value)} />
          </div>
          <Button type="submit" disabled={busy || label.trim() === recipe.versionLabel}>
            שמירת השם
          </Button>
          {saved && <span role="status">השם נשמר</span>}
        </form>
      )}

      {other && (
        <div className="flex min-w-0 flex-col gap-4">
          {others.length > 1 && (
            <SelectField label="השוואה עם" value={other.id} onChange={(e) => setCompareId(e.target.value)}>
              {others.map((o) => (
                <option key={o.id} value={o.id}>
                  {versionName(o)}
                </option>
              ))}
            </SelectField>
          )}
          <DiffTable caption="מצרכים" rows={diffLines(ingredientLines(recipe, units), ingredientLines(other, units))} thisName={versionName(recipe)} otherName={versionName(other)} />
          <DiffTable caption="אופן ההכנה" rows={diffLines(stepLines(recipe), stepLines(other))} thisName={versionName(recipe)} otherName={versionName(other)} />
        </div>
      )}

      {canEdit && !inTrash && (
        <div className="flex min-w-0 flex-col gap-3">
          {creating ? (
            <form onSubmit={(e) => void create(e)} className="flex min-w-0 flex-col gap-3" aria-label="יצירת גרסה">
              <TextField label="שם המתכון בגרסה" maxLength={LIMITS.title} required value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
              <TextField label="שם הגרסה החדשה" hint="למשל: הגרסה של אמא" maxLength={LIMITS.versionLabel} value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
              <p className="text-sm text-ink-muted">הגרסה היא עותק של המתכון בלי התמונות. אחרי היצירה נפתח העורך.</p>
              <div className="flex flex-wrap gap-3">
                <Button type="submit" variant="primary" disabled={busy || !newTitle.trim()}>
                  יצירת הגרסה
                </Button>
                <Button onClick={() => setCreating(false)}>ביטול</Button>
              </div>
            </form>
          ) : (
            <Button className="self-start" onClick={() => setCreating(true)}>
              <GitBranchPlus aria-hidden="true" className="size-5 shrink-0" />
              יצירת גרסה
            </Button>
          )}
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </section>
  );
}
