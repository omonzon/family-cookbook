import { ChefHat } from 'lucide-react';
import { Button } from '../components/ui';
import type { BulkField } from '../model/bulkSchema';
import type { OptionItem } from '../model/options';
import { BULK_FIELD_LABELS, formatBulkValue } from './bulkLabels';
import type { BulkProposalItem } from './bulkRunner';
import { allSelected, fieldsOf, noneSelected, type BulkSelection } from './bulkSelection';

// The review of "עדכון כל המתכונים": every proposed change, per recipe, as "ישן ← חדש" in Hebrew, with the AI's
// reason (text only, never HTML). A box per recipe and per field decides what is applied; nothing is written
// here. Selection is held by the parent: recipe id → the ticked fields (./bulkSelection.ts).

type Lists = Partial<Record<'course' | 'mainIngredient' | 'cuisine' | 'diet' | 'occasion', readonly OptionItem[]>>;

export function BulkReviewList({
  proposals,
  selected,
  onChange,
  lists,
}: {
  proposals: readonly BulkProposalItem[];
  selected: BulkSelection;
  onChange: (next: BulkSelection) => void;
  lists: Lists;
}) {
  const setFor = (id: string, fields: BulkField[]) => onChange({ ...selected, [id]: fields });
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button onClick={() => onChange(allSelected(proposals))}>בחירת הכל</Button>
        <Button onClick={() => onChange(noneSelected(proposals))}>ניקוי</Button>
      </div>
      <ul className="flex min-w-0 flex-col gap-3" aria-label="השינויים המוצעים" data-testid="bulk-review">
        {proposals.map((p) => {
          const all = fieldsOf(p);
          const on = selected[p.recipeId] ?? [];
          return (
            <li key={p.recipeId} className="flex min-w-0 flex-col gap-2 rounded-2xl border border-line bg-surface p-3.5 shadow-card" data-testid="bulk-proposal" data-recipe-id={p.recipeId}>
              <div className="flex min-w-0 items-center gap-3">
                <input
                  type="checkbox"
                  checked={on.length > 0}
                  onChange={(e) => setFor(p.recipeId, e.target.checked ? all : [])}
                  aria-label={`החלה על ${p.title}`}
                  className="size-5 shrink-0 accent-accent"
                />
                <a href={`#/recipe/${p.recipeId}`} className="inline-flex min-h-11 min-w-0 items-center gap-2 font-semibold break-words text-accent-strong underline">
                  <ChefHat aria-hidden="true" className="size-5 shrink-0" />
                  {p.title}
                </a>
              </div>
              {p.reason && <p className="min-w-0 break-words text-ink-muted">{p.reason}</p>}
              <ul className="flex min-w-0 flex-col gap-1 ps-8">
                {all.map((f) => (
                  <li key={f} className="min-w-0">
                    <label className="flex min-h-11 min-w-0 cursor-pointer items-center gap-3">
                      <input
                        type="checkbox"
                        checked={on.includes(f)}
                        onChange={(e) => setFor(p.recipeId, e.target.checked ? all.filter((x) => x === f || on.includes(x)) : on.filter((x) => x !== f))}
                        className="size-5 shrink-0 accent-accent"
                      />
                      <span className="min-w-0 break-words">
                        <span className="font-semibold">{BULK_FIELD_LABELS[f]}: </span>
                        <s className="text-ink-muted">
                          <bdi>{formatBulkValue(f, p.before[f], lists)}</bdi>
                        </s>
                        {' ← '}
                        <strong>
                          <bdi>{formatBulkValue(f, p.changes[f], lists)}</bdi>
                        </strong>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
