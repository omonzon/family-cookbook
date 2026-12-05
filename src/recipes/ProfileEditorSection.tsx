import { RefreshCw } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Button, SelectField, ToggleChip } from '../components/ui';
import {
  ALLERGEN_LABELS,
  ALLERGENS,
  CLARITY_LABELS,
  DIFFICULTY_LABELS,
  DIFFICULTY_LEVELS,
  EMPTY_PROFILE,
  EQUIPMENT,
  EQUIPMENT_LABELS,
  PROFILE_FIELD_LABELS,
  PROFILE_LIMITS,
  SPICE_LABELS,
  SPICE_LEVELS,
  clearManualField,
  mergeAiProfile,
  setProfileField,
  type AiProfile,
  type Allergen,
  type Difficulty,
  type Equipment,
  type ProfileField,
  type RecipeProfile,
  type Spice,
} from '../model/profile';
import { nutritionErrorMessage } from './recompute';

// "מדדים" in the recipe editor: every rating of the recipe (src/model/profile.ts), shown and editable. A
// change is a manual one (setProfileField): the field is listed in `manual`, so an AI recompute never
// overwrites it. "חזרה לערך של ה-AI" (clearManualField) frees one field again for the next estimate. The values live in the editor's form and are saved with the recipe (as a ratings-only
// write, src/recipes/api.ts → saveRecipeWithRatings). "חישוב מדדים ב-AI" fills the form from the recipe as it
// is typed now; nothing is saved until the person saves the recipe.

const UNKNOWN = '';

/** "עודכן ידנית" with "חזרה לערך של ה-AI": the reset frees the field for the next AI estimate (clearManualField). */
function ManualMark({ profile, field, onReset }: { profile: RecipeProfile; field: ProfileField; onReset: (field: ProfileField) => void }) {
  if (!profile.manual.includes(field)) return null;
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2">
      <span data-testid={`manual-${field}`} className="rounded-full bg-sunken px-2 py-0.5 text-xs font-semibold text-ink-muted">
        עודכן ידנית
      </span>
      <button
        type="button"
        data-testid={`reset-${field}`}
        aria-label={`חזרה לערך של ה-AI: ${PROFILE_FIELD_LABELS[field]}`}
        onClick={() => onReset(field)}
        className="inline-flex min-h-11 items-center text-sm font-semibold text-accent-strong underline"
      >
        חזרה לערך של ה-AI
      </button>
    </span>
  );
}

