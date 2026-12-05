import { ArrowRight, Printer } from 'lucide-react';
import { useState } from 'react';
import { bookCoverCandidates, selectBookRecipes, type BookSelection } from '../book/select';
import '../book/book.css';
import { Button, Notice, SelectField, TextField, ToggleChip } from '../components/ui';
import { CloudImage } from '../images/CloudImage';
import { RecipeLayoutView } from '../layout/RecipeLayoutView';
import { defaultLayout } from '../model/layout';
import { sortItems } from '../model/options';
import type { Recipe } from '../model/recipe';
import { labelOf, type OptionLists } from '../options/hooks';

// "ספר להדפסה" (Phase 7 item 4): choose recipes by course, occasion or favourites, then print or
// save as PDF from the browser. A cover (family name, optional cover photo), a table of contents
// and one recipe per page, each in its own page template (the Phase 4b A4 renderer). No PDF
// library: the browser shapes Hebrew correctly, JS PDF libraries often don't.

export function BookPage({
  familyName,
  recipes,
  options,
  favorites,
}: {
  familyName: string;
  recipes: readonly Recipe[];
  options: OptionLists;
  favorites: readonly string[];
}) {
  const [sel, setSel] = useState<BookSelection>({ courseIds: [], occasionIds: [], favoritesOnly: false });
  const [title, setTitle] = useState(familyName);
  const [coverId, setCoverId] = useState('');
  const chosen = selectBookRecipes(recipes, options.course, sel, favorites);
  const covers = bookCoverCandidates(chosen);
  const cover = covers.find((r) => r.id === coverId);
  const toggle = (key: 'courseIds' | 'occasionIds', id: string) =>
    setSel((s) => ({ ...s, [key]: s[key].includes(id) ? s[key].filter((x) => x !== id) : [...s[key], id] }));
  const courses = sortItems(options.course.filter((o) => !o.archived));
  const occasions = sortItems(options.occasion.filter((o) => !o.archived));
  const today = new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric' }).format(new Date());

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <div data-print-hide className="flex min-w-0 flex-col gap-6">
        <a href="#/" className="flex min-h-11 w-fit items-center gap-1 text-base font-semibold text-accent-strong">
          <ArrowRight aria-hidden="true" className="size-5 shrink-0" />
          חזרה לספר
        </a>
        <h1 className="font-display text-3xl font-bold sm:text-4xl">ספר להדפסה</h1>
        <p className="max-w-prose">בוחרים מתכונים, ואז מדפיסים או שומרים כ-PDF מחלון ההדפסה של הדפדפן (״שמירה כ-PDF״ ביעד ההדפסה). כל מתכון מודפס בעמוד משלו, בתבנית העמוד שלו.</p>

        <section aria-labelledby="book-pick-h" className="flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-surface p-4 shadow-card">
          <h2 id="book-pick-h" className="text-xl font-bold">
            אילו מתכונים
          </h2>
          {courses.length > 0 && (
            <fieldset className="flex min-w-0 flex-col gap-2">
              <legend className="mb-2 font-semibold">לפי קטגוריה</legend>
              <div className="flex min-w-0 flex-wrap gap-2">
                {courses.map((o) => (
                  <ToggleChip key={o.id} pressed={sel.courseIds.includes(o.id)} onClick={() => toggle('courseIds', o.id)}>
                    {o.label}
                  </ToggleChip>
                ))}
              </div>
            </fieldset>
          )}
          {occasions.length > 0 && (
            <fieldset className="flex min-w-0 flex-col gap-2">
              <legend className="mb-2 font-semibold">לפי מועד</legend>
              <div className="flex min-w-0 flex-wrap gap-2">
                {occasions.map((o) => (
                  <ToggleChip key={o.id} pressed={sel.occasionIds.includes(o.id)} onClick={() => toggle('occasionIds', o.id)}>
                    {o.label}
                  </ToggleChip>
                ))}
              </div>
            </fieldset>
          )}
          <div className="flex min-w-0 flex-wrap gap-2">
            <ToggleChip pressed={sel.favoritesOnly} onClick={() => setSel((s) => ({ ...s, favoritesOnly: !s.favoritesOnly }))}>
              רק המועדפים שלי
            </ToggleChip>
          </div>
          <div className="grid min-w-0 gap-4 sm:grid-cols-2">
            <TextField label="שם על השער" maxLength={60} value={title} onChange={(e) => setTitle(e.target.value)} />
            <SelectField label="תמונת שער" value={cover ? cover.id : ''} onChange={(e) => setCoverId(e.target.value)}>
              <option value="">בלי תמונה</option>
              {covers.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title}
                </option>
              ))}
            </SelectField>
          </div>
          <p role="status" data-testid="book-count">
            {chosen.length === 1 ? 'מתכון אחד בספר' : `${chosen.length} מתכונים בספר`}
          </p>
          <Button variant="primary" className="self-start" disabled={!chosen.length} onClick={() => window.print()}>
            <Printer aria-hidden="true" className="size-5" />
            הדפסה או שמירה כ-PDF
          </Button>
        </section>
        {!chosen.length && <Notice>אין מתכונים שמתאימים לבחירה. אפשר לבטל חלק מהסינונים.</Notice>}
        <h2 className="text-xl font-bold">תצוגה מקדימה</h2>
      </div>

      {chosen.length > 0 && (
        <div data-book data-book-preview className="flex min-w-0 flex-col gap-10 rounded-2xl border border-line bg-paper p-4">
          <section data-book-cover aria-label="שער הספר" className="flex min-w-0 flex-col items-center justify-center gap-6 text-center">
            <p className="text-lg text-ink-muted">ספר המתכונים של</p>
            <h2 className="font-display text-5xl font-black break-words">{title.trim() || familyName}</h2>
            {cover && (
              <div className="w-full max-w-md">
                <CloudImage publicId={cover.coverImageId} alt={`תמונת השער: ${cover.title}`} aspect={[4, 3]} sizes="28rem" className="rounded-2xl" priority />
              </div>
            )}
            <p className="text-ink-muted">{today}</p>
          </section>

          <section data-book-toc aria-labelledby="toc-h" className="flex min-w-0 flex-col gap-4">
            <h2 id="toc-h" className="font-display text-3xl font-bold">
              תוכן העניינים
            </h2>
            <ol className="flex min-w-0 flex-col gap-1" data-testid="book-toc">
              {chosen.map((r, i) => (
                <li key={r.id} className="flex min-w-0 items-baseline gap-3 border-b border-dotted border-line py-1">
                  <span className="w-8 shrink-0 text-ink-muted tabular-nums">{i + 1}</span>
                  <span className="min-w-0 flex-1 break-words font-semibold">{r.title}</span>
                  <span className="shrink-0 text-sm text-ink-muted">{labelOf(options.course, r.courseIds[0]) ?? ''}</span>
                </li>
              ))}
            </ol>
          </section>

          {chosen.map((r, i) => (
            <article key={r.id} data-book-recipe aria-label={`מתכון ${i + 1}: ${r.title}`} className="flex min-w-0 flex-col gap-2">
              <p className="text-sm text-ink-muted" aria-hidden="true">
                מתכון {i + 1}
              </p>
              <RecipeLayoutView recipe={r} options={options} layout={r.layout ?? defaultLayout()} />
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
