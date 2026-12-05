import { ListChecks, RotateCcw, Square, Wand2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ImportError } from '../ai/aiError';
import { Button, Notice, TextArea } from '../components/ui';
import { AI_NOTICE } from '../legal/content';
import { BULK_LIMITS, type BulkRecipe, type BulkResponse } from '../model/bulkSchema';
import type { RecipeProfile } from '../model/profile';
import type { Recipe, RecipeContent } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { sleepUnlessAborted } from '../recipes/useBackfill';
import { adviseErrorMessage } from './api';
import { BulkReviewList } from './BulkReviewList';
import { allSelected, selectedCount, type BulkSelection } from './bulkSelection';
import { toBulkRecipe } from './bulkRequest';
import { applyJobs, runBulkAnalysis, runWrites, undoJobs, type AnalysisProgress, type AnalysisResult, type UndoEntry, type WriteProgress, type WriteResult } from './bulkRunner';
import { clearUndo, loadUndo, saveUndo } from './bulkUndo';

// "עדכון כל המתכונים" (the advisor's mode for the family's owner; lazy chunk). The owner writes one instruction,
// the AI looks at every live recipe in batches and proposes changes to tags and details only (src/model/
// bulkSchema.ts), the owner reviews and ticks, and only then are the ticked changes saved, one recipe at a time
// through the normal save paths (./bulkRunner.ts). The last run can be undone ("ביטול השינויים האחרונים").

