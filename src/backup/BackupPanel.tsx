import type { User } from 'firebase/auth';
import { Download, Upload } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { Button, Notice, Panel, TextField } from '../components/ui';
import { cloudinaryIdsOf, planImport, validateBackup, type FamilyBackup, type ImportSummary } from './format';
import { downloadJson, exportFamily, importFamily, type ImportStep } from './firestore';

// "ייצוא גיבוי" (owner) and "ייבוא מגיבוי" (people allowed to open a family), Phase 7 item 5.
// A lazy chunk: the validation schema (Zod) loads only when this panel is shown.

const STEP_TEXT: Record<ImportStep, string> = {
  family: 'פותחים ספר חדש…',
  options: 'מעתיקים קטגוריות…',
  recipes: 'מעתיקים מתכונים…',
  versions: 'מעתיקים גרסאות…',
  plans: 'מעתיקים תכנון שבועי…',
  lists: 'מעתיקים רשימות קניות…',
  done: 'הספר שוחזר.',
};
const MAX_FILE = 30 * 1024 * 1024;

function SummaryList({ s }: { s: ImportSummary }) {
  const rows: [string, string][] = [
    ['ספר', s.familyName],
    ['מתכונים שישוחזרו', `${s.recipes}${s.versions ? ` (מהם ${s.versions} גרסאות)` : ''}`],
    ['ערכים בקטגוריות', String(s.optionItems)],
    ['שבועות בתכנון', String(s.plans)],
    ['רשימות קניות', `${s.shoppingLists} (${s.shoppingItems} פריטים)`],
  ];
  const skipped: string[] = [];
  if (s.trashSkipped) skipped.push(`${s.trashSkipped} מתכונים מסל המחזור`);
  if (s.madeItSkipped) skipped.push(`${s.madeItSkipped} רישומי "הכנתי את זה"`);
  if (s.commentsSkipped) skipped.push(`${s.commentsSkipped} תגובות`);
  if (s.ratingsSkipped) skipped.push(`${s.ratingsSkipped} דירוגים בכוכבים`);
  if (s.photosNotCopied) skipped.push(`${s.photosNotCopied} תמונות (המזהים שלהן נשמרים בקובץ)`);
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="import-summary">
      <dl className="grid min-w-0 grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="font-semibold">{k}</dt>
            <dd className="min-w-0 break-words">
              <bdi>{v}</bdi>
            </dd>
          </div>
        ))}
      </dl>
      {skipped.length > 0 && (
        <p className="text-sm text-ink-muted">
          לא יועתקו: {skipped.join(', ')}. מי שמשחזר/ת הופך/ת לבעלים ולכותב/ת של כל המתכונים, וצריך להזמין מחדש את בני המשפחה.
        </p>
      )}
      {s.invalidRecipes.length > 0 && (
        <Notice tone="error">
          {s.invalidRecipes.length} מתכונים לא עברו בדיקה ולא יועתקו: <bdi>{s.invalidRecipes.slice(0, 10).join(', ')}</bdi>
        </Notice>
      )}
    </div>
  );
}

export default function BackupPanel({ user, familyId, isOwner, canImport }: { user: User; familyId: string | null; isOwner: boolean; canImport: boolean }) {
  const [exporting, setExporting] = useState<string | null>(null);
  const [exported, setExported] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState<{ backup: FamilyBackup; summary: ImportSummary } | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [name, setName] = useState('');
  const [step, setStep] = useState<ImportStep | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  async function doExport() {
    if (!familyId) return;
    setError(null);
    setExported(null);
    setExporting('קוראים את הספר…');
    try {
      const backup = await exportFamily(familyId, user.uid, (done, total) => setExporting(`קוראים מתכונים… ${done}/${total}`));
      const date = new Date().toISOString().slice(0, 10);
      downloadJson(`family-cookbook-${date}.json`, { ...backup, cloudinaryPublicIds: cloudinaryIdsOf(backup) });
      setExported(`הגיבוי ירד: ${backup.recipes.length} מתכונים. שמרו אותו במקום בטוח (הוא כולל כתובות מייל של בני המשפחה).`);
    } catch (e) {
      setError(dataErrorMessage(e));
    } finally {
      setExporting(null);
    }
  }

  async function picked(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    setChecked(null);
    setProblems([]);
    setStep(null);
    setError(null);
    if (!file) return;
    if (file.size > MAX_FILE) return setProblems(['הקובץ גדול מדי (עד 30MB).']);
    let raw: unknown;
    try {
      raw = JSON.parse(await file.text());
    } catch {
      return setProblems(['הקובץ אינו קובץ JSON תקין.']);
    }
    const v = validateBackup(raw);
    if (!v.ok) return setProblems(v.errors);
    setChecked({ backup: v.backup, summary: v.summary });
    setName(`${v.summary.familyName || 'הספר'} (משוחזר)`.slice(0, 60));
  }

  async function doImport() {
    if (!checked) return;
    setError(null);
    try {
      await importFamily(user, planImport(checked.backup), name, setStep);
      setChecked(null);
    } catch (e) {
      setError(`${dataErrorMessage(e)} ייתכן שנוצר ספר חלקי; אפשר לנסות שוב, והוא יישאר ספר נפרד.`);
      setStep(null);
    }
  }

  return (
    <Panel title="גיבוי">
      {isOwner && familyId && (
        <div className="flex min-w-0 flex-col gap-2">
          <p>קובץ JSON עם כל הספר: מתכונים, קטגוריות, תכנון שבועי, רשימות קניות, "הכנתי את זה", תגובות ודירוגים בכוכבים, ומזהי התמונות ב-Cloudinary.</p>
          <Button className="self-start" disabled={!!exporting} onClick={() => void doExport()}>
            <Download aria-hidden="true" className="size-5" />
            ייצוא גיבוי
          </Button>
          {exporting && <p role="status">{exporting}</p>}
          {exported && <Notice tone="success">{exported}</Notice>}
        </div>
      )}
      {canImport && (
        <div className="flex min-w-0 flex-col gap-3">
          <p>שחזור מקובץ גיבוי נפתח תמיד כספר חדש, והספר הנוכחי לא משתנה. קודם בודקים את הקובץ, ורק אחר כך מעתיקים.</p>
          <input ref={fileInput} type="file" accept="application/json,.json" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void picked(e)} data-testid="backup-file" />
          <Button className="self-start" onClick={() => fileInput.current?.click()}>
            <Upload aria-hidden="true" className="size-5" />
            ייבוא מגיבוי
          </Button>
          {problems.length > 0 && (
            <Notice tone="error">
              <ul className="flex flex-col gap-1">
                {problems.map((p) => (
                  <li key={p} className="break-words">
                    {p}
                  </li>
                ))}
              </ul>
            </Notice>
          )}
          {checked && (
            <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-line bg-sunken p-3">
              <h3 className="text-lg font-bold">בדיקת הקובץ עברה</h3>
              <SummaryList s={checked.summary} />
              <TextField label="שם הספר החדש" maxLength={60} required value={name} onChange={(e) => setName(e.target.value)} />
              <Button variant="primary" className="self-start" disabled={!name.trim() || (step !== null && step !== 'done')} onClick={() => void doImport()}>
                ייבוא לספר חדש
              </Button>
            </div>
          )}
          {step && (
            <p role="status" data-testid="import-step">
              {STEP_TEXT[step]}
            </p>
          )}
        </div>
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </Panel>
  );
}
