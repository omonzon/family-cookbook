import { Send, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AiProgress } from '../components/AiProgress';
import { Dialog } from '../components/Dialog';
import { Button, Notice, SelectField, TextArea, TextField } from '../components/ui';
import { idToken, photoConfig } from '../images/config';
import { ADVISOR_PLANS } from '../import/stages';
import { AI_NOTICE, COOKING_SAFETY_NOTICE, NOT_ADVICE_NOTICE } from '../legal/content';
import { ADVISE_LIMITS, type AdviseRequest, type AdviseResult } from '../model/adviseSchema';
import { newId, type Recipe } from '../model/recipe';
import type { OptionLists } from '../options/hooks';
import { advise, adviseErrorMessage } from './api';
import { ASK_SUGGESTIONS, askQuestionOf, buildAskRequest, ingredientNames, type AskSuggestion } from './ask';

// "שאל על המתכון": a sheet over the recipe page or cook mode. One question at a time about the
// open recipe; the answers live only while the sheet is open (no session storage, nothing saved).
// AI output is data: shown as text only, never as HTML.

/** Shown instead of anything the model wrote when the question is not about this recipe. */
export const ASK_OFF_TOPIC_MESSAGE = 'כאן אפשר לשאול רק על המתכון הזה: רכיבים ותחליפים, כמויות, שלבים ומונחים. לשאלות אחרות על בישול יש את היועץ.';

type Turn = { id: string; asked: string; result: AdviseResult | null; error: string | null };

export type AskSend = (req: AdviseRequest, onSent: () => void) => Promise<AdviseResult>;

const workerSend: AskSend = (req, onSent) => {
  if (!photoConfig) return Promise.reject(new Error('no worker'));
  return advise({ workerUrl: photoConfig.workerUrl, getToken: idToken, onSent }, req);
};

