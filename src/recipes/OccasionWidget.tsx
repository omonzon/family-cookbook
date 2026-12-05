import { CalendarHeart, Flame } from 'lucide-react';
import { useState } from 'react';
import { upcomingOccasion } from '../model/hebrewCalendar';
import type { Recipe } from '../model/recipe';
import { fridayGreeting, greetingText } from '../occasions/shabbat';
import type { OptionLists } from '../options/hooks';
import { occasionHeadline, recipesForHoliday, shabbatMenu } from './occasions';

/**
 * "חנוכה בעוד 5 ימים" with the family's recipes for it (PLAN.md §13א), and on Fridays only,
 * "שבת שלום, פרשת …" with the Shabbat menus (ui-1113). On a Friday that is a festival or its
 * eve the holiday has the day. Nothing at all on an ordinary weekday with no holiday near.
 */
export function OccasionWidget({ recipes, options, kitniyotOk, canEdit }: { recipes: readonly Recipe[]; options: OptionLists; kitniyotOk: boolean; canEdit: boolean }) {
  const [today] = useState(() => new Date());
  const next = upcomingOccasion(today);
  const greeting = fridayGreeting(today);

  return (
    <>
      {greeting && <ShabbatGreeting text={greetingText(greeting)} recipes={recipes} options={options} />}
      {next && <HolidayCard next={next} recipes={recipes} options={options} kitniyotOk={kitniyotOk} canEdit={canEdit} />}
    </>
  );
}

function ShabbatGreeting({ text, recipes, options }: { text: string; recipes: readonly Recipe[]; options: OptionLists }) {
  const count = new Set(Object.values(shabbatMenu(recipes, options.occasion)).flat().map((r) => r.id)).size;
  return (
    <aside aria-labelledby="shabbat-greeting-h" className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-2xl border border-line bg-surface px-5 py-3 shadow-card" data-testid="shabbat-greeting">
      <h2 id="shabbat-greeting-h" className="flex min-w-0 items-center gap-2 text-xl font-bold">
        <Flame aria-hidden="true" className="size-5 shrink-0 text-accent" />
        <span className="min-w-0">{text}</span>
      </h2>
      <a href="#/shabbat" className="inline-flex min-h-11 w-fit items-center gap-2 font-semibold text-accent-strong">
        תפריטים לשבת{count ? ` (${count})` : ''}
      </a>
    </aside>
  );
}

function HolidayCard({ next, recipes, options, kitniyotOk, canEdit }: { next: NonNullable<ReturnType<typeof upcomingOccasion>>; recipes: readonly Recipe[]; options: OptionLists; kitniyotOk: boolean; canEdit: boolean }) {
  const list = recipesForHoliday(recipes, next.key, options.occasion, kitniyotOk);
  const headline = occasionHeadline(next);
  return (
    <aside aria-labelledby="occasion-h" className="flex min-w-0 flex-col gap-3 rounded-2xl border border-olive bg-olive-soft p-5" data-testid="occasion-widget">
      <h2 id="occasion-h" className="flex min-w-0 items-center gap-2 text-2xl font-bold">
        <CalendarHeart aria-hidden="true" className="size-6 shrink-0 text-olive" />
        <span className="min-w-0">{headline}</span>
      </h2>
      {list.length ? (
        <ul className="flex min-w-0 flex-wrap gap-x-4 gap-y-1" aria-label={`מתכונים ל${headline.split(' ')[0] ?? ''}`}>
          {list.slice(0, 6).map((r) => (
            <li key={r.id} className="min-w-0">
              <a href={`#/recipe/${r.id}`} className="font-semibold break-words text-ink underline">
                <bdi>{r.title || 'ללא שם'}</bdi>
              </a>
            </li>
          ))}
          {list.length > 6 && <li>ועוד {list.length - 6}</li>}
        </ul>
      ) : (
        <p className="text-base">
          עדיין אין בספר מתכונים לחג הזה.{canEdit ? ' אפשר לתייג מתכון בעריכה, בחלק "שבת וחג".' : ''}
        </p>
      )}
    </aside>
  );
}
