import type { User } from 'firebase/auth';
import { ArrowRight, Camera, ChefHat, ChevronDown, MessageCircleQuestion, Search, Send, ShieldCheck, Sparkles, Trash2, Wand2, X } from 'lucide-react';
import { Suspense, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { advise, adviseErrorMessage } from '../advisor/api';
import { NUTRITION_TARGET_DISCLAIMER, NUTRITION_TARGET_HINT, isNutritionQuestion } from '../advisor/nutritionTargets';
import { markPrivacyNoteSeen, privacyNoteStartsOpen } from '../advisor/privacyNote';
import { clearTurns, loadTurns, saveTurns, type Turn } from '../advisor/session';
import { pickRecipes, toAdaptRecipe, toSummary } from '../advisor/summaries';
import { AiProgress } from '../components/AiProgress';
import { Loading } from '../components/states';
import { lazyWithReload } from '../pwa/lazyWithReload';
import { Button, Notice, SelectField, TextArea, TextField } from '../components/ui';
import { importOptionsOf, toDraft } from '../import/draft';
import { ADVISOR_PLANS, PHOTO_PREPARING_STAGES } from '../import/stages';
import { checkImageFile, prepareAiImage, type PreparedImage } from '../import/files';
import { idToken, photoConfig } from '../images/config';
import { ADAPTATION_LABELS, ADAPTATIONS, ADVISE_LIMITS, OFF_TOPIC_MESSAGE, aiGeneratedSource, type Adaptation, type AdviseMode, type AdviseRequest, type AdviseResult } from '../model/adviseSchema';
import { AI_NOTICE, COOKING_SAFETY_NOTICE, NOT_ADVICE_NOTICE } from '../legal/content';
import { allowedIdsOf } from '../model/importSchema';
import { newId, type Recipe } from '../model/recipe';
import { labelOf, type OptionLists } from '../options/hooks';
import { forceNavigate } from '../router';
import { SendDialog } from '../transfers/SendDialog';
import { RecipeEditorPage } from './RecipeEditorPage';

// The AI advisor (PLAN.md §4 item 9, Phase 6). Chat-like, but every answer is a structured card:
// matching family recipes as links, ideas, or an adapted recipe that can be saved only as a NEW
// version after review (the original is never overwritten). Text only; nothing is written to
// Firestore except an approved version. The conversation stays in this tab (sessionStorage).

/** "עדכון כל המתכונים" (the family's owner only): its own chunk, loaded when the mode is picked. */
const BulkUpdateSection = lazyWithReload(() => import('../advisor/BulkUpdateSection'));

/** The page's modes: the advisor's own, plus the owner's bulk update (not an /ai/advise mode). */
type PageMode = AdviseMode | 'bulk';

const MODES: { id: PageMode; label: string; ownerOnly?: true }[] = [
  { id: 'search', label: 'חיפוש לפי רעיון' },
  { id: 'ingredients', label: 'מה אפשר לבשל?' },
  { id: 'adapt', label: 'התאמת מתכון' },
  { id: 'generate', label: 'יצירת מתכון חדש' },
  { id: 'bulk', label: 'עדכון כל המתכונים', ownerOnly: true },
];

/** Modes that take what the cook has (a list and/or a photo). */
const HAS_PHOTO: readonly PageMode[] = ['ingredients', 'generate'];

interface Props {
  user: User;
  familyId: string;
  recipes: Recipe[];
  options: OptionLists;
  canEdit: boolean;
  /** The family's owner sees "עדכון כל המתכונים" (the Worker checks the role again, from Firestore). */
  isOwner?: boolean;
  online?: boolean;
}

export function AdvisorPage({ user, familyId, recipes, options, canEdit, isOwner = false, online = true }: Props) {
  const live = recipes.filter((r) => !r.deletedAt);
  const ids = new Set(live.map((r) => r.id));
  const allowed = allowedIdsOf(importOptionsOf(options));
  const [turns, setTurns] = useState<Turn[]>(() => loadTurns(familyId, ids, allowed));
  const [mode, setMode] = useState<PageMode>('search');
  // Set when attaching a photo moved the form from "search" to "what can I cook?" on its own (announced to screen readers).
  const [autoSwitched, setAutoSwitched] = useState(false);
  const modeRef = useRef(mode);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  const [question, setQuestion] = useState('');
  const [have, setHave] = useState('');
  const [photo, setPhoto] = useState<{ prepared: PreparedImage; url: string } | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [recipeId, setRecipeId] = useState(live[0]?.id ?? '');
  const [adaptation, setAdaptation] = useState<Adaptation>('vegan');
  const [missing, setMissing] = useState('');
  const [busy, setBusy] = useState(false);
  // UX D1: the wait's stages, moved by real events (the request is out, the answer is back).
  const [asking, setAsking] = useState<{ plan: (typeof ADVISOR_PLANS)[keyof typeof ADVISOR_PLANS]; stage: number } | null>(null);
  /** A chosen photo is being shrunk: asking waits for it, so the question never leaves without it. */
  const [preparing, setPreparing] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [review, setReview] = useState<Turn | null>(null);
  // Item 6: the matching recipes of one answer, offered for sending to another family's book.
  const [sendList, setSendList] = useState<Recipe[] | null>(null);
  const [privacyOpen, setPrivacyOpen] = useState(privacyNoteStartsOpen);
  useEffect(() => markPrivacyNoteSeen(), []);

  const labelFor = (id: string) => labelOf(options.course, id) ?? labelOf(options.mainIngredient, id) ?? labelOf(options.cuisine, id) ?? labelOf(options.diet, id) ?? labelOf(options.occasion, id);
  const byId = (id: string | undefined) => live.find((r) => r.id === id);

  function update(next: Turn[]) {
    setTurns(next);
    saveTurns(familyId, next);
  }

  function buildRequest(): { req: AdviseRequest; asked: string } | string {
    if (mode === 'adapt') {
      const r = byId(recipeId);
      if (!r) return 'צריך לבחור מתכון.';
      if (adaptation === 'substitute' && !missing.trim()) return 'מה חסר? צריך לכתוב את שם הרכיב.';
      if (adaptation === 'custom' && !question.trim()) return 'כתבו מה תרצו לשנות או הדביקו את הטקסט שממנו להוסיף הוראות הכנה.';
      const what = adaptation === 'substitute' ? `${ADAPTATION_LABELS.substitute}: ${missing.trim()}` : ADAPTATION_LABELS[adaptation];
      return {
        asked: `להתאים את „${r.title}”: ${what}${question.trim() ? `. ${question.trim()}` : ''}`,
        req: { familyId, mode: 'adapt', adaptation, missing: missing.trim(), question: question.trim(), recipe: toAdaptRecipe(r, options.unit, labelFor), options: importOptionsOf(options) },
      };
    }
    if (mode === 'generate') {
      // 1113b item 4: a new recipe draft; saved only after review, as source "ai-generated".
      if (!question.trim()) return 'כתבו מה תרצו לבשל.';
      return {
        asked: [`מתכון חדש: ${question.trim()}`, have.trim() && `יש לי: ${have.trim()}`, photo && '(צירפתי תמונה)'].filter(Boolean).join(' '),
        req: {
          familyId,
          mode: 'generate',
          question: question.trim(),
          ingredients: have.trim(),
          ...(photo ? { image: { mimeType: photo.prepared.mimeType, data: photo.prepared.data } } : {}),
          options: importOptionsOf(options),
        },
      };
    }
    if (mode === 'ingredients') {
      if (!have.trim() && !photo) return 'כתבו מה יש לכם, או צרפו תמונה של המקרר.';
      const query = `${have} ${question}`;
      return {
        asked: [have.trim() && `יש לי: ${have.trim()}`, photo && '(צירפתי תמונה)', question.trim()].filter(Boolean).join(' '),
        req: {
          familyId,
          mode: 'ingredients',
          ingredients: have.trim(),
          question: question.trim(),
          ...(photo ? { image: { mimeType: photo.prepared.mimeType, data: photo.prepared.data } } : {}),
          recipes: pickRecipes(live, query, labelFor, ADVISE_LIMITS.recipes, options.unit).map((r) => toSummary(r, labelFor, options.unit)),
        },
      };
    }
    if (!question.trim()) return 'כתבו מה מתחשק לכם.';
    return {
      asked: question.trim(),
      req: {
        familyId,
        mode: 'search',
        question: question.trim(),
        recipes: pickRecipes(live, question, labelFor, ADVISE_LIMITS.recipes, options.unit).map((r) => toSummary(r, labelFor, options.unit)),
      },
    };
  }

  async function ask(ev: FormEvent) {
    ev.preventDefault();
    setFormError(null);
    if (!photoConfig || mode === 'bulk') return;
    const built = buildRequest();
    if (typeof built === 'string') {
      setFormError(built);
      return;
    }
    const turn: Turn = {
      id: newId(8),
      mode,
      asked: built.asked,
      result: null,
      error: null,
      ...(mode === 'adapt' ? { adaptation, recipeId } : {}),
      ...(mode === 'generate' && photo ? { withImage: true } : {}),
    };
    setBusy(true);
    // What was asked, to tell later whether the box still holds it (the person may have started the next question).
    const askedText = question;
    // A photo was prepared when it was chosen, so that stage is already done.
    const plan = photo && HAS_PHOTO.includes(mode) ? ADVISOR_PLANS.withPhoto : ADVISOR_PLANS.text;
    setAsking({ plan, stage: plan.send });
    try {
      const result = await advise(
        { workerUrl: photoConfig.workerUrl, getToken: idToken, onSent: () => setAsking((a) => (a && a.plan === plan ? { ...a, stage: Math.max(a.stage, plan.send + 1) } : a)) },
        built.req,
      );
      update([...turns, { ...turn, result }]);
      // Only what was asked is cleared: text typed while the answer was on its way is the next question.
      setQuestion((current) => (current === askedText ? '' : current));
    } catch (e) {
      update([...turns, { ...turn, error: adviseErrorMessage(e) }]);
    } finally {
      setBusy(false);
      setAsking(null);
    }
  }

  async function onPhoto(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    setPhotoError(null);
    if (!file) return;
    if (checkImageFile(file) !== 'ok') {
      setPhotoError('אפשר לצרף תמונה (כולל HEIC מ-iPhone/iPad) עד 25MB.');
      return;
    }
    setPreparing(true);
    try {
      const prepared = await prepareAiImage(file);
      if (photo) URL.revokeObjectURL(photo.url);
      setPhoto({ prepared, url: URL.createObjectURL(prepared.blob) });
      // "Search by idea" has no photo in its request: move to the mode that takes one. The updater
      // form reads the mode as it is now: the photo took a while to prepare and the person may
      // have picked another mode meanwhile (the closure's `mode` would be stale).
      if (modeRef.current === 'search') setAutoSwitched(true);
      setMode((m) => (m === 'search' ? 'ingredients' : m));
    } catch {
      setPhotoError('לא הצלחנו לקרוא את התמונה. אפשר לנסות אחרת.');
    } finally {
      setPreparing(false);
    }
  }

  function removePhoto() {
    if (photo) URL.revokeObjectURL(photo.url);
    setPhoto(null);
    setAutoSwitched(false);
  }

  const askHeading = (
    <h2 id="ask-h" className="flex items-center gap-2 text-2xl font-bold">
      <MessageCircleQuestion aria-hidden="true" className="size-6 shrink-0" />
      {turns.length ? 'שאלה נוספת' : 'במה אפשר לעזור?'}
    </h2>
  );
  // A former owner (or a mode kept from before a role change) falls back to the ordinary form.
  const shownMode: PageMode = mode === 'bulk' && !isOwner ? 'search' : mode;
  const modePicker = (
    <fieldset className="flex min-w-0 flex-wrap gap-2">
      <legend className="mb-2 text-base font-semibold">סוג השאלה</legend>
      {MODES.filter((m) => !m.ownerOnly || isOwner).map((m) => (
        <label key={m.id} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4 font-semibold ${shownMode === m.id ? 'border-accent bg-sunken text-ink' : 'border-line bg-surface text-ink'}`}>
          <input
            type="radio"
            name="advisor-mode"
            value={m.id}
            checked={shownMode === m.id}
            onChange={() => {
              setMode(m.id);
              setAutoSwitched(false);
            }}
            className="size-4 accent-[var(--color-accent)]"
          />
          {m.label}
        </label>
      ))}
    </fieldset>
  );

  if (review?.result?.recipe && review.mode === 'generate') {
    // 1113b item 4: the generated draft opens in the import review screen; nothing is saved
    // until the person approves it, and then with source kind "ai-generated".
    const draft = toDraft(review.result.recipe, options);
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <h1 className="font-display text-4xl font-black break-words">מתכון חדש מהיועץ</h1>
        <Notice>זו טיוטה שהיועץ כתב לפי מה שביקשתם. אפשר לערוך הכל, ושום דבר לא נשמר בספר עד שתאשרו.</Notice>
        <RecipeEditorPage
          user={user}
          familyId={familyId}
          options={options}
          live={null}
          draft={{
            content: draft.content,
            source: aiGeneratedSource(review.withImage === true),
            uncertain: draft.uncertain,
            originals: {},
            titleOriginal: '',
            suggestions: [],
            heading: 'המתכון שהיועץ כתב',
            notAdvice: true,
            discardLabel: 'חזרה ליועץ',
            onSaved: (id) => forceNavigate(`#/recipe/${id}`),
            onDiscard: () => setReview(null),
          }}
        />
      </div>
    );
  }

  if (review?.result?.recipe) {
    const original = byId(review.recipeId);
    const draft = toDraft(review.result.recipe, options);
    return (
      <div className="flex min-w-0 flex-col gap-4">
        <h1 className="font-display text-4xl font-black break-words">שמירה כגרסה חדשה</h1>
        <Notice>
          זו גרסה חדשה{original ? ` של „${original.title}”` : ''}. המתכון המקורי לא משתנה. אפשר לערוך הכל לפני השמירה.
        </Notice>
        <RecipeEditorPage
          user={user}
          familyId={familyId}
          options={options}
          live={null}
          draft={{
            content: draft.content,
            parentRecipeId: original?.id,
            uncertain: draft.uncertain,
            originals: draft.originals,
            titleOriginal: '',
            suggestions: [],
            heading: 'הגרסה שהיועץ הציע',
            notAdvice: true,
            discardLabel: 'חזרה ליועץ',
            onSaved: (id) => forceNavigate(`#/recipe/${id}`),
            onDiscard: () => setReview(null),
          }}
        />
      </div>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-6">
      {sendList && canEdit && (
        <SendDialog user={user} familyId={familyId} candidates={sendList} options={options} heading="המתכונים שהיועץ מצא" onClose={() => setSendList(null)} />
      )}
      <a href="#/" className="flex min-h-11 w-fit items-center gap-1 text-base font-semibold text-accent-strong">
        <ArrowRight aria-hidden="true" className="size-5 shrink-0" />
        חזרה לספר
      </a>
      <h1 className="flex items-center gap-2 font-display text-4xl font-black break-words">
        <Sparkles aria-hidden="true" className="size-8 shrink-0 text-accent-strong" />
        יועץ המטבח
      </h1>

      {/* Open the first time on a device, folded afterwards; the full text stays reachable and unchanged. */}
      <details
        open={privacyOpen}
        onToggle={(e) => setPrivacyOpen(e.currentTarget.open)}
        className="group flex min-w-0 flex-col gap-2 rounded-2xl border border-line bg-sunken p-4"
        data-testid="advisor-privacy"
      >
        <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-base font-semibold [&::-webkit-details-marker]:hidden">
          <ShieldCheck aria-hidden="true" className="size-5 shrink-0" />
          <h2 className="min-w-0 flex-1 text-base font-semibold break-words">מה נשלח ל-AI? השאלה, תוכן המתכונים והתמונה שתצרפו, בלי שמות אנשים או פרטים אישיים. לפרטים המלאים</h2>
          <ChevronDown aria-hidden="true" className="size-5 shrink-0 transition-transform group-open:rotate-180" />
        </summary>
        <div className="mt-2 flex min-w-0 flex-col gap-2">
          <p>
            השאלה שלכם ותוכן המתכונים (שם, רכיבים, שלבים ותגיות) נשלחים ל-Gemini של Google. בשכבה החינמית Google רשאית להשתמש בתוכן הזה כדי לשפר את
            המוצרים שלה. לכן לא נשלחים שמות, מיילים, טלפונים, סיפורי המתכונים או ממי הגיע המתכון. לא כדאי לצלם אנשים או לכתוב פרטים אישיים בשאלה.
          </p>
          <p>השיחה נשמרת רק בלשונית הזו ונמחקת כשסוגרים אותה. שום דבר לא נשמר בספר בלי שתאשרו.</p>
        </div>
      </details>

      {turns.length > 0 && (
        <section aria-labelledby="chat-h" className="flex min-w-0 flex-col gap-4">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
            <h2 id="chat-h" className="text-2xl font-bold">
              השיחה
            </h2>
            <Button
              onClick={() => {
                clearTurns(familyId);
                setTurns([]);
              }}
            >
              <Trash2 aria-hidden="true" className="size-5" />
              ניקוי השיחה
            </Button>
          </div>
          <ol className="flex min-w-0 flex-col gap-4" aria-live="polite" data-testid="advisor-chat">
            {turns.map((t) => (
              <li key={t.id} className="flex min-w-0 flex-col gap-3">
                <p className="ms-auto max-w-prose rounded-2xl bg-olive-soft px-4 py-2 break-words whitespace-pre-line">
                  <span className="sr-only">שאלתם: </span>
                  {t.asked}
                </p>
                {t.error ? <Notice tone="error">{t.error}</Notice> : t.result && <AnswerCard turn={t} result={t.result} byId={byId} canEdit={canEdit} onSave={() => setReview(t)} onSend={setSendList} />}
              </li>
            ))}
          </ol>
        </section>
      )}

      {shownMode === 'bulk' ? (
        <div className="flex min-w-0 flex-col gap-4">
          <section className="flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5" aria-labelledby="ask-h">
            {askHeading}
            {modePicker}
          </section>
          <Suspense fallback={<Loading />}>
            <BulkUpdateSection user={user} familyId={familyId} recipes={live} options={options} online={online} />
          </Suspense>
        </div>
      ) : (
      <form onSubmit={(e) => void ask(e)} className="flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5" aria-labelledby="ask-h">
        {askHeading}
        {modePicker}

        {mode !== 'adapt' && (
          // Up front, right under the mode chips, in every mode that can take a photo. Attaching one in
          // "search" (which has no photo in its request) moves to "what can I cook?".
          <div className="flex min-w-0 flex-col gap-2">
            <label className="inline-flex min-h-11 w-fit max-w-full cursor-pointer items-center gap-2 rounded-full border border-line bg-surface px-5 font-semibold hover:border-accent">
              <Camera aria-hidden="true" className="size-5 shrink-0" />
              {photo ? 'החלפת התמונה' : mode === 'generate' ? 'תמונה של המקרר או של מנה (לא חובה)' : 'צילום המקרר (לא חובה)'}
              <input type="file" accept="image/*,.heic,.heif" capture="environment" className="sr-only" onChange={(e) => void onPhoto(e)} />
            </label>
            {photoError && <Notice tone="error">{photoError}</Notice>}
            {/* Always mounted, so the announcement is read when its text appears. */}
            <p role="status" className="text-ink-muted empty:hidden" data-testid="advisor-auto-switch">
              {autoSwitched && mode === 'ingredients' ? 'עברנו ל״מה אפשר לבשל?״ כי צירפתם תמונה' : null}
            </p>
            {photo && (
              <div className="flex min-w-0 items-center gap-3">
                <img src={photo.url} alt="התמונה שצירפתם" className="aspect-[4/3] w-32 rounded-lg border border-line object-cover" data-aspect="4:3" />
                <Button onClick={removePhoto} aria-label="הסרת התמונה">
                  <X aria-hidden="true" className="size-5" />
                  הסרת התמונה
                </Button>
              </div>
            )}
            {photo && !HAS_PHOTO.includes(mode) && <p className="text-ink-muted">התמונה לא נשלחת בסוג השאלה הזה. כדי להשתמש בה בחרו ״מה אפשר לבשל?״ או ״יצירת מתכון חדש״.</p>}
          </div>
        )}

        {mode === 'generate' && (
          <TextArea
            label="מה תרצו לבשל?"
            hint="למשל: עוגה בחושה בלי ביצים לשבת, או משהו מהיר וחם עם עוף. היועץ יכתוב מתכון שלם, ואתם תבדקו אותו לפני שהוא נשמר."
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            rows={3}
            maxLength={4000}
          />
        )}
        {HAS_PHOTO.includes(mode) && (
          <TextArea
            label={mode === 'generate' ? 'מה יש לכם? (לא חובה)' : 'מה יש לכם?'}
            hint="למשל: ביצים, עגבניות, בצל, חצי כרוב"
            value={have}
            onChange={(e) => setHave(e.target.value)}
            rows={3}
            maxLength={2000}
          />
        )}

        {mode === 'adapt' &&
          (live.length === 0 ? (
            <Notice>אין עדיין מתכונים בספר להתאים.</Notice>
          ) : (
            <>
              <SelectField label="איזה מתכון?" value={recipeId} onChange={(e) => setRecipeId(e.target.value)}>
                {live.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.title}
                  </option>
                ))}
              </SelectField>
              <fieldset className="flex min-w-0 flex-wrap gap-2">
                <legend className="mb-2 text-base font-semibold">איך להתאים?</legend>
                {ADAPTATIONS.map((a) => (
                  <label key={a} className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-4 ${adaptation === a ? 'border-accent bg-sunken' : 'border-line bg-surface'}`}>
                    <input type="radio" name="advisor-adaptation" value={a} checked={adaptation === a} onChange={() => setAdaptation(a)} className="size-4 accent-[var(--color-accent)]" />
                    {ADAPTATION_LABELS[a]}
                  </label>
                ))}
              </fieldset>
              {adaptation === 'substitute' && <TextField label="מה חסר?" value={missing} onChange={(e) => setMissing(e.target.value)} maxLength={120} />}
            </>
          ))}

        {mode !== 'generate' && <TextArea
          label={
            mode === 'search'
              ? 'מה מתחשק לכם?'
              : mode === 'adapt' && adaptation === 'custom'
                ? 'מה לשנות במתכון? (למשל: הוספת הוראות הכנה מכיתוב באנגלית או בעברית)'
                : 'עוד משהו? (לא חובה)'
          }
          hint={
            mode === 'search'
              ? NUTRITION_TARGET_HINT
              : mode === 'adapt' && adaptation === 'custom'
                ? 'אפשר לכתוב הנחיה חופשית או להדביק כאן את הוראות ההכנה באנגלית/בעברית כדי שהיועץ יתרגם ויוסיף למתכון'
                : undefined
          }
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          rows={mode === 'adapt' && adaptation === 'custom' ? 4 : 2}
          maxLength={4000}
        />}
        {mode === 'search' && (
          <p className="text-sm text-ink-muted" data-testid="advisor-nutrition-disclaimer">
            {NUTRITION_TARGET_DISCLAIMER}
          </p>
        )}
        {formError && <Notice tone="error">{formError}</Notice>}
        {preparing && !busy && <AiProgress stages={PHOTO_PREPARING_STAGES} stage={0} />}
        {asking && <AiProgress stages={asking.plan.stages} stage={asking.stage} />}
        <Button type="submit" variant="primary" disabled={busy || preparing || !photoConfig} className="self-start">
          {mode === 'adapt' ? <Wand2 aria-hidden="true" className="size-5" /> : <Search aria-hidden="true" className="size-5" />}
          {busy ? 'חושבים…' : 'שאלה ליועץ'}
        </Button>
        {!photoConfig && <Notice>היועץ עוד לא מחובר בסביבה הזו.</Notice>}
      </form>
      )}
    </div>
  );
}

function AnswerCard({
  turn,
  result,
  byId,
  canEdit,
  onSave,
  onSend,
}: {
  turn: Turn;
  result: AdviseResult;
  byId: (id: string | undefined) => Recipe | undefined;
  canEdit: boolean;
  onSave: () => void;
  onSend: (recipes: Recipe[]) => void;
}) {
  const matches = result.matches.map((m) => ({ ...m, recipe: byId(m.id) })).filter((m) => m.recipe);
  if (result.status === 'off_topic') {
    // Phase 8a item 2: a fixed message, never the model's own words.
    return (
      <article className="flex min-w-0 max-w-prose flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card" data-testid="advisor-answer" aria-label="תשובת היועץ">
        <p className="break-words" data-testid="advisor-off-topic">
          {OFF_TOPIC_MESSAGE}
        </p>
      </article>
    );
  }
  return (
    <article className="flex min-w-0 max-w-prose flex-col gap-3 rounded-2xl border border-line bg-surface p-4 shadow-card" data-testid="advisor-answer" aria-label="תשובת היועץ">
      {result.answer && <p className="break-words whitespace-pre-line">{result.answer}</p>}
      {matches.length > 0 && (
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-lg font-bold">מהספר שלכם</h3>
          <ul className="flex min-w-0 flex-col gap-2" aria-label="מתכונים מתאימים מהספר">
            {matches.map((m) => (
              <li key={m.id} className="flex min-w-0 flex-col">
                <a href={`#/recipe/${m.id}`} className="inline-flex min-h-11 w-fit items-center gap-2 font-semibold break-words text-accent-strong underline">
                  <ChefHat aria-hidden="true" className="size-5 shrink-0" />
                  {m.recipe?.title}
                </a>
                {m.reason && <span className="text-ink-muted break-words">{m.reason}</span>}
              </li>
            ))}
          </ul>
          {canEdit && (
            <Button className="self-start" onClick={() => onSend(matches.flatMap((m) => (m.recipe ? [m.recipe] : [])))}>
              <Send aria-hidden="true" className="size-5 shrink-0" />
              שליחת המתכונים האלה לספר אחר
            </Button>
          )}
        </div>
      )}
      {result.mode !== 'adapt' && result.mode !== 'generate' && matches.length === 0 && <p className="text-ink-muted">לא נמצא בספר מתכון שמתאים.</p>}
      {result.ideas.length > 0 && (
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-lg font-bold">רעיונות שאינם בספר</h3>
          <ul className="flex min-w-0 list-disc flex-col gap-1 ps-6">
            {result.ideas.map((i, n) => (
              <li key={n} className="break-words">
                <span className="font-semibold">{i.title}</span>
                {i.why && ` – ${i.why}`}
              </li>
            ))}
          </ul>
        </div>
      )}
      {result.recipe && (
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-lg font-bold break-words">{result.recipe.title}</h3>
          {result.changes.length > 0 && (
            <ul className="flex min-w-0 flex-col gap-1" aria-label="השינויים המוצעים">
              {result.changes.map((c, n) => (
                <li key={n} className="break-words">
                  {c.from && <s className="text-ink-muted">{c.from}</s>} {c.from && c.to && '← '}
                  {c.to && <span className="font-semibold">{c.to}</span>}
                  {c.why && <span className="text-ink-muted"> ({c.why})</span>}
                </li>
              ))}
            </ul>
          )}
          {turn.mode === 'generate' && (
            <p className="text-ink-muted" data-testid="generated-summary">
              {result.recipe.groups.reduce((n, g) => n + g.items.length, 0)} רכיבים · {result.recipe.steps.length} שלבים
              {result.recipe.servings ? ` · ${result.recipe.servings} מנות` : ''}
            </p>
          )}
          {canEdit ? (
            <Button variant="primary" onClick={onSave} className="self-start">
              {turn.mode === 'generate' ? 'בדיקה ושמירה בספר' : 'שמירה כגרסה חדשה'}
            </Button>
          ) : (
            <p className="text-ink-muted">{turn.mode === 'generate' ? 'רק מי שעורך את הספר יכול לשמור מתכון חדש.' : 'רק מי שעורך את הספר יכול לשמור את זה כגרסה חדשה.'}</p>
          )}
          {turn.recipeId && !byId(turn.recipeId) && <p className="text-ink-muted">המתכון המקורי כבר לא בספר.</p>}
        </div>
      )}
      <p className="text-sm text-ink-muted" data-testid="advisor-ai-notice">
        {AI_NOTICE}
        {result.recipe && ` ${COOKING_SAFETY_NOTICE} ${NOT_ADVICE_NOTICE}`}
        {turn.mode === 'search' && isNutritionQuestion(turn.asked) && ` ${NUTRITION_TARGET_DISCLAIMER}.`}
      </p>
    </article>
  );
}
