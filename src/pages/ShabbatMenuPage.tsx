import { ArrowRight } from 'lucide-react';
import type { Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { RecipeTile } from '../recipes/RecipeTile';
import { shabbatMenu, type ShabbatSlot } from '../recipes/occasions';

const SLOT_TITLES: Record<ShabbatSlot, string> = {
  'shabbat-eve': 'ערב שבת',
  'shabbat-lunch': 'צהרי שבת וחמין',
  'shabbat-third-meal': 'סעודה שלישית',
  'keep-warm': 'מתאים לפלטה',
};
const SLOTS: ShabbatSlot[] = ['shabbat-eve', 'shabbat-lunch', 'shabbat-third-meal', 'keep-warm'];

export function ShabbatMenuPage({ recipes, options }: { recipes: Recipe[]; options: OptionLists }) {
  const menu = shabbatMenu(recipes, options.occasion);
  const empty = SLOTS.every((s) => menu[s].length === 0);
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <a href="#/" className="flex min-h-11 w-fit items-center gap-1 text-base font-semibold text-accent-strong">
        <ArrowRight aria-hidden="true" className="size-5 shrink-0" />
        חזרה לספר
      </a>
      <h1 className="font-display text-4xl font-black">תפריט לשבת</h1>
      {empty ? (
        <p className="text-lg">עדיין אין מתכונים מתויגים לשבת. בעריכת מתכון, בחלק "שבת וחג", אפשר לסמן ערב שבת, צהרי שבת או "מתאים לפלטה".</p>
      ) : (
        SLOTS.filter((s) => menu[s].length).map((s) => (
          <section key={s} aria-labelledby={`slot-${s}`} className="flex min-w-0 flex-col gap-4">
            <h2 id={`slot-${s}`} className="text-2xl font-bold">
              {SLOT_TITLES[s]}
            </h2>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-6">
              {menu[s].map((r) => (
                <li key={r.id} className="flex min-w-0">
                  <RecipeTile recipe={r} options={options} />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}