export default function AskRecipeSheet({
  familyId,
  recipe,
  options,
  online,
  onClose,
  send = workerSend,
}: {
  familyId: string;
  recipe: Recipe;
  options: OptionLists;
  online: boolean;
  onClose: () => void;
  /** The call; tests pass their own. */
  send?: AskSend;
}) {
  const names = ingredientNames(recipe);
  const [kind, setKind] = useState<AskSuggestion | null>(null);
  const [missing, setMissing] = useState(names[0] ?? '');
  const [term, setTerm] = useState('');
  const [free, setFree] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [stage, setStage] = useState<number | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(
    () => () => {
      alive.current = false;
    },
    [],
  );
  const busy = stage !== null;
  const disabled = busy || !online;

  async function ask(question: string, whenEmpty = 'כתבו שאלה על המתכון.') {
    setFormError(null);
    if (!question.trim()) {
      setFormError(whenEmpty);
      return false;
    }
    if (!online || busy) return false;
    const plan = ADVISOR_PLANS.text;
    setStage(plan.send);
    const turn: Turn = { id: newId(8), asked: question.trim(), result: null, error: null };
    try {
      const result = await send(buildAskRequest(familyId, recipe, question, options), () => {
        if (alive.current) setStage(plan.send + 1);
      });
      if (alive.current) setTurns((ts) => [...ts, { ...turn, result }]);
      return true;
    } catch (e) {
      if (alive.current) setTurns((ts) => [...ts, { ...turn, error: adviseErrorMessage(e) }]);
      return false;
    } finally {
      if (alive.current) setStage(null);
    }
  }

  function pick(k: AskSuggestion) {
    setFormError(null);
    if (k === 'lighter' || k === 'simpler') {
      setKind(null);
      void ask(askQuestionOf(k));
      return;
    }
    setKind(k);
  }

  async function submitFill(ev: FormEvent) {
    ev.preventDefault();
    if (kind !== 'missing' && kind !== 'whatIs') return;
    const ok = await ask(askQuestionOf(kind, kind === 'missing' ? missing : term), kind === 'missing' ? 'צריך לבחור רכיב.' : 'מה לברר? צריך לכתוב מילה או מונח.');
    if (ok && kind === 'whatIs') setTerm('');
  }

  async function submitFree(ev: FormEvent) {
    ev.preventDefault();
    const asked = free;
    setKind(null);
    const ok = await ask(asked);
    // Only what was asked is cleared: text typed meanwhile is the next question.
    if (ok) setFree((current) => (current === asked ? '' : current));
  }

  return (
    <Dialog title="שאל על המתכון" onClose={onClose}>
      <p className="flex min-w-0 items-start gap-2 text-sm text-ink-muted" data-testid="ask-privacy">
        <ShieldCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 break-words">
          נשלחים ל-AI השאלה ותוכן המתכון „<bdi>{recipe.title}</bdi>”, בלי שמות של אנשים ובלי הסיפור.{' '}
          <a href="#/privacy" className="font-semibold text-accent-strong underline">
            מדיניות הפרטיות
          </a>
        </span>
      </p>
      {!online && (
        <div data-testid="ask-offline">
          <Notice>אין חיבור לרשת. כדי לשאול על המתכון צריך חיבור.</Notice>
        </div>
      )}

      <fieldset className="flex min-w-0 flex-wrap gap-2">
        <legend className="mb-2 text-base font-semibold">הצעות לשאלה</legend>
        {ASK_SUGGESTIONS.filter((s) => s.id !== 'missing' || names.length > 0).map((s) => (
          <button
            key={s.id}
            type="button"
            disabled={disabled}
            aria-pressed={kind === s.id}
            onClick={() => pick(s.id)}
            data-testid={`ask-suggest-${s.id}`}
            className={`inline-flex min-h-11 min-w-0 items-center rounded-full border px-4 text-start font-semibold break-words disabled:cursor-not-allowed disabled:opacity-60 ${kind === s.id ? 'border-accent bg-sunken' : 'border-line bg-surface hover:border-accent'}`}
          >
            {s.label}
          </button>
        ))}
      </fieldset>

      {(kind === 'missing' || kind === 'whatIs') && (
        <form onSubmit={(e) => void submitFill(e)} className="flex min-w-0 flex-col gap-2 rounded-2xl border border-line bg-sunken p-3" data-testid="ask-fill">
          {kind === 'missing' ? (
            <SelectField label="איזה רכיב חסר?" value={missing} onChange={(e) => setMissing(e.target.value)}>
              {names.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </SelectField>
          ) : (
            <TextField label="מה לברר?" hint="מילה או מונח מהמתכון, למשל: זעתר, להקציף לשלג" value={term} onChange={(e) => setTerm(e.target.value)} maxLength={120} data-autofocus="" />
          )}
          <Button type="submit" variant="primary" disabled={disabled} className="self-start">
            <Send aria-hidden="true" className="size-5 shrink-0" />
            שאלה
          </Button>
        </form>
      )}

      <form onSubmit={(e) => void submitFree(e)} className="flex min-w-0 flex-col gap-2">
        <TextArea label="או שאלה משלכם" value={free} onChange={(e) => setFree(e.target.value)} rows={2} maxLength={ADVISE_LIMITS.askQuestion} />
        <Button type="submit" variant="primary" disabled={disabled} className="self-start" data-testid="ask-send">
          <Send aria-hidden="true" className="size-5 shrink-0" />
          {busy ? 'חושבים…' : 'שאלה'}
        </Button>
      </form>
      {formError && <Notice tone="error">{formError}</Notice>}
      {stage !== null && <AiProgress stages={ADVISOR_PLANS.text.stages} stage={stage} />}

      <div className="flex min-w-0 flex-col gap-3" aria-live="polite" data-testid="ask-answers">
        {turns.map((t) => (
          <article key={t.id} className="flex min-w-0 flex-col gap-2 rounded-2xl border border-line bg-surface p-3" data-testid="ask-answer" aria-label="תשובה">
            <p className="font-semibold break-words">
              שאלתם: <bdi>{t.asked}</bdi>
            </p>
            {t.error ? (
              <div data-testid="ask-error">
                <Notice tone="error">{t.error}</Notice>
              </div>
            ) : t.result?.status === 'off_topic' ? (
              <p className="break-words" data-testid="ask-off-topic">
                {ASK_OFF_TOPIC_MESSAGE}
              </p>
            ) : (
              t.result && (
                <>
                  {t.result.answer && <p className="break-words whitespace-pre-line">{t.result.answer}</p>}
                  {t.result.changes.length > 0 && (
                    <ul className="flex min-w-0 flex-col gap-1" aria-label="השינויים המוצעים" data-testid="ask-changes">
                      {t.result.changes.map((c, n) => (
                        <li key={n} className="break-words">
                          {c.from && <s className="text-ink-muted">{c.from}</s>} {c.from && c.to && '← '}
                          {c.to && <span className="font-semibold">{c.to}</span>}
                          {c.why && <span className="text-ink-muted"> ({c.why})</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="text-sm text-ink-muted" data-testid="ask-ai-notice">
                    {AI_NOTICE} {COOKING_SAFETY_NOTICE} {NOT_ADVICE_NOTICE} המתכון עצמו לא משתנה.
                  </p>
                </>
              )
            )}
          </article>
        ))}
      </div>
    </Dialog>
  );
}