export function ProfileEditorSection({
  profile,
  onChange,
  estimate,
  online = true,
}: {
  profile: RecipeProfile | null | undefined;
  onChange: (next: RecipeProfile) => void;
  /**
   * The AI's estimate for the recipe as typed now, with the basis of what it was asked (profileBasis), or null when
   * there is nothing to rate. It is merged over what the person set by hand while the AI worked. Absent: no AI button.
   */
  estimate?: () => Promise<{ ai: AiProfile; basis: string } | null>;
  online?: boolean;
}) {
  const p = profile ?? EMPTY_PROFILE;
  // The profile as it is when the answer arrives, not when it was asked (the person may edit meanwhile).
  const latest = useRef(profile);
  useEffect(() => {
    latest.current = profile;
  });
  const [resetNote, setResetNote] = useState<string | null>(null);
  const setField = <K extends ProfileField>(key: K, value: RecipeProfile[K]) => {
    setResetNote(null);
    onChange(setProfileField(profile, key, value));
  };
  const toggle = <T extends string>(key: 'allergens' | 'equipment', order: readonly T[], current: readonly T[], item: T) => {
    const next = current.includes(item) ? current.filter((x) => x !== item) : order.filter((x) => current.includes(x) || x === item);
    setResetNote(null);
    onChange(setProfileField(profile, key, next as RecipeProfile[typeof key]));
  };
  // "חזרה לערך של ה-AI": the field is no longer a hand-set one. The AI's own answer is not kept apart, so the value
  // stays until the next estimate (the button above, or a recompute on the recipe page) sets it.
  const resetField = (key: ProfileField) => {
    const next = clearManualField(profile, key);
    if (!next || next === profile) return;
    setResetNote(`${PROFILE_FIELD_LABELS[key]}: חזרתם לערך של ה-AI. הערך יחושב מחדש בעדכון הבא של המדדים, ועד אז נשאר כמו שהוא.`);
    onChange(next);
  };
  const waitId = useId();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'error' | 'ok'; text: string } | null>(null);
  const running = useRef(false);

  async function runEstimate() {
    if (!estimate || running.current || !online) return;
    running.current = true;
    setBusy(true);
    setMessage(null);
    setResetNote(null);
    try {
      const next = await estimate();
      if (next === null) setMessage({ tone: 'error', text: 'אין במתכון רכיבים או שלבים עם טקסט, אז אין ממה לחשב מדדים.' });
      else {
        onChange(mergeAiProfile(latest.current, next.ai, next.basis));
        setMessage({ tone: 'ok', text: 'המדדים חושבו. הם יישמרו כשתשמרו את המתכון. שדות שעדכנתם ידנית נשארו כמו שהם.' });
      }
    } catch (e) {
      setMessage({ tone: 'error', text: nutritionErrorMessage(e) });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="ratings-h" id="ratings-section" data-testid="profile-editor" className="flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5">
      <h2 id="ratings-h" className="text-2xl font-bold">
        מדדים
      </h2>
      <p className="text-ink-muted">קושי, זמן המתנה, אלרגנים וציוד. אפשר לתקן כל ערך. ערך שתקנו לא יידרס בחישוב חוזר של ה-AI.</p>
      {estimate && (
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          <Button data-testid="profile-estimate" disabled={busy || !online} onClick={() => void runEstimate()}>
            <RefreshCw aria-hidden="true" className={`size-5 shrink-0 ${busy ? 'animate-spin motion-reduce:animate-none' : ''}`} />
            {busy ? 'מחשבים…' : 'חישוב מדדים ב-AI'}
          </Button>
          {!online && <p className="text-sm text-ink-muted">אין חיבור לרשת. חישוב מדדים צריך חיבור.</p>}
          {message && (
            <p role={message.tone === 'error' ? 'alert' : 'status'} data-testid="profile-estimate-message" className={`rounded-lg px-2.5 py-1.5 text-sm font-semibold text-ink ${message.tone === 'error' ? 'bg-danger-soft' : 'bg-sunken'}`}>
              {message.text}
            </p>
          )}
        </div>
      )}
      {resetNote && (
        <p role="status" data-testid="profile-reset-message" className="rounded-lg bg-sunken px-2.5 py-1.5 text-sm font-semibold text-ink">
          {resetNote}
        </p>
      )}
      <div className="grid min-w-0 gap-4 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <SelectField
            label={PROFILE_FIELD_LABELS.difficulty}
            value={p.difficulty === null ? UNKNOWN : String(p.difficulty)}
            onChange={(e) => setField('difficulty', e.target.value === UNKNOWN ? null : (Number(e.target.value) as Difficulty))}
          >
            <option value={UNKNOWN}>לא ידוע</option>
            {DIFFICULTY_LEVELS.map((d) => (
              <option key={d} value={d}>
                {`${DIFFICULTY_LABELS[d].label} (${DIFFICULTY_LABELS[d].hint})`}
              </option>
            ))}
          </SelectField>
          <ManualMark profile={p} field="difficulty" onReset={resetField} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <SelectField label={PROFILE_FIELD_LABELS.spice} value={p.spice === null ? UNKNOWN : String(p.spice)} onChange={(e) => setField('spice', e.target.value === UNKNOWN ? null : (Number(e.target.value) as Spice))}>
            <option value={UNKNOWN}>לא ידוע</option>
            {SPICE_LEVELS.map((s) => (
              <option key={s} value={s}>
                {SPICE_LABELS[s]}
              </option>
            ))}
          </SelectField>
          <ManualMark profile={p} field="spice" onReset={resetField} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={waitId} className="text-base font-semibold">
            {PROFILE_FIELD_LABELS.waitMin} (בדקות)
          </label>
          <input
            id={waitId}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={p.waitMin === null ? '' : String(p.waitMin)}
            placeholder="למשל 120 להתפחה או הקפאה"
            aria-describedby={`${waitId}-hint`}
            onChange={(e) => {
              const t = e.target.value.trim();
              if (t === '') setField('waitMin', null);
              else if (/^\d{1,6}$/.test(t)) setField('waitMin', Math.min(PROFILE_LIMITS.waitMin, Number(t)));
            }}
            className="min-h-11 w-full min-w-0 rounded-xl border border-line bg-surface px-3 text-base text-ink placeholder:text-ink-muted"
          />
          <p id={`${waitId}-hint`} className="text-sm text-ink-muted">
            זמן שבו לא עובדים: השריה, התפחה, קירור. לא כולל הכנה ובישול.
          </p>
          <ManualMark profile={p} field="waitMin" onReset={resetField} />
        </div>
        <fieldset className="flex min-w-0 flex-col gap-1">
          <legend className="mb-1 text-base font-semibold">התאמות</legend>
          {(
            [
              ['kidsCanHelp', PROFILE_FIELD_LABELS.kidsCanHelp],
              ['freezable', PROFILE_FIELD_LABELS.freezable],
            ] as const
          ).map(([k, text]) => (
            <div key={k} className="flex min-w-0 flex-col">
              <label className="flex min-h-11 min-w-0 items-center gap-3">
                <input type="checkbox" checked={p[k] === true} onChange={(e) => setField(k, e.target.checked)} className="size-5 shrink-0 accent-accent" />
                <span className="min-w-0">{text}</span>
              </label>
              <ManualMark profile={p} field={k} onReset={resetField} />
            </div>
          ))}
        </fieldset>
      </div>
      <fieldset className="min-w-0">
        <legend className="mb-2 text-base font-semibold">{PROFILE_FIELD_LABELS.allergens}</legend>
        <div className="flex min-w-0 flex-wrap gap-2" data-testid="profile-allergens">
          {ALLERGENS.map((a: Allergen) => (
            <ToggleChip key={a} pressed={p.allergens.includes(a)} onClick={() => toggle('allergens', ALLERGENS, p.allergens, a)}>
              {ALLERGEN_LABELS[a]}
            </ToggleChip>
          ))}
        </div>
        <ManualMark profile={p} field="allergens" onReset={resetField} />
        <p className="mt-1.5 text-sm text-ink-muted">ה-AI עלול לטעות. בדקו אלרגנים בעצמכם, גם כשהרשימה ריקה.</p>
      </fieldset>
      <fieldset className="min-w-0">
        <legend className="mb-2 text-base font-semibold">{PROFILE_FIELD_LABELS.equipment}</legend>
        <div className="flex min-w-0 flex-wrap gap-2" data-testid="profile-equipment">
          {EQUIPMENT.map((q: Equipment) => (
            <ToggleChip key={q} pressed={p.equipment.includes(q)} onClick={() => toggle('equipment', EQUIPMENT, p.equipment, q)}>
              {EQUIPMENT_LABELS[q]}
            </ToggleChip>
          ))}
        </div>
        <ManualMark profile={p} field="equipment" onReset={resetField} />
      </fieldset>
      {p.clarity && (
        <p data-testid="profile-clarity" className="text-sm text-ink-muted">
          {PROFILE_FIELD_LABELS.clarity}: <bdi className="font-semibold text-ink">{p.clarity.score}/5</bdi> ({CLARITY_LABELS[p.clarity.score]}). נקבע ע״י ה-AI, ומתעדכן בחישוב מדדים.
        </p>
      )}
    </section>
  );
}