export interface BulkPanelDeps {
  call: (batch: BulkRecipe[], instruction: string, signal: AbortSignal) => Promise<BulkResponse>;
  writeContent: (r: Recipe, content: RecipeContent) => Promise<void>;
  writeProfile: (r: Recipe, profile: RecipeProfile | null, baseVersion: number) => Promise<void>;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

type Phase =
  | { s: 'input' }
  | { s: 'analyzing'; progress: AnalysisProgress; stopping: boolean }
  | { s: 'review'; result: AnalysisResult; selected: BulkSelection }
  | { s: 'writing'; kind: 'apply' | 'undo'; progress: WriteProgress; stopping: boolean }
  | { s: 'done'; kind: 'apply' | 'undo'; result: WriteResult };

const plural = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

function errorText(e: unknown): string {
  if (e instanceof ImportError && e.code === 'forbidden') return 'רק מנהלי הספר יכולים לעדכן את כל המתכונים.';
  return adviseErrorMessage(e);
}

function analysisNotes(r: AnalysisResult): string[] {
  const lines: string[] = [];
  if (r.outcome === 'stopped') lines.push('עצרתם את הבדיקה. מוצגים השינויים שנמצאו עד עכשיו.');
  if (r.failed > 0) lines.push(`${plural(r.failed, 'מתכון אחד לא נבדק', 'מתכונים לא נבדקו')} בגלל תקלה. אפשר להריץ שוב.`);
  if ((r.outcome === 'limit' || r.outcome === 'error') && r.error !== undefined) lines.push(errorText(r.error));
  if (r.checked < r.total && r.outcome !== 'complete') lines.push(`נבדקו ${r.checked} מתוך ${r.total} מתכונים.`);
  return lines;
}

function writeNotes(r: WriteResult, kind: 'apply' | 'undo'): string[] {
  const lines = [kind === 'apply' ? `עודכנו ${r.updated}, דולגו ${r.skipped.length}.` : `שוחזרו ${r.updated}, דולגו ${r.skipped.length}.`];
  for (const s of r.skipped) {
    if (s.why === 'conflict') lines.push(`„${s.title}” השתנה בינתיים, ולכן לא ${kind === 'apply' ? 'עודכן' : 'שוחזר'}.`);
    else if (s.why === 'gone') lines.push(`„${s.title}” כבר לא בספר.`);
    else lines.push(`„${s.title}” לא נשמר. אפשר לנסות שוב.`);
  }
  if (r.outcome === 'stopped' && r.notDone > 0) lines.push(`עצרתם: ${plural(r.notDone, 'מתכון אחד לא טופל', 'מתכונים לא טופלו')}.`);
  if (r.outcome === 'offline' && r.notDone > 0) lines.push(`אין חיבור לרשת: ${plural(r.notDone, 'מתכון אחד לא טופל', 'מתכונים לא טופלו')}.`);
  return lines;
}

export function BulkUpdatePanel({
  familyId,
  recipes,
  options,
  online,
  deps,
}: {
  familyId: string;
  recipes: readonly Recipe[];
  options: OptionLists;
  online: boolean;
  deps: BulkPanelDeps;
}) {
  const live = recipes.filter((r) => !r.deletedAt);
  const [instruction, setInstruction] = useState('');
  const [phase, setPhase] = useState<Phase>({ s: 'input' });
  const [undo, setUndo] = useState<UndoEntry[]>(() => loadUndo(familyId));
  const [formError, setFormError] = useState<string | null>(null);
  const control = useRef<AbortController | null>(null);
  const book = useRef(recipes);
  const isOnline = useRef(online);
  useEffect(() => {
    book.current = recipes;
    isOnline.current = online;
  });
  // Leaving the screen stops a run (nobody is watching it); a save that has started still finishes.
  useEffect(() => () => control.current?.abort(), []);

  const begin = () => {
    control.current?.abort();
    const ctl = new AbortController();
    control.current = ctl;
    return ctl;
  };
  const stop = () => {
    control.current?.abort();
    setPhase((p) => (p.s === 'analyzing' || p.s === 'writing' ? { ...p, stopping: true } : p));
  };

  async function analyse() {
    setFormError(null);
    const text = instruction.trim();
    if (!text) {
      setFormError('כתבו מה לעדכן.');
      return;
    }
    const ctl = begin();
    setPhase({ s: 'analyzing', progress: { checked: 0, total: live.length, waiting: null }, stopping: false });
    const result = await runBulkAnalysis({
      recipes: book.current,
      toRequest: (r) => toBulkRecipe(r, options.unit),
      call: (batch) => deps.call(batch, text, ctl.signal),
      sleep: deps.sleep ?? sleepUnlessAborted,
      signal: ctl.signal,
      onProgress: (progress) => setPhase((p) => (p.s === 'analyzing' ? { ...p, progress } : p)),
    }).catch((error: unknown): AnalysisResult => ({ proposals: [], checked: 0, total: live.length, failed: 0, outcome: 'error', error }));
    if (control.current === ctl) control.current = null;
    setPhase({ s: 'review', result, selected: allSelected(result.proposals) });
  }

  async function write(kind: 'apply' | 'undo', jobs: ReturnType<typeof applyJobs>) {
    const ctl = begin();
    setPhase({ s: 'writing', kind, progress: { done: 0, total: jobs.length, current: null }, stopping: false });
    const keepUndo = (entries: UndoEntry[]) => {
      saveUndo(familyId, entries);
      setUndo(entries);
    };
    const result = await runWrites({
      jobs,
      latest: (id) => book.current.find((r) => r.id === id),
      online: () => isOnline.current,
      writeContent: deps.writeContent,
      writeProfile: deps.writeProfile,
      signal: ctl.signal,
      onProgress: (progress) => setPhase((p) => (p.s === 'writing' ? { ...p, progress } : p)),
      ...(kind === 'apply' ? { onUndo: keepUndo } : {}),
    });
    if (control.current === ctl) control.current = null;
    if (kind === 'undo') {
      // What could not be put back (changed meanwhile) can no longer be undone either.
      clearUndo(familyId);
      setUndo([]);
    }
    setPhase({ s: 'done', kind, result });
  }

  function apply() {
    if (phase.s !== 'review') return;
    const items = phase.result.proposals.map((proposal) => ({ proposal, fields: phase.selected[proposal.recipeId] ?? [] }));
    // A new run replaces the previous undo copy.
    clearUndo(familyId);
    setUndo([]);
    void write('apply', applyJobs(items));
  }

  const undoButton = undo.length > 0 && (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <Button data-testid="bulk-undo" disabled={!online} onClick={() => void write('undo', undoJobs(undo))}>
        <RotateCcw aria-hidden="true" className="size-5 shrink-0" />
        ביטול השינויים האחרונים
      </Button>
      <p className="text-sm text-ink-muted">{plural(undo.length, 'מחזיר מתכון אחד למה שהיה לפני העדכון.', 'מתכונים חוזרים למה שהיה לפני העדכון.')}</p>
    </div>
  );

  return (
    <section aria-labelledby="bulk-h" className="flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5" data-testid="bulk-panel">
      <h2 id="bulk-h" className="flex items-center gap-2 text-2xl font-bold">
        <ListChecks aria-hidden="true" className="size-6 shrink-0" />
        עדכון כל המתכונים
      </h2>

      {phase.s === 'input' && (
        <>
          <Notice>
            ה-AI עובר על כל המתכונים בספר ומציע שינויים בתגיות ובפרטים (כשרות, קטגוריות, זמנים, מדדים) לפי ההנחיה שלכם. שום דבר לא נשמר לפני שתבדקו ותאשרו.
            נשלחים שם המתכון, הרכיבים ושלבי ההכנה, בלי הסיפור ובלי ממי הגיע המתכון.
          </Notice>
          <TextArea
            label="מה לעדכן?"
            hint="למשל: סמנו בשרי כל מתכון שיש בו עוף או בשר. או: הוסיפו את הקטגוריה ״שבת״ לכל התבשילים. או: השלימו זמני הכנה חסרים."
            value={instruction}
            onChange={(e) => setInstruction(e.target.value)}
            rows={3}
            maxLength={BULK_LIMITS.instruction}
          />
          <p className="text-ink-muted" data-testid="bulk-count">
            {live.length === 0 ? 'אין עדיין מתכונים בספר.' : `ייבדקו ${plural(live.length, 'מתכון אחד', 'מתכונים')} (בלי סל המחזור).`}
          </p>
          {formError && <Notice tone="error">{formError}</Notice>}
          <Button variant="primary" className="self-start" data-testid="bulk-start" disabled={!online || live.length === 0} onClick={() => void analyse()}>
            <Wand2 aria-hidden="true" className="size-5" />
            בדיקת כל המתכונים
          </Button>
          {!online && <p className="text-ink-muted">אין חיבור לרשת. העדכון צריך חיבור.</p>}
          {undoButton}
        </>
      )}

      {phase.s === 'analyzing' && (
        <div className="flex min-w-0 flex-col gap-2">
          <p role="status" className="text-base font-semibold" data-testid="bulk-progress">
            נבדקו <bdi>{phase.progress.checked}</bdi> מתוך <bdi>{phase.progress.total}</bdi>
          </p>
          <progress value={phase.progress.checked} max={Math.max(1, phase.progress.total)} aria-label="התקדמות הבדיקה" className="h-2 w-full min-w-0 accent-accent" />
          {phase.progress.waiting && (
            <p data-testid="bulk-waiting" className="rounded-lg bg-sunken px-2.5 py-1.5 text-sm font-semibold text-ink">
              {phase.progress.waiting.reason === 'busy' ? 'שירות ה-AI עמוס כרגע.' : 'מכסת ה-AI נגמרה לעכשיו.'} ממתינים {phase.progress.waiting.seconds} שניות וממשיכים.
            </p>
          )}
          <Button onClick={stop} disabled={phase.stopping} className="self-start" data-testid="bulk-stop">
            <Square aria-hidden="true" className="size-4 shrink-0" />
            {phase.stopping ? 'עוצרים…' : 'עצירה'}
          </Button>
        </div>
      )}

      {phase.s === 'review' && (
        <div className="flex min-w-0 flex-col gap-3">
          <h3 className="text-xl font-bold">השינויים המוצעים</h3>
          <div role="status" className="flex min-w-0 flex-col gap-1" data-testid="bulk-review-summary">
            <p>
              {phase.result.proposals.length === 0
                ? 'ה-AI לא הציע שינויים.'
                : `ה-AI הציע שינויים ב${plural(phase.result.proposals.length, 'מתכון אחד', 'מתכונים')}. סמנו מה להחיל.`}
            </p>
            {analysisNotes(phase.result).map((l) => (
              <p key={l} className="break-words text-ink-muted">
                {l}
              </p>
            ))}
          </div>
          {phase.result.proposals.length > 0 && (
            <BulkReviewList proposals={phase.result.proposals} selected={phase.selected} onChange={(selected) => setPhase((p) => (p.s === 'review' ? { ...p, selected } : p))} lists={options} />
          )}
          <p className="text-sm text-ink-muted">{AI_NOTICE}</p>
          <div className="flex min-w-0 flex-wrap gap-2">
            {phase.result.proposals.length > 0 && (
              <Button variant="primary" data-testid="bulk-apply" disabled={!online || selectedCount(phase.selected) === 0} onClick={apply}>
                החלה על {plural(selectedCount(phase.selected), 'מתכון אחד', 'מתכונים')}
              </Button>
            )}
            <Button onClick={() => setPhase({ s: 'input' })}>חזרה</Button>
          </div>
          {!online && <p className="text-ink-muted">אין חיבור לרשת. השמירה צריכה חיבור.</p>}
        </div>
      )}

      {phase.s === 'writing' && (
        <div className="flex min-w-0 flex-col gap-2">
          <p role="status" className="text-base font-semibold" data-testid="bulk-write-progress">
            {phase.kind === 'apply' ? 'מעדכנים' : 'משחזרים'} <bdi>{phase.progress.done}</bdi> מתוך <bdi>{phase.progress.total}</bdi>
          </p>
          <progress value={phase.progress.done} max={Math.max(1, phase.progress.total)} aria-label="התקדמות השמירה" className="h-2 w-full min-w-0 accent-accent" />
          <Button onClick={stop} disabled={phase.stopping} className="self-start">
            <Square aria-hidden="true" className="size-4 shrink-0" />
            {phase.stopping ? 'עוצרים אחרי המתכון הנוכחי…' : 'עצירה'}
          </Button>
        </div>
      )}

      {phase.s === 'done' && (
        <div className="flex min-w-0 flex-col gap-3">
          <div role="status" className="flex min-w-0 flex-col gap-1" data-testid="bulk-result">
            {writeNotes(phase.result, phase.kind).map((l) => (
              <p key={l} className="break-words">
                {l}
              </p>
            ))}
          </div>
          {phase.kind === 'apply' && undoButton}
          <Button className="self-start" onClick={() => setPhase({ s: 'input' })}>
            עדכון נוסף
          </Button>
        </div>
      )}
    </section>
  );
}
