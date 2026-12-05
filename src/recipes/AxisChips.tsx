import { Flame, Leaf } from 'lucide-react';
import { Chip } from '../components/Chip';
import type { OptionItem } from '../model/options';
import { KASHRUT_LABELS, PASSOVER_LABELS, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';

interface ChipData {
  key: string;
  label: string;
  axis: string;
  icon?: 'leaf' | 'flame';
  tone?: 'olive' | 'neutral';
}

function labels(items: readonly OptionItem[], ids: readonly string[]): OptionItem[] {
  // Archived items still label the recipes that use them; unknown (deleted) IDs show nothing.
  return ids.map((id) => items.find((i) => i.id === id)).filter((i): i is OptionItem => i !== undefined);
}

function recipeChips(r: Recipe, o: OptionLists): ChipData[] {
  const out: ChipData[] = [];
  if (r.kashrut) out.push({ key: 'k', label: KASHRUT_LABELS[r.kashrut], axis: 'כשרות', tone: 'olive' });
  for (const d of labels(o.diet, r.dietIds)) {
    const plant = d.systemKey === 'vegan' || d.systemKey === 'vegetarian';
    out.push({ key: d.id, label: d.label, axis: 'תזונה', icon: plant ? 'leaf' : undefined, tone: plant ? 'olive' : 'neutral' });
  }
  for (const c of labels(o.course, r.courseIds)) out.push({ key: c.id, label: c.label, axis: 'סוג מנה' });
  for (const m of labels(o.mainIngredient, r.mainIngredientIds)) out.push({ key: m.id, label: m.label, axis: 'מרכיב עיקרי' });
  for (const c of labels(o.cuisine, r.cuisineIds)) out.push({ key: c.id, label: c.label, axis: 'מטבח' });
  for (const oc of labels(o.occasion, r.occasionIds)) {
    out.push({ key: oc.id, label: oc.label, axis: 'שבת וחג', icon: oc.systemKey?.startsWith('shabbat') ? 'flame' : undefined });
  }
  if (r.shabbatKeepWarm) out.push({ key: 'warm', label: 'מתאים לפלטה', axis: 'שבת וחג', icon: 'flame' });
  if (r.makeAhead) out.push({ key: 'ahead', label: 'מכינים מראש', axis: 'הגשה' });
  if (r.servedCold) out.push({ key: 'cold', label: 'מוגש קר', axis: 'הגשה' });
  if (r.passover && r.passover !== 'no') out.push({ key: 'pesach', label: PASSOVER_LABELS[r.passover], axis: 'פסח' });
  return out;
}

/** Chips for every axis. `max` trims the list on cards and says how many more there are. */
export function AxisChips({ recipe, options, max }: { recipe: Recipe; options: OptionLists; max?: number }) {
  const chips = recipeChips(recipe, options);
  if (!chips.length) return null;
  const shown = max !== undefined ? chips.slice(0, max) : chips;
  const more = chips.length - shown.length;
  return (
    <ul className="flex min-w-0 flex-wrap gap-2" aria-label="תגיות">
      {shown.map((c) => (
        <Chip key={c.key} tone={c.tone}>
          {c.icon === 'leaf' && <Leaf aria-hidden="true" className="size-4 shrink-0" />}
          {c.icon === 'flame' && <Flame aria-hidden="true" className="size-4 shrink-0" />}
          <span className="sr-only">{c.axis}: </span>
          <bdi className="min-w-0 break-words">{c.label}</bdi>
        </Chip>
      ))}
      {more > 0 && <Chip>ועוד {more}</Chip>}
    </ul>
  );
}
