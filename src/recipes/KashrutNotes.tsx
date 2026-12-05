import { Notice } from '../components/ui';
import { kashrutAutoNote, kashrutMeatWarning } from '../model/kashrutDetect';
import type { Kashrut } from '../model/recipe';

/**
 * Under the kashrut choice of the recipe editor.
 * - `autoNames`: the ingredients that switched the field to "בשרי" for the person (the note is a status line, shown
 *   only while the field is still 'meat').
 * - `meatNames`: every meat ingredient found; with parve, dairy or no kashrut chosen this is a warning. Text only,
 *   it never blocks saving.
 */
export function KashrutNotes({ kashrut, meatNames, autoNames }: { kashrut: Kashrut | null; meatNames: readonly string[]; autoNames: readonly string[] }) {
  const note = kashrut === 'meat' && autoNames.length > 0 ? kashrutAutoNote(autoNames) : null;
  const warning = kashrutMeatWarning(kashrut, meatNames);
  if (!note && !warning) return null;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {note && (
        <div data-testid="kashrut-auto-note">
          <Notice>{note}</Notice>
        </div>
      )}
      {warning && (
        <div data-testid="kashrut-meat-warning">
          <Notice tone="error">{warning}</Notice>
        </div>
      )}
    </div>
  );
}
