import type { User } from 'firebase/auth';
import { ArrowDown, ArrowRight, ArrowUp, ClipboardPaste, Flame, GripVertical, Leaf, Mic, MicOff, Plus, RotateCcw, Sparkles, Trash2, TriangleAlert, Wand2 } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { advise, adviseErrorMessage } from '../advisor/api';
import { dataErrorMessage } from '../auth/errors';
import { useSuppressBottomNav } from '../components/suppressBottomNav';
import { Button, Notice, SelectField, TextArea, TextField, ToggleChip } from '../components/ui';
import { requestMicrophonePermission, voiceErrorMessage } from '../cook/voice';
import { KASHRUT_WARNING_TEXT, kashrutWarnings, suggestDiet } from '../model/diet';
import { LIST_LABELS, findBySystemKey, type ListId, type OptionItem } from '../model/options';
import { idToken, photoConfig } from '../images/config';
import { PhotoField } from '../images/PhotoField';
import { destroyImage } from '../images/upload';
import { EMPTY_CONTENT, KASHRUT, KASHRUT_LABELS, LIMITS, MAX_SCANS, PASSOVER, PASSOVER_LABELS, contentOf, imageIdsOf, newId, type Recipe } from '../model/recipe';
import { RecipeValidationError, prepareContent } from '../model/recipeSchema';
import { NO_RECIPE_IN_PHOTO, type AdaptRecipe } from '../model/adviseSchema';
import { AssistantPhotos } from '../advisor/AssistantPhotos';
import { assistantRequestFields, onAssistantPaste, useAssistantPhotos } from '../advisor/photoAttachments';
import { useOnline } from '../pwa/online';
import { labelOf, type OptionLists } from '../options/hooks';
import { showToast, toastEpoch } from '../components/toastStore';
import { auth } from '../firebase/app';
import { confirmedRecipe, createRecipe, fetchServerContent, newRecipeId, recipeInLocalCache, saveRecipeWithRatings, startCreateRecipe, type ImportedSource } from '../recipes/api';
import { freshProfileBasis, ratingsVersionsAdded } from '../recipes/ratings';
import { buildProfileRequest, requestProfile } from '../recipes/profileRecompute';
import { ProfileEditorSection } from '../recipes/ProfileEditorSection';
import { profileBasis } from '../model/profile';
import { discardOfferedDraft } from '../recipes/draftPhotos';
import { decideDraft, draftDiffersFrom, pickPendingOffer } from '../recipes/draftStartup';
import { CreateNotConfirmedError, CreateRefusedError, abandonedSaveMessage, afterServerWait, awaitsServerTimes, settledRecipe, startSave } from '../recipes/saveOrchestrator';
import { importOptionsOf, toDraft, type Suggestion } from '../import/draft';
import { safetyHints } from '../import/safety';
import { mergeScanIds, type ScanSlot, type ScanUploads } from '../import/scanUploads';
import { CoverCard } from '../import/CoverCard';
import type { CoverSnapshot, CoverUpload } from '../import/coverUpload';
import { AI_NOTICE, COOKING_SAFETY_NOTICE, NOT_ADVICE_NOTICE } from '../legal/content';
import type { RecipeContent } from '../model/recipe';
import { clearDraft, clearDraftIf, formFingerprint, listPendingDrafts, loadDraft, pendingDraftSlot, saveDraft, type EditorDraft } from '../recipes/editorDraft';
import { pruneEditorDrafts } from '../recipes/editorDraftKey';
import { MAX_TEXT_CHARS, parseIngredientLines } from '../recipes/parseIngredientLines';
import { KashrutNotes } from '../recipes/KashrutNotes';
import {
  appendParsedItems,
  autoKashrut,
  fromForm,
  ingredientCount,
  ingredientNames,
  meatItemsOf,
  move,
  moveItemToGroup,
  newGroup,
  newItem,
  newStep,
  reconcileContentNutrition,
  toForm,
  toggleDiet,
  type FieldError,
  type FormGroup,
  type FormItem,
  type RecipeForm,
} from '../recipes/editorForm';
import { forceNavigate, setNavigationGuard } from '../router';

const TAG_FIELDS: { list: Exclude<ListId, 'unit' | 'diet'>; field: 'courseIds' | 'mainIngredientIds' | 'cuisineIds' | 'occasionIds' }[] = [
  { list: 'course', field: 'courseIds' },
  { list: 'mainIngredient', field: 'mainIngredientIds' },
  { list: 'cuisine', field: 'cuisineIds' },
  { list: 'occasion', field: 'occasionIds' },
];

const SUGGESTION_FIELD = {
  diet: 'dietIds',
  occasion: 'occasionIds',
  course: 'courseIds',
  cuisine: 'cuisineIds',
  mainIngredient: 'mainIngredientIds',
} as const;

const UNSURE_DETAILS = [
  ['servings', 'מנות'],
  ['prepMin', 'זמן הכנה'],
  ['cookMin', 'זמן בישול'],
  ['kashrut', 'כשרות'],
] as const;

/** Active items, plus archived ones that this recipe already uses (so they stay visible). */
const choices = (items: readonly OptionItem[], selected: readonly string[]) => items.filter((i) => !i.archived || selected.includes(i.id));

function IconButton({ label, onClick, disabled, children }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-grid size-11 shrink-0 place-items-center rounded-full border border-line bg-surface text-ink hover:border-accent disabled:opacity-40"
    >
      {children}
    </button>
  );
}

function Section({ title, children, id }: { title: string; children: ReactNode; id?: string }) {
  const h = useId();
  return (
    <section aria-labelledby={h} id={id} className="flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-surface p-4 shadow-card sm:p-5">
      <h2 id={h} className="text-2xl font-bold">
        {title}
      </h2>
      {children}
    </section>
  );
}

/** An AI-imported field the person should check (PLAN.md §4 item 8): shown as text, never colour alone. */
function Unsure({ show }: { show: boolean | undefined }) {
  if (!show) return null;
  return (
    <span data-testid="uncertain-badge" className="inline-flex w-fit items-center gap-1 rounded-full border border-accent bg-sunken px-2 py-0.5 text-sm font-semibold text-accent-strong">
      <TriangleAlert aria-hidden="true" className="size-4 shrink-0" />
      לבדוק
    </span>
  );
}

/** The source wording of a translated line, as plain text. */
function Original({ text }: { text: string | undefined }) {
  if (!text) return null;
  return (
    <p className="text-sm break-words text-ink-muted">
      במקור: <bdi dir="auto">{text}</bdi>
    </p>
  );
}

function IngredientRow({
  item,
  index,
  count,
  groupIdx,
  groups,
  units,
  onChange,
  onMove,
  onMoveToGroup,
  onDragStartItem,
  onRemove,
  onEnter,
  onPasteLines,
  uncertain,
  original,
}: {
  uncertain?: boolean | undefined;
  original?: string | undefined;
  /** UX C1: Enter in a field of this row moves on (the page decides where); it never submits the form. */
  onEnter: (field: 'qty' | 'name' | 'note') => void;
  /** UX C1: text with line breaks pasted into the name field (becomes rows). */
  onPasteLines?: (text: string) => boolean;
  item: FormItem;
  index: number;
  count: number;
  groupIdx: number;
  groups: readonly FormGroup[];
  units: OptionItem[];
  onChange: (i: FormItem) => void;
  onMove: (d: -1 | 1) => void;
  onMoveToGroup?: (targetGroupIdx: number) => void;
  onDragStartItem?: () => void;
  onRemove: () => void;
}) {
  const label = item.name.trim() || `רכיב ${index + 1}`;
  const multiGroup = groups.length > 1;
  // Enter in a text field would submit the form, and a save now leaves the page: it moves on instead (IME composition keeps its Enter).
  const enter = (field: 'qty' | 'name' | 'note') => (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    onEnter(field);
  };
  return (
    <li
      draggable={multiGroup}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        onDragStartItem?.();
      }}
      // A phone: quantity and unit side by side, then the name and the note on a full row each, then the actions.
      // From sm up the fields wrap in one flow (0.12.2): quantity and unit keep their width, the name takes two
      // parts and the note one of what is left, and at a large text size the name and note drop to a second line
      // instead of shrinking. The actions always have the last line to themselves, so they cannot take the fields' room.
      className={`grid min-w-0 grid-cols-2 gap-2 border-b border-line pb-3 last:border-b-0 sm:flex sm:flex-wrap ${uncertain ? 'rounded-xl border-s-4 border-s-accent ps-2' : ''}`}
      data-testid="ingredient-row"
      data-uncertain={uncertain ? 'true' : undefined}
    >
      {(uncertain || original) && (
        <div className="col-span-2 flex min-w-0 flex-col gap-1 sm:basis-full">
          <Unsure show={uncertain} />
          <Original text={original} />
        </div>
      )}
      <div className="flex min-w-0 flex-col gap-1 sm:w-22 sm:shrink-0">
        <label htmlFor={`qty-${item.id}`} className="text-sm font-semibold">
          כמות
        </label>
        <input
          id={`qty-${item.id}`}
          inputMode="decimal"
          enterKeyHint="next"
          dir="ltr"
          value={item.qtyText}
          maxLength={12}
          onChange={(e) => onChange({ ...item, qtyText: e.target.value })}
          onKeyDown={enter('qty')}
          className="min-h-11 w-full min-w-0 rounded-xl border border-line bg-surface px-3 text-base text-ink"
        />
      </div>
      <div className="flex min-w-0 flex-col gap-1 sm:w-32 sm:shrink-0">
        <label htmlFor={`unit-${item.id}`} className="text-sm font-semibold">
          יחידה
        </label>
        <select
          id={`unit-${item.id}`}
          value={item.unitId ?? ''}
          onChange={(e) => onChange({ ...item, unitId: e.target.value || null })}
          className="min-h-11 w-full min-w-0 rounded-xl border border-line bg-surface px-2 text-base text-ink"
        >
          <option value="">—</option>
          {units.map((u) => (
            <option key={u.id} value={u.id}>
              {u.label}
            </option>
          ))}
        </select>
      </div>
      <div className="col-span-2 flex min-w-0 flex-col gap-1 sm:min-w-40 sm:flex-[2_1_10rem]">
        <label htmlFor={`name-${item.id}`} className="text-sm font-semibold">
          רכיב
        </label>
        <input
          id={`name-${item.id}`}
          value={item.name}
          maxLength={LIMITS.ingredientName}
          enterKeyHint="next"
          onChange={(e) => onChange({ ...item, name: e.target.value })}
          onKeyDown={enter('name')}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text').slice(0, MAX_TEXT_CHARS);
            // Only text with a line break, and only when it holds at least one ingredient.
            if (onPasteLines && /[\r\n]/.test(text.trim()) && onPasteLines(text)) e.preventDefault();
          }}
          className="min-h-11 w-full min-w-0 rounded-xl border border-line bg-surface px-3 text-base text-ink"
        />
      </div>
      <div className="col-span-2 flex min-w-0 flex-col gap-1 sm:min-w-28 sm:flex-[1_1_7rem]">
        <label htmlFor={`note-${item.id}`} className="text-sm font-semibold">
          הערה
        </label>
        <input
          id={`note-${item.id}`}
          value={item.note}
          maxLength={LIMITS.ingredientNote}
          onChange={(e) => onChange({ ...item, note: e.target.value })}
          enterKeyHint="next"
          onKeyDown={enter('note')}
          className="min-h-11 w-full min-w-0 rounded-xl border border-line bg-surface px-3 text-base text-ink"
        />
      </div>
      <div className="col-span-2 flex flex-wrap items-end justify-end gap-1.5 sm:basis-full">
        <ToggleChip pressed={item.optional === true} onClick={() => onChange({ ...item, optional: !item.optional })}>
          אופציונלי
        </ToggleChip>
        {multiGroup && onMoveToGroup && (
          <select
            aria-label={`העברה לקבוצה: ${label}`}
            value={groupIdx}
            onChange={(e) => onMoveToGroup(Number(e.target.value))}
            className="min-h-11 rounded-xl border border-line bg-surface px-2 text-sm text-ink"
            data-testid="move-to-group-select"
          >
            {groups.map((grp, gi) => (
              <option key={grp.id} value={gi}>
                {grp.title.trim() || `קבוצה ${gi + 1}`}
              </option>
            ))}
          </select>
        )}
        {multiGroup && (
          <span
            aria-hidden="true"
            title="גרירה לקבוצה אחרת"
            className="inline-grid size-11 shrink-0 cursor-grab place-items-center rounded-full border border-line bg-sunken text-ink-muted"
          >
            <GripVertical className="size-4" />
          </span>
        )}
        <IconButton label={`הזזה למעלה: ${label}`} disabled={index === 0} onClick={() => onMove(-1)}>
          <ArrowUp aria-hidden="true" className="size-5" />
        </IconButton>
        <IconButton label={`הזזה למטה: ${label}`} disabled={index === count - 1} onClick={() => onMove(1)}>
          <ArrowDown aria-hidden="true" className="size-5" />
        </IconButton>
        <IconButton label={`הסרת רכיב: ${label}`} onClick={onRemove}>
          <Trash2 aria-hidden="true" className="size-5" />
        </IconButton>
      </div>
    </li>
  );
}

/** Phase 8a item 3: AI output may err; temperatures and allergens are named so they get checked. */
function AiReviewNotice({ content, notAdvice }: { content: RecipeContent; notAdvice: boolean }) {
  const hints = safetyHints(content);
  return (
    <div role="note" className="flex min-w-0 flex-col gap-1 rounded-xl border border-line bg-sunken px-4 py-3" data-testid="ai-notice">
      <p className="font-semibold">{AI_NOTICE}</p>
      <p>{COOKING_SAFETY_NOTICE}</p>
      {hints.temperatures.length > 0 && <p data-testid="ai-notice-temperatures">טמפרטורות במתכון: {hints.temperatures.join(', ')}. כדאי לוודא אותן מול המקור.</p>}
      {hints.allergens.length > 0 && <p data-testid="ai-notice-allergens">אלרגנים אפשריים: {hints.allergens.join(', ')}.</p>}
      {notAdvice && <p>{NOT_ADVICE_NOTICE}</p>}
    </div>
  );
}

/** The clock, read here so handlers are not "impure" to the lint rules (draft time stamps). */
const nowMs = () => Date.now();

/** What the editor reads when there are no scan uploads (every editor but an import review). */
const NO_SCAN_SLOTS: ScanSlot[] = [];
const NO_SCAN_STORE = { subscribe: () => () => {}, getSnapshot: () => NO_SCAN_SLOTS };
/** ... and when the import has no main photo to offer. */
const NO_COVER: CoverSnapshot = { status: 'idle', source: 'url', previewUrl: null, progress: 0, id: null, included: true };
const NO_COVER_STORE = { subscribe: () => () => {}, getSnapshot: () => NO_COVER };

export interface EditorProps {
  user: User;
  familyId: string;
  options: OptionLists;
  /** The live saved recipe (null for a new one). */
  live: Recipe | null;
  /** AI import (Phase 5): a draft to review. Nothing is saved until the person approves it. */
  draft?: DraftReview;
  /** A new recipe opened from the error bar of a save that failed (`#/recipe/new?d=<id>`): the draft of that save is offered. */
  draftId?: string;
  /** Every recipe the book has loaded: "מחיקת הטיוטה" never destroys a photo any of them uses. */
  knownRecipes?: readonly Recipe[];
}

export interface DraftReview {
  content: RecipeContent;
  /** Where an import came from; undefined = typed by hand (the advisor's versions). */
  source?: ImportedSource;
  /** Phase 6: saved as a new version of this recipe (the original is never overwritten). */
  parentRecipeId?: string;
  uncertain: ReadonlySet<string>;
  originals: Record<string, string>;
  titleOriginal: string;
  /** Set when a meat ingredient turned the AI's parve or empty kashrut into meat (`toDraft`): the note "סומן בשרי כי יש: …" shows. */
  kashrutNote?: string | null;
  suggestions: Suggestion[];
  heading: string;
  /** Phase 8a: an adapted recipe (vegan, less sugar…) also says it isn't nutritional or medical advice. */
  notAdvice?: boolean;
  discardLabel: string;
  /**
   * UX D1: the original photos of an import, still uploading beside the review. Finished ones join the
   * recipe's scans at their page position; a failed one can be retried; "אישור ושמירה" waits for the ones in flight.
   */
  scanUploads?: ScanUploads | null;
  /**
   * IMPORT_PLAN G4/G5: the main photo the import found for this recipe (a link's photo, a crop of a scan,
   * a video frame). It shows as the card "תמונה ראשית" with a local preview; it is uploaded when "אישור ושמירה" is
   * pressed with the box ticked (`uploadNow`), and the save waits for that upload.
   */
  cover?: CoverUpload | null;
  /** After the approved save (instead of opening the recipe): the review goes on. */
  onSaved: (recipeId: string) => void;
  onDiscard: () => void;
}

export function RecipeEditorPage({ user, familyId, options, live, draft, draftId, knownRecipes }: EditorProps) {
  // Its sticky save bar owns the bottom edge (also when the advisor shows it inline).
  useSuppressBottomNav();
  const [initial] = useState<RecipeForm>(() => toForm(draft ? draft.content : live ? contentOf(live) : EMPTY_CONTENT));
  /** A draft is unsaved from the start, until approved. */
  const [approved, setApproved] = useState(false);
  const [form, setForm] = useState<RecipeForm>(initial);
  const [saved, setSaved] = useState<RecipeForm>(initial);
  // Kashrut follows the ingredients (see autoKashrut): the meat rows the recipe opened with are accounted for (an old
  // recipe is never switched just by opening it; an import review already had its kashrut fixed by `toDraft`).
  const [meatSeen, setMeatSeen] = useState<ReadonlySet<string>>(() => new Set(meatItemsOf(initial.groups).map((i) => i.id)));
  /** The rows whose meat switched the field to "בשרי" (the note names them); emptied when the person picks a kashrut themselves. */
  const [autoMarked, setAutoMarked] = useState<readonly string[]>(() => (draft?.kashrutNote ? meatItemsOf(initial.groups).map((i) => i.id) : []));
  const autoRule = autoKashrut(form.kashrut, form.groups, meatSeen);
  if (autoRule) {
    // "Adjust state during render", like the scans below: a new meat row on a parve or empty recipe makes it meat.
    setMeatSeen(autoRule.seen);
    if (autoRule.changed) {
      setForm((f) => ({ ...f, kashrut: autoRule.kashrut }));
      setAutoMarked(autoRule.markedIds);
    }
  }
  const [baseVersion, setBaseVersion] = useState(live?.version ?? 0);
  // UX D1: the scans of an import review upload beside the review. Each finished one joins the form's list at
  // its page position, once (a page the person removes stays removed); "adjust state during render".
  const scanStore = draft?.scanUploads ?? NO_SCAN_STORE;
  const scanSlots = useSyncExternalStore(scanStore.subscribe, scanStore.getSnapshot);
  const [appliedScans, setAppliedScans] = useState<ReadonlySet<number>>(() => new Set());
  if (scanSlots.some((s) => s.status === 'done' && !appliedScans.has(s.index))) {
    setAppliedScans(mergeScanIds(form.originalScanIds, scanSlots, appliedScans).applied);
    setForm((f) => ({ ...f, originalScanIds: mergeScanIds(f.originalScanIds, scanSlots, appliedScans).ids }));
  }
  const scansUploading = scanSlots.filter((s) => s.status === 'uploading').length;
  const scansFailed = scanSlots.filter((s) => s.status === 'failed');
  // IMPORT_PLAN G4/G5: the main photo the import found is a local preview until the save uploads it (final review M3).
  // Its id joins the form once it is up and wanted (after a failed save's retry; the save itself passes it on directly),
  // unless the person already chose a photo of their own, and leaves it when the box is unticked or "הסרה" is pressed
  // ("adjust state during render", like the scans above).
  const coverStore = draft?.cover ?? NO_COVER_STORE;
  const cover = useSyncExternalStore(coverStore.subscribe, coverStore.getSnapshot);
  const wantedCoverId = cover.status === 'done' ? cover.id : null;
  const [appliedCoverId, setAppliedCoverId] = useState<string | null>(null);
  if (wantedCoverId !== appliedCoverId) {
    setAppliedCoverId(wantedCoverId);
    setForm((f) => {
      if (wantedCoverId && f.coverImageId === null) return { ...f, coverImageId: wantedCoverId };
      if (!wantedCoverId && appliedCoverId && f.coverImageId === appliedCoverId) return { ...f, coverImageId: null };
      return f;
    });
  }
  /** The save waits while the picture is being got or sent; a failed upload waits for "ניסיון חוזר" or "שמירה בלי תמונה". */
  const coverWaiting = draft?.cover ? draft.cover.isWaiting() : false;
  const coverFailed = Boolean(draft?.cover) && cover.status === 'failed';
  /** The card, not the editor's own photo field, chooses the cover while the import's picture is wanted. */
  const coverFromImport = Boolean(draft?.cover) && ['loading', 'ready', 'uploading', 'done', 'failed'].includes(cover.status) && cover.included;
  // UX C2: a draft of this recipe left on the device by an earlier visit (killed tab, lost battery).
  // It is offered, never applied silently. An import review (`draft` prop) is not autosaved: nothing
  // of it is a recipe yet, and a new recipe's own draft must not be mixed up with it.
  const draftsOn = draft === undefined;
  // Where this editor's own draft lives (see editorDraft.ts): the recipe's id; a new recipe's shared key (null);
  // or, when the editor was opened from the error bar of a failed save (`?d=`), that save's own key.
  const [ownSlot] = useState<string | null>(() => {
    if (live) return live.id;
    return draftsOn && draftId && loadDraft(user.uid, familyId, pendingDraftSlot(draftId)) ? pendingDraftSlot(draftId) : null;
  });
  /** The key the autosave, "discard" and the save use now. It moves only when "המשך מהטיוטה" takes over a failed save's draft. */
  const slot = useRef<string | null>(ownSlot);
  /** The key of the draft the banner offers. */
  const offeredSlot = useRef<string | null>(ownSlot);
  // The first look is synchronous (no banner flashes for a draft that says what the recipe says); a
  // new recipe's draft that carries the id it was saved under waits for the check in the effect below.
  const [offered, setOffered] = useState<EditorDraft | null>(() => {
    if (!draftsOn) return null;
    const found = loadDraft(user.uid, familyId, ownSlot);
    if (!found || found.pendingId) return null;
    return draftDiffersFrom(found, live ? contentOf(live) : null) ? found : null;
  });
  /** The person answered the banner (or started over): a late answer of the startup check must not undo it. */
  const answered = useRef(false);
  /** "Leave without saving" was chosen: nothing may write the draft again on the way out. */
  const discarded = useRef(false);
  /** True once a draft in storage is this editor's own (written by it, or taken over with "המשך מהטיוטה"). */
  const ownsDraft = useRef(false);
  /** A save has started (UX C3): the draft stays exactly as it was until the server answers, the autosave leaves it alone. */
  const submitted = useRef(false);
  /** False once the editor is gone (a save that waited for the server must not write or navigate then). */
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [errors, setErrors] = useState<FieldError[]>([]);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  /** Photos uploaded during this edit (destroyed if they end up unused). */
  const [uploaded, setUploaded] = useState<string[]>([]);
  const addUploaded = (id: string) => setUploaded((u) => [...u, id]);

  function destroyUnused(candidates: string[], keep: string[]) {
    if (!photoConfig) return;
    const cfg = photoConfig;
    const keepSet = new Set(keep);
    for (const id of new Set(candidates)) {
      if (!keepSet.has(id)) {
        // When the shared-photo check fails (even loading it), the photo is kept: another book may show it.
        void import('../transfers/directCopy')
          .then(({ mayDestroyAfterRelease }) =>
            import('../firebase/db').then(({ db }) => mayDestroyAfterRelease(db, id, familyId, live?.id)),
          )
          .catch(() => false)
          .then((shouldDestroy) => {
            if (shouldDestroy) {
              const ownerFamilyId = id.startsWith('families/') ? (id.split('/')[1] || familyId) : familyId;
              return destroyImage(cfg.workerUrl, idToken, ownerFamilyId, id);
            }
          })
          .catch(() => {});
      }
    }
  }
  // The version our own save is writing, so its local echo isn't mistaken for someone else's edit.
  const [pendingVersion, setPendingVersion] = useState<number | null>(null);
  const summaryRef = useRef<HTMLDivElement>(null);
  const dragItemRef = useRef<{ groupIdx: number; itemIdx: number } | null>(null);
  const [dragOverGroupIdx, setDragOverGroupIdx] = useState<number | null>(null);
  // UX C1: the "paste a list" box (one group at a time) and the undo of the last paste.
  const [pasteGroupId, setPasteGroupId] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [pasteMsg, setPasteMsg] = useState<string | null>(null);
  const [pasteUndo, setPasteUndo] = useState<{ before: RecipeForm; after: RecipeForm; groupId: string; added: number; dropped: number } | null>(null);

  // Free-form AI assistant inside the editor (Item 7)
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [aiUndoForm, setAiUndoForm] = useState<RecipeForm | null>(null);
  // Batch 2 item 2: photos of the recipe for the assistant (sent with the next run only).
  const aiPhotos = useAssistantPhotos();
  const online = useOnline();
  const [dictating, setDictating] = useState(false);
  const [dictateLang, setDictateLang] = useState<'he-IL' | 'en-US'>('he-IL');
  const dictationRecRef = useRef<{ stop(): void } | null>(null);

  useEffect(() => {
    return () => {
      dictationRecRef.current?.stop();
    };
  }, []);

  async function toggleDictation() {
    setAiError(null);
    if (dictating) {
      dictationRecRef.current?.stop();
      dictationRecRef.current = null;
      setDictating(false);
      return;
    }
    const perm = await requestMicrophonePermission();
    if (perm === 'denied') {
      setAiError(voiceErrorMessage('not-allowed'));
      return;
    }
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: ((e: { resultIndex?: number; results: ArrayLike<{ isFinal?: boolean; 0?: { transcript: string } }> }) => void) | null;
        onerror: ((e: { error: string }) => void) | null;
        onend: (() => void) | null;
        start(): void;
        stop(): void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: ((e: { resultIndex?: number; results: ArrayLike<{ isFinal?: boolean; 0?: { transcript: string } }> }) => void) | null;
        onerror: ((e: { error: string }) => void) | null;
        onend: (() => void) | null;
        start(): void;
        stop(): void;
      };
    };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) {
      setAiError(voiceErrorMessage('unsupported'));
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = dictateLang;
      rec.continuous = true;
      rec.interimResults = false;
      rec.onresult = (e) => {
        const from = typeof e.resultIndex === 'number' ? e.resultIndex : 0;
        const chunks: string[] = [];
        for (let i = from; i < e.results.length; i++) {
          const r = e.results[i];
          if (!r || r.isFinal === false) continue;
          const t = r[0]?.transcript?.trim();
          if (t) chunks.push(t);
        }
        if (chunks.length > 0) {
          setAiPrompt((prev) => (prev.trim() ? `${prev.trim()} ${chunks.join(' ')}` : chunks.join(' ')));
        }
      };
      rec.onerror = (e) => {
        if (e.error && e.error !== 'no-speech' && e.error !== 'aborted') {
          setAiError(voiceErrorMessage(e.error));
        }
      };
      rec.onend = () => {
        dictationRecRef.current = null;
        setDictating(false);
      };
      dictationRecRef.current = rec;
      setDictating(true);
      rec.start();
    } catch {
      setDictating(false);
      setAiError(voiceErrorMessage('unstable'));
    }
  }

  async function runAiEditorAssistant() {
    setAiError(null);
    setAiSummary(null);
    if (!photoConfig) {
      setAiError('שירות ה-AI אינו מוגדר בסביבה זו.');
      return;
    }
    const asked = assistantRequestFields(aiPrompt, aiPhotos.photos);
    if (!asked) {
      setAiError('כתבו או הכתיבו מה תרצו שהעוזר יבצע (למשל: הוספת הוראות הכנה מתוך טקסט באנגלית), או צרפו תמונה של המתכון.');
      return;
    }
    if (aiPhotos.busy) {
      setAiError('התמונה עדיין בהכנה. נסו שוב בעוד רגע.');
      return;
    }
    setAiBusy(true);
    try {
      const labelFor = (id: string) =>
        labelOf(options.course, id) ??
        labelOf(options.mainIngredient, id) ??
        labelOf(options.cuisine, id) ??
        labelOf(options.diet, id) ??
        labelOf(options.occasion, id);
      const unitLabel = (id: string | null) => (id ? (options.unit.find((u) => u.id === id)?.label ?? '') : '');
      const parsedCurrent = fromForm(form).content;
      const adaptRecipe: AdaptRecipe = {
        id: live?.id ?? newId(),
        title: (form.title.trim() || 'מתכון בעריכה').slice(0, LIMITS.title),
        servings: parsedCurrent.servings,
        kashrut: form.kashrut,
        groups: form.groups.map((g) => ({
          title: g.title.trim().slice(0, LIMITS.groupTitle),
          items: g.items
            .filter((i) => i.name.trim())
            .map((i) => {
              const num = Number(i.qtyText.trim());
              return {
                qty: Number.isFinite(num) && num > 0 ? Math.min(num, LIMITS.qty) : null,
                unitId: i.unitId,
                unit: unitLabel(i.unitId).slice(0, 30),
                name: i.name.trim().slice(0, LIMITS.ingredientName),
                note: i.note.trim().slice(0, LIMITS.ingredientNote),
              };
            }),
        })),
        steps: form.steps.map((s) => s.text.trim()).filter(Boolean),
        tags: [...form.courseIds, ...form.mainIngredientIds, ...form.cuisineIds, ...form.dietIds, ...form.occasionIds]
          .map((id) => labelFor(id))
          .filter((x): x is string => Boolean(x))
          .slice(0, 12),
      };

      const res = await advise(
        { workerUrl: photoConfig.workerUrl, getToken: idToken },
        {
          familyId,
          mode: 'adapt',
          adaptation: 'custom',
          missing: '',
          ...asked,
          recipe: adaptRecipe,
          options: importOptionsOf(options),
        },
      );

      // Photos with no recipe in them: the form stays as it was (also on the personal-key path).
      if (asked.images && res.status === 'ok' && !res.recipe) {
        setAiError(NO_RECIPE_IN_PHOTO);
        return;
      }
      if (res.status === 'off_topic' || !res.recipe) {
        setAiError(res.answer || 'העוזר לא הצליח לעדכן את המתכון לפי הבקשה. נסו לנסח אחרת.');
        return;
      }

      const nextDraft = toDraft(res.recipe, options);
      const nextForm = toForm(nextDraft.content);
      setAiUndoForm(form);
      setForm((prev) => ({
        ...prev,
        title: prev.title.trim() || nextForm.title,
        servings: nextForm.servings || prev.servings,
        prepMin: nextForm.prepMin || prev.prepMin,
        cookMin: nextForm.cookMin || prev.cookMin,
        kashrut: nextForm.kashrut ?? prev.kashrut,
        groups: nextForm.groups.some((g) => g.items.some((i) => i.name.trim())) ? nextForm.groups : prev.groups,
        steps: nextForm.steps.some((s) => s.text.trim()) ? nextForm.steps : prev.steps,
      }));
      setAiSummary(res.answer || 'המתכון עודכן בטופס! אפשר לעבור על השדות ולשמור.');
      setAiPrompt('');
      aiPhotos.clear();
    } catch (e) {
      setAiError(adviseErrorMessage(e));
    } finally {
      setAiBusy(false);
    }
  }

  const dirty = (draft !== undefined && !approved) || JSON.stringify(form) !== JSON.stringify(saved);
  // The own save is up to two versions (the full write, then a ratings-only one): any version in between is ours too.
  const conflict = live !== null && live.version !== baseVersion && !(pendingVersion !== null && live.version > baseVersion && live.version <= pendingVersion);
  const backHash = live ? `#/recipe/${live.id}` : '#/';

  // Unsaved-changes guard: in-app navigation (hash) and closing or reloading the tab.
  useEffect(() => {
    if (!dirty) return;
    setNavigationGuard((next) => {
      setLeaveTo(next);
      return false;
    });
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      setNavigationGuard(null);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [dirty]);

  // UX C2: the form goes to the device 800 ms after the last change, and at once when the page is
  // hidden (a tab switch, the phone locking: the last moment before the browser may kill it).
  // Suspended while the banner asks about the older draft: writing now would replace it unasked.
  // `persist` reads the latest values through a ref, so the debounce below and the flush when the
  // editor unmounts (an offline flip, a route change: not "leave without saving") use the same code.
  const latest = useRef({ form, saved, baseVersion, offered });
  useEffect(() => {
    latest.current = { form, saved, baseVersion, offered };
  });
  const persist = () => {
    const { form: f, saved: s, baseVersion: base, offered: asked } = latest.current;
    if (!draftsOn || asked !== null || submitted.current || discarded.current) return;
    // Another person signed in meanwhile (or the session ended): this form is not theirs to keep.
    if (auth.currentUser?.uid !== user.uid) return;
    if (formFingerprint(f) !== formFingerprint(s)) {
      saveDraft(user.uid, familyId, slot.current, f, base, nowMs());
      ownsDraft.current = true;
    } else if (ownsDraft.current) {
      // Changed back to what is saved: nothing left to keep. (A draft this editor didn't write is
      // left alone: it may be a save the server hasn't confirmed yet, see C3.)
      clearDraft(user.uid, familyId, slot.current);
      ownsDraft.current = false;
    }
  };
  const persistRef = useRef(persist);
  useEffect(() => {
    persistRef.current = persist;
  });
  useEffect(() => () => persistRef.current(), []);
  useEffect(() => {
    if (!draftsOn || offered !== null || submitted.current) return;
    const timer = window.setTimeout(() => persistRef.current(), 800);
    const onVisibility = () => {
      if (document.visibilityState !== 'hidden') return;
      window.clearTimeout(timer);
      persistRef.current();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [draftsOn, offered, form, saved, baseVersion]);

  // Once, when the editor opens: housekeeping, then what to do with the draft found on the device.
  useEffect(() => {
    if (!draftsOn) return;
    pruneEditorDrafts(nowMs());
    const found = loadDraft(user.uid, familyId, ownSlot);
    let alive = true;
    const reads = { fetchServer: (id: string) => fetchServerContent(familyId, id), inLocalCache: (id: string) => recipeInLocalCache(familyId, id) };
    void (async () => {
      if (found) {
        const verdict = await decideDraft(found, {
          familyId,
          live: live ? contentOf(live) : null,
          ...(live ? { liveId: live.id } : {}),
          ...reads,
          clear: () => clearDraftIf(user.uid, familyId, ownSlot, found.savedAt),
        });
        if (!alive || answered.current) return;
        setOffered(verdict === 'offer' ? found : null);
        if (verdict === 'offer') return;
      }
      // A new recipe: the saves that started (their drafts have keys of their own). The ones the server has are removed,
      // the ones in flight stay hidden; one the server refused is offered here, in case its error bar was closed.
      if (live) return;
      const pending = listPendingDrafts(user.uid, familyId, nowMs()).filter((p) => p.slot !== ownSlot);
      const stray = await pickPendingOffer(pending, { ...reads, clear: (s, d) => clearDraftIf(user.uid, familyId, s, d.savedAt) });
      if (alive && !answered.current && stray) {
        offeredSlot.current = stray.slot;
        setOffered(stray.draft);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the draft that was there when the editor opened
  }, []);

  /** A whole form put in place (a kept draft, the server's version): its meat rows are as the person left them, never "new". */
  function acknowledgeMeat(next: RecipeForm) {
    setMeatSeen((prev) => new Set([...prev, ...meatItemsOf(next.groups).map((i) => i.id)]));
    setAutoMarked([]);
  }

  function continueFromDraft() {
    if (!offered) return;
    answered.current = true;
    slot.current = offeredSlot.current; // a failed save's draft is continued under its own key
    setForm(offered.form);
    acknowledgeMeat(offered.form);
    // Built on the version the draft started from: if the recipe moved on, the conflict screen below takes over.
    if (live) setBaseVersion(offered.baseVersion);
    ownsDraft.current = true;
    setOffered(null);
    setFocusId('f-title');
  }
  function dropOffered() {
    answered.current = true;
    // L8 + F1: the draft goes only if it is still the one offered (another tab may have moved it on); the photos that old
    // session uploaded go too (best effort), unless any recipe the book has loaded uses them.
    if (offered) {
      const cfg = photoConfig;
      void discardOfferedDraft({
        uid: user.uid,
        familyId,
        slot: offeredSlot.current,
        offered,
        recipes: [...(knownRecipes ?? []), ...(live ? [live] : [])],
        ...(cfg ? { destroy: (id: string) => destroyImage(cfg.workerUrl, idToken, familyId, id) } : {}),
        // A new recipe's draft that carries its save's id: only while the server still has no such recipe.
        serverHas: (id: string) => fetchServerContent(familyId, id).then((c) => c !== null),
      });
    }
    ownsDraft.current = false;
    setOffered(null);
  }

  useEffect(() => {
    if (focusId) document.getElementById(focusId)?.focus();
  }, [focusId]);

  const units = choices(options.unit, form.groups.flatMap((g) => g.items.map((i) => i.unitId ?? '')));
  const veganId = findBySystemKey(options.diet, 'vegan')?.id;
  const vegetarianId = findBySystemKey(options.diet, 'vegetarian')?.id;
  const names = ingredientNames(form);
  const namesKey = names.join('\n');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- namesKey captures names
  const suggestion = useMemo(() => suggestDiet(names), [namesKey]);
  const veganChosen = veganId !== undefined && form.dietIds.includes(veganId);
  const vegetarianChosen = vegetarianId !== undefined && form.dietIds.includes(vegetarianId);
  // The meat rows, by the detector that names them (model/kashrutDetect.ts): its warning sits under the kashrut choice,
  // so the generic "parve/dairy with meat" lines of the dictionary are not repeated under the diet chips.
  const meatItems = meatItemsOf(form.groups);
  const meatNames = [...new Set(meatItems.map((i) => i.name.trim()))];
  const autoNames = [...new Set(meatItems.filter((i) => autoMarked.includes(i.id)).map((i) => i.name.trim()))];
  const warnings = kashrutWarnings(form.kashrut, suggestion, veganChosen).filter(
    (w) => !(meatNames.length > 0 && (w === 'parve-with-meat' || w === 'dairy-with-meat')),
  );
  const ingredientTotal = form.groups.reduce((n, g) => n + g.items.filter((i) => i.name.trim()).length, 0);

  const set = <K extends keyof RecipeForm>(k: K, v: RecipeForm[K]) => setForm((f) => ({ ...f, [k]: v }));
  /** The person chose a kashrut: it stands (the meat rows are already accounted for), and the "סומן בשרי" note goes. */
  const pickKashrut = (k: RecipeForm['kashrut']) => {
    set('kashrut', k);
    setAutoMarked([]);
  };
  // "חישוב מדדים ב-AI" in the ratings section: the recipe as typed now goes to the Worker, and the answer is
  // merged over what a person set by hand (ProfileEditorSection does that when the answer arrives).
  const workerUrl = photoConfig?.workerUrl ?? null;
  const estimateProfile = workerUrl
    ? async () => {
        const { content } = fromForm(form);
        const req = buildProfileRequest(familyId, content, options.unit);
        if (!req) return null;
        const ai = await requestProfile({ workerUrl, getToken: idToken }, req);
        return { ai, basis: profileBasis(content) };
      }
    : undefined;
  const setGroup = (gid: string, fn: (g: FormGroup) => FormGroup) => setForm((f) => ({ ...f, groups: f.groups.map((g) => (g.id === gid ? fn(g) : g)) }));
  const toggleTag = (field: 'courseIds' | 'mainIngredientIds' | 'cuisineIds' | 'occasionIds', id: string) =>
    setForm((f) => ({ ...f, [field]: f[field].includes(id) ? f[field].filter((x) => x !== id) : [...f[field], id] }));

  function addItem(gid: string, focus: 'name' | 'qty' = 'name') {
    const item = newItem();
    setGroup(gid, (g) => ({ ...g, items: [...g.items, item] }));
    setFocusId(`${focus}-${item.id}`);
  }

  // UX C1: a pasted list becomes rows. `replaceItemId` is the blank row the text was pasted into.
  function addParsedLines(gid: string, text: string, replaceItemId?: string): boolean {
    const parsed = parseIngredientLines(text, options.unit, Math.max(0, LIMITS.ingredients - ingredientCount(form.groups)));
    const res = appendParsedItems(form.groups, gid, parsed.groups, replaceItemId);
    if (res.added === 0) {
      // The box (open only for the "paste a list" button) says why; a paste into a name field is left to the browser.
      setPasteMsg(parsed.dropped > 0 ? `אין מקום לעוד רכיבים (עד ${LIMITS.ingredients} במתכון).` : 'לא מצאנו רכיבים בטקסט. אפשר לכתוב שורה לכל רכיב, למשל: 2 כוסות קמח.');
      return false;
    }
    const next = { ...form, groups: res.groups };
    setPasteUndo({ before: form, after: next, groupId: gid, added: res.added, dropped: parsed.dropped });
    setForm(next);
    setPasteMsg(null);
    setPasteGroupId(null);
    setPasteText('');
    if (res.firstItemId) setFocusId(`name-${res.firstItemId}`);
    return true;
  }
  function undoPaste() {
    if (!pasteUndo) return;
    const gid = pasteUndo.groupId;
    setForm(pasteUndo.before);
    setPasteUndo(null);
    // The undo button is gone after this render: focus goes back to the button that started the paste.
    requestAnimationFrame(() => document.getElementById(`paste-btn-${gid}`)?.focus());
  }
  function addGroup() {
    const g = newGroup();
    setForm((f) => ({ ...f, groups: [...f.groups, g] }));
    setFocusId(`group-${g.id}`);
  }
  function addStep() {
    const s = newStep();
    setForm((f) => ({ ...f, steps: [...f.steps, s] }));
    setFocusId(`step-${s.id}`);
  }

  function applySuggestion() {
    setForm((f) => {
      let ids = f.dietIds;
      if (suggestion.vegan === true && veganId && !ids.includes(veganId)) ids = toggleDiet(ids, veganId, { vegan: veganId, vegetarian: vegetarianId });
      if (suggestion.vegetarian === true && vegetarianId && !ids.includes(vegetarianId)) ids = [...ids, vegetarianId];
      return { ...f, dietIds: ids };
    });
  }

  function reloadTheirs() {
    if (!live) return;
    const theirs = toForm(contentOf(live));
    setForm(theirs);
    acknowledgeMeat(theirs);
    setSaved(theirs);
    setBaseVersion(live.version);
  }

  async function submit(ev: FormEvent) {
    // UX D1: photos of an import still on their way: the button is disabled, this is for any other way in.
    // G4/G5: the same for the main photo that is still being got or sent, or whose upload failed.
    if (scansUploading > 0 || coverWaiting || coverFailed) {
      ev.preventDefault();
      return;
    }
    ev.preventDefault();
    setSaveError(null);
    const { content, errors: errs } = fromForm(form);
    setErrors(errs);
    if (errs.length) {
      requestAnimationFrame(() => summaryRef.current?.focus());
      return;
    }
    setBusy(true);
    /** The instant path wrote the form to the device first (what an error message may promise). */
    let draftKept = false;
    /** A new recipe's draft under its own key (written before the save starts; removed if the save could not start). */
    let pendingSlot: string | null = null;
    // L4: a refusal that arrives after a sign-out is not shown to whoever is on the device next.
    const epoch = toastEpoch();
    const tellAbandoned = (reason: string | null) =>
      showToast({
        epoch,
        message: abandonedSaveMessage(reason, draftKept),
        tone: 'error',
        durationMs: null,
        key: `save-failed-${slot.current ?? 'new'}`,
        // An import review has no editor page of its own to go back to.
        ...(draft ? {} : { action: { label: 'חזרה לעריכה', href: live ? `#/recipe/${live.id}/edit` : '#/recipe/new' } }),
      });
    try {
      // M1, M3: the import's cover (a link's photo, a crop, a video frame) leaves the device only now, because they saved
      // with the box ticked. The save waits for it; if it fails the card offers "ניסיון חוזר" and "שמירה בלי תמונה" and
      // nothing is saved yet.
      let toSave = content;
      if (draft?.cover?.needsUploadOnSave()) {
        const coverId = await draft.cover.uploadNow();
        if (coverId === null) {
          setBusy(false);
          return;
        }
        if (content.coverImageId === null) toSave = { ...content, coverImageId: coverId };
      }
      toSave = reconcileContentNutrition(toSave, draft ? draft.content : live ? contentOf(live) : null, options.unit);
      const allowSharedImages = Boolean(live?.source.extractedFrom.includes('family-transfer'));
      const valid = prepareContent(toSave, familyId, allowSharedImages ? { allowSharedImages: true } : undefined); // the shared Zod schema, same limits as the rules
      // Photos replaced or removed in this edit, and uploads that didn't make it in, are unused once
      // the save is through: destroy them (best effort; only after the server has the save, so cancelling never loses one).
      const unusedPhotos = () => destroyUnused(live ? [...imageIdsOf(live), ...uploaded] : uploaded, imageIdsOf(valid));
      if (live && conflict) {
        // "Save my version anyway" after a conflict: build on their version, so the rules accept it.
        // This path stays blocking (UX C3): the person is deciding between two versions and waits for the answer.
        const base = live.version;
        setPendingVersion(base + ratingsVersionsAdded(live.profile, valid));
        await saveRecipeWithRatings(user, familyId, live, valid, base);
        submitted.current = true; // done: nothing may write the draft again while the page goes
        setSaved(form);
        clearDraft(user.uid, familyId, slot.current); // saved: the server has it (UX C2)
        ownsDraft.current = false;
        unusedPhotos();
        forceNavigate(`#/recipe/${live.id}`);
      } else if (draft) {
        // The person approved this draft: only now is anything written (an import review waits for the server: it needs the id).
        // L3: from here the recipe may hold the import's photo. If the person leaves while the write is pending, the photo
        // must not be destroyed; only a definite refusal by the server (the write rejects) gives it back.
        draft.cover?.keep(imageIdsOf(valid));
        let id: string;
        try {
          // The ratings came with the import's AI answer: what is saved counts as what the AI rated (never "out of date" at once).
          id = await createRecipe(user, familyId, freshProfileBasis(valid), draft.source, draft.parentRecipeId);
        } catch (e) {
          draft.cover?.unkeep();
          throw e;
        }
        setSaved(form);
        setApproved(true);
        destroyUnused(uploaded, imageIdsOf(valid));
        // The import's main photo: kept if the recipe holds it, destroyed if the person chose another.
        draft.cover?.finish(imageIdsOf(valid));
        setBusy(false);
        draft.onSaved(id);
      } else {
        // UX C3: instant save. The write starts, the recipe page opens at once (Firestore's local cache
        // already has the new data) and the server's answer is handled in the background.
        const base = baseVersion;
        const where = live ? `#/recipe/${live.id}` : '#/recipe/new';
        // The draft is written now, whatever the autosave's timer says: it is what comes back if the server
        // refuses. A new recipe's id is made first and stored with it, so a later visit can tell that this
        // save went through (and so can't offer the draft again, which would make a duplicate).
        const newId = live ? null : newRecipeId(familyId);
        const savedAt = nowMs();
        // Fable final review M2: a new recipe's draft goes under a key of its own (`new.<id>`), so the next new
        // recipe (the shared `new` key) can't overwrite it, and a refusal offers this one. The old key is cleared
        // once the write has started (`navigate`), and only if this editor wrote it.
        const fromSlot = slot.current;
        const movesDraft = newId !== null && ownsDraft.current;
        const saveSlot = newId ? pendingDraftSlot(newId) : fromSlot;
        const kept = saveDraft(user.uid, familyId, saveSlot, form, base, savedAt, newId ?? undefined);
        if (newId && kept) pendingSlot = saveSlot;
        draftKept = kept;
        ownsDraft.current = true;
        submitted.current = true;
        // CI 43589050351: a recipe created a moment ago whose create the server hasn't confirmed has no
        // createdAt on this device yet; the edit waits for it here ("שומרים…", the draft already kept),
        // then goes the instant way. In the normal case `target` is `live`, with no waiting.
        const target = live && awaitsServerTimes(live) ? await settledRecipe(live, () => confirmedRecipe(familyId, live.id)) : live;
        // Left the editor while it waited: nothing is written then, and (unless it was "leave without
        // saving") an error bar says so, with the way back to the draft (Fable F3).
        const next = afterServerWait({ mounted: mounted.current, discarded: discarded.current });
        if (next !== 'write') {
          if (next === 'tell') tellAbandoned(null);
          return;
        }
        const start = startSave({
          write: () => {
            if (target) {
              setPendingVersion(base + ratingsVersionsAdded(target.profile, valid));
              // A changed profile follows the full save as its own ratings-only write (the rules' budget).
              return saveRecipeWithRatings(user, familyId, target, valid, base);
            }
            return startCreateRecipe(user, familyId, valid, undefined, undefined, undefined, newId ?? undefined).done;
          },
          navigate: () => {
            // The write has started: the form now lives under the save's own key, the editor's old one is free.
            if (movesDraft && kept && saveSlot !== fromSlot) clearDraft(user.uid, familyId, fromSlot);
            setSaved(form);
            forceNavigate(live ? where : `#/recipe/${newId}`);
          },
          confirmed: () => {
            // Only now, and only if it is still this save's draft (a recipe's own key can be written again meanwhile).
            clearDraftIf(user.uid, familyId, saveSlot, savedAt);
            unusedPhotos();
          },
          failed: (e) => {
            const reason = dataErrorMessage(e).replace(/\.$/, '');
            showToast({
              epoch,
              message: `השמירה נכשלה: ${reason}.${kept ? ' הטיוטה נשמרה.' : ''}`,
              tone: 'error',
              durationMs: null,
              key: `save-failed-${saveSlot ?? 'new'}`,
              // A new recipe's way back names the draft of this save, never the draft of whatever is typed next.
              action: { label: 'חזרה לעריכה', href: live ? `${where}/edit` : kept ? `${where}?d=${newId}` : where },
            });
          },
        });
        if (!start.started) throw start.error;
      }
    } catch (e) {
      submitted.current = false;
      setPendingVersion(null);
      // The save never started: the editor stays, and its own draft key keeps the form (no orphan under the save's key).
      // The autosave was held off while `submitted` was set (a save typed within 800 ms had no draft yet): write it now.
      if (pendingSlot) clearDraft(user.uid, familyId, pendingSlot);
      persistRef.current();
      // The editor is gone (it was left while the save waited): its error line can't show, so a bar does.
      const next = afterServerWait({ mounted: mounted.current, discarded: discarded.current });
      if (next !== 'write') {
        if (next === 'tell') tellAbandoned(dataErrorMessage(e).replace(/\.$/, ''));
        return;
      }
      setSaveError(
        e instanceof RecipeValidationError
          ? `יש בטופס ערכים שלא עברו בדיקה (${e.issues.map((i) => i.path.join('.')).join(', ')}).`
          : e instanceof CreateNotConfirmedError
            ? `המתכון עצמו עוד לא הגיע לשרת (החיבור איטי או מנותק), אז השינויים עוד לא נשמרו.${draftKept ? ' הם שמורים בטיוטה במכשיר.' : ''} אפשר לנסות לשמור שוב בעוד רגע.`
            : e instanceof CreateRefusedError
              ? `המתכון כבר לא קיים בשרת, אז אין על מה לשמור את השינויים.${draftKept ? ' הם שמורים בטיוטה במכשיר.' : ''}`
              : dataErrorMessage(e),
      );
      setBusy(false);
    }
  }

  const dietItems = choices(options.diet, form.dietIds);

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => {
        // Enter in a single-line field would submit the form, and a save now leaves the page: only the save
        // button saves. (The ingredient and timer fields move on by themselves, before this; textareas and
        // buttons keep their Enter; IME composition keeps its own.)
        const t = e.target;
        if (e.key === 'Enter' && t instanceof HTMLInputElement && !['checkbox', 'radio', 'submit', 'button', 'reset', 'file'].includes(t.type) && !e.nativeEvent.isComposing) e.preventDefault();
      }}
      noValidate
      className="flex min-w-0 flex-col gap-6"
      aria-labelledby="editor-h"
    >
      {!draft && (
        <a href={backHash} className="flex min-h-11 w-fit items-center gap-1 text-base font-semibold text-accent-strong">
          <ArrowRight aria-hidden="true" className="size-5 shrink-0" />
          {live ? 'חזרה למתכון' : 'חזרה לספר'}
        </a>
      )}
      {draft ? (
        <h2 id="editor-h" className="font-display text-3xl font-black break-words">
          {draft.heading}
        </h2>
      ) : (
        <h1 id="editor-h" className="font-display text-4xl font-black break-words">
          {live ? 'עריכת מתכון' : 'מתכון חדש'}
        </h1>
      )}
      {offered && (
        <div role="group" aria-label="טיוטה שלא נשמרה" data-testid="draft-banner" className="flex min-w-0 flex-col gap-3 rounded-xl border border-accent bg-sunken px-4 py-3">
          <p className="font-semibold">
            נמצאה טיוטה שלא נשמרה מ-<bdi>{new Date(offered.savedAt).toLocaleString('he-IL', { dateStyle: 'short', timeStyle: 'short' })}</bdi>
          </p>
          {live && live.version !== offered.baseVersion && <p>המתכון עודכן מאז</p>}
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button variant="primary" onClick={continueFromDraft}>
              המשך מהטיוטה
            </Button>
            <Button onClick={dropOffered}>מחיקת הטיוטה</Button>
          </div>
        </div>
      )}
      {draft && <AiReviewNotice content={draft.content} notAdvice={draft.notAdvice === true} />}
      {draft && draft.uncertain.size > 0 && (
        <Notice>
          ה-AI לא היה בטוח ב{draft.uncertain.size === 1 ? 'שדה אחד' : `-${draft.uncertain.size} שדות`}. הם מסומנים ב„לבדוק”.
        </Notice>
      )}
      {/* IMPORT_PLAN G4/G5: the main photo the import found (page photo, crop of a scan, video frame), decided here at the top of the review. */}
      {draft?.cover && (
        <CoverCard
          cover={draft.cover}
          ownPhoto={form.coverImageId !== null && form.coverImageId !== cover.id}
          onSaveWithoutPhoto={(formEl) => {
            draft.cover?.setIncluded(false);
            // The store has told React; the form is submitted after the render that re-enables the save button.
            setTimeout(() => formEl?.requestSubmit(), 0);
          }}
        />
      )}

      {conflict && (
        <div role="alert" className="flex min-w-0 flex-col gap-3 rounded-xl border border-danger bg-danger-soft px-4 py-3">
          <p className="font-semibold">מישהו אחר במשפחה שמר שינויים במתכון הזה בזמן שערכת אותו.</p>
          <p>אפשר לטעון את הגרסה שלהם (השינויים שלך יימחקו), או לשמור את שלך במקומה.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={reloadTheirs}>טעינת הגרסה שלהם</Button>
            <Button variant="danger" type="submit" disabled={busy}>
              שמירת הגרסה שלי בכל זאת
            </Button>
          </div>
        </div>
      )}

      {leaveTo !== null && (
        <div role="alertdialog" aria-labelledby="leave-h" className="flex min-w-0 flex-col gap-3 rounded-xl border border-accent bg-sunken px-4 py-3">
          <p id="leave-h" className="font-semibold">
            יש שינויים שלא נשמרו. לצאת בלי לשמור?
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="danger"
              onClick={() => {
                destroyUnused(uploaded, live ? imageIdsOf(live) : []); // uploads that were never saved
                if (draftsOn) {
                  discarded.current = true; // nothing may write it again on the way out
                  clearDraft(user.uid, familyId, slot.current); // "discard" (UX C2)
                }
                forceNavigate(leaveTo);
              }}
            >
              יציאה בלי לשמור
            </Button>
            <Button autoFocus onClick={() => setLeaveTo(null)}>
              המשך עריכה
            </Button>
          </div>
        </div>
      )}

      {errors.length > 0 && (
        <div ref={summaryRef} tabIndex={-1} role="alert" className="rounded-xl border border-danger bg-danger-soft px-4 py-3">
          <p className="font-semibold">צריך לתקן {errors.length === 1 ? 'דבר אחד' : `${errors.length} דברים`} לפני השמירה:</p>
          <ul className="mt-2 list-inside list-disc">
            {errors.map((e, i) => (
              <li key={i}>
                <a href={`#${e.fieldId}`} onClick={(ev) => { ev.preventDefault(); document.getElementById(e.fieldId)?.focus(); }} className="underline">
                  {e.message}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Locked while a save is on its way (Fable F2): a save that waits for the server ("שומרים…")
          writes the form as it was, so nothing typed meanwhile may look accepted. The leave dialog,
          the error line and the save bar stay outside, so leaving still works. */}
      <fieldset disabled={busy} aria-busy={busy} className="flex min-w-0 flex-col gap-6">
      <section aria-labelledby="ai-assistant-h" className="flex min-w-0 flex-col gap-3 rounded-2xl border border-line bg-sunken p-4 sm:p-5" data-testid="editor-ai-assistant">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h2 id="ai-assistant-h" className="flex items-center gap-2 text-xl font-bold">
            <Wand2 aria-hidden="true" className="size-5 shrink-0 text-accent-strong" />
            עוזר AI לעריכת המתכון
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {aiUndoForm && (
              <Button
                onClick={() => {
                  setForm(aiUndoForm);
                  setAiUndoForm(null);
                  setAiSummary('השינוי של ה-AI בוטל.');
                }}
              >
                <RotateCcw aria-hidden="true" className="size-4" />
                ביטול שינוי ה-AI האחרון
              </Button>
            )}
            <Button onClick={() => setAiOpen((o) => !o)} aria-expanded={aiOpen} data-testid="toggle-ai-assistant">
              <Sparkles aria-hidden="true" className="size-4" />
              {aiOpen ? 'סגירת העוזר' : 'פתיחת עוזר ה-AI'}
            </Button>
          </div>
        </div>
        {aiSummary && <Notice>{aiSummary}</Notice>}
        {aiOpen && (
          <div className="flex min-w-0 flex-col gap-3">
            <TextArea
              id="f-ai-assistant"
              label="מה תרצו שהעוזר יעשה במתכון?"
              hint="אפשר לבקש בשפה חופשית או להדביק טקסט באנגלית/בעברית — למשל: „הוסף הוראות הכנה מתוך הכיתוב הבא באנגלית: ...” או „חלק את הרכיבים לקבוצת בצק וקבוצת מילוי”."
              rows={3}
              maxLength={4000}
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              onPaste={(e) => onAssistantPaste(e, aiPhotos, online)}
            />
            <AssistantPhotos state={aiPhotos} online={online} disabled={aiBusy} />
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Button variant="primary" disabled={aiBusy} onClick={() => void runAiEditorAssistant()} data-testid="run-ai-assistant">
                <Wand2 aria-hidden="true" className="size-5" />
                {aiBusy ? 'מעדכן את המתכון…' : 'הפעלת עוזר ה-AI'}
              </Button>
              <Button aria-pressed={dictating} onClick={() => void toggleDictation()} data-testid="ai-dictate-btn">
                {dictating ? <MicOff aria-hidden="true" className="size-5" /> : <Mic aria-hidden="true" className="size-5" />}
                {dictating ? 'עצירת הכתבה' : 'הכתבה קולית'}
              </Button>
              <select
                aria-label="שפת הכתבה קולית"
                value={dictateLang}
                onChange={(e) => setDictateLang(e.target.value as 'he-IL' | 'en-US')}
                className="min-h-11 rounded-xl border border-line bg-surface px-3 text-sm text-ink"
              >
                <option value="he-IL">הכתבה: עברית</option>
                <option value="en-US">Dictation: English</option>
              </select>
            </div>
            {aiError && <Notice tone="error">{aiError}</Notice>}
          </div>
        )}
      </section>

      <Section title="פרטים">
        {draft && (draft.uncertain.has('title') || draft.titleOriginal) && (
          <div className="flex min-w-0 flex-col gap-1">
            <Unsure show={draft.uncertain.has('title')} />
            <Original text={draft.titleOriginal} />
          </div>
        )}
        <TextField
          id="f-title"
          label="שם המתכון"
          required
          maxLength={LIMITS.title}
          value={form.title}
          onChange={(e) => set('title', e.target.value)}
          hint={`${form.title.length}/${LIMITS.title}`}
        />
        <TextField label="ממי הגיע המתכון" maxLength={LIMITS.fromPerson} value={form.fromPerson} onChange={(e) => set('fromPerson', e.target.value)} />
        <TextArea label="הסיפור" maxLength={LIMITS.story} value={form.story} onChange={(e) => set('story', e.target.value)} hint="זיכרון, מאיפה המתכון הגיע, מתי מכינים אותו." />
        {draft && UNSURE_DETAILS.some(([k]) => draft.uncertain.has(k)) && (
          <p className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
            <Unsure show />
            {UNSURE_DETAILS.filter(([k]) => draft.uncertain.has(k))
              .map(([, label]) => label)
              .join(', ')}
          </p>
        )}
        <div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,9rem),1fr))] gap-3">
          <TextField id="f-servings" label="מנות" inputMode="numeric" dir="ltr" maxLength={4} value={form.servings} onChange={(e) => set('servings', e.target.value)} />
          <TextField id="f-prep" label="זמן הכנה (דקות)" inputMode="numeric" dir="ltr" maxLength={5} value={form.prepMin} onChange={(e) => set('prepMin', e.target.value)} />
          <TextField id="f-cook" label="זמן בישול (דקות)" inputMode="numeric" dir="ltr" maxLength={5} value={form.cookMin} onChange={(e) => set('cookMin', e.target.value)} />
        </div>
        <fieldset className="min-w-0">
          <legend className="mb-2 text-base font-semibold">כשרות</legend>
          <div className="flex min-w-0 flex-wrap gap-2">
            <ToggleChip pressed={form.kashrut === null} onClick={() => pickKashrut(null)}>
              לא צוין
            </ToggleChip>
            {KASHRUT.map((k) => (
              <ToggleChip key={k} pressed={form.kashrut === k} onClick={() => pickKashrut(k)}>
                {KASHRUT_LABELS[k]}
              </ToggleChip>
            ))}
          </div>
        </fieldset>
        <KashrutNotes kashrut={form.kashrut} meatNames={meatNames} autoNames={autoNames} />
      </Section>

      <Section title="תמונות">
        <div className="grid min-w-0 gap-6 md:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-2">
            <h3 className="text-lg font-bold">תמונה ראשית</h3>
            {coverFromImport ? (
              <p className="text-sm text-ink-muted">התמונה הראשית נבחרת בכרטיס שבראש הטופס.</p>
            ) : (
              <PhotoField
                familyId={familyId}
                kind="cover"
                value={form.coverImageId}
                onChange={(id) => set('coverImageId', id)}
                onUploaded={addUploaded}
                label="התמונה הראשית"
                aspect={[3, 2]}
                testId="cover-photo"
              />
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <h3 className="text-lg font-bold">
              צילומי המתכון המקורי ({form.originalScanIds.length}/{MAX_SCANS})
            </h3>
            <p className="text-sm text-ink-muted">הדף בכתב היד של סבתא, או הגזיר מהעיתון. נשמרים לזיכרון.</p>
            {/* UX D1 (import review): a page that is still going up, or that failed, until it joins the list below. */}
            {scanSlots.some((s) => s.status !== 'done') && (
              <ul className="flex min-w-0 flex-col gap-2" aria-label="העלאת צילומי המקור">
                {scanSlots
                  .filter((s) => s.status !== 'done')
                  .map((s) => (
                    <li key={s.index} data-testid={`scan-upload-${s.index + 1}`} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border border-line bg-sunken px-3 py-2">
                      {s.status === 'uploading' ? (
                        <>
                          <span className="min-w-0 text-base">
                            צילום מקור {s.index + 1}: מעלים… {Math.round(s.progress * 100)}%
                          </span>
                          <progress value={s.progress} max={1} aria-label={`התקדמות ההעלאה: צילום מקור ${s.index + 1}`} className="h-2 w-24 shrink-0 accent-accent" />
                        </>
                      ) : (
                        <>
                          <span className="min-w-0 text-base text-danger">צילום מקור {s.index + 1}: ההעלאה נכשלה.</span>
                          <Button disabled={busy} onClick={() => draft?.scanUploads?.retry(s.index)} aria-label={`ניסיון נוסף: צילום מקור ${s.index + 1}`}>
                            ניסיון נוסף
                          </Button>
                        </>
                      )}
                    </li>
                  ))}
              </ul>
            )}
            <ul className="grid min-w-0 grid-cols-2 gap-3" aria-label="צילומי המתכון המקורי">
              {form.originalScanIds.map((id, i) => (
                <li key={id} className="min-w-0">
                  <PhotoField
                    familyId={familyId}
                    kind="scan"
                    value={id}
                    onChange={(next) =>
                      setForm((f) => ({
                        ...f,
                        originalScanIds: next ? f.originalScanIds.map((x) => (x === id ? next : x)) : f.originalScanIds.filter((x) => x !== id),
                      }))
                    }
                    onUploaded={addUploaded}
                    label={`צילום מקור ${i + 1}`}
                    aspect={[3, 4]}
                    testId={`scan-${i + 1}`}
                  />
                </li>
              ))}
            </ul>
            {form.originalScanIds.length < MAX_SCANS && (
              <PhotoField
                key={form.originalScanIds.length}
                familyId={familyId}
                kind="scan"
                value={null}
                onChange={(id) => id && setForm((f) => ({ ...f, originalScanIds: [...f.originalScanIds, id] }))}
                onUploaded={addUploaded}
                label="צילום מקור חדש"
                aspect={[3, 4]}
                testId="scan-new"
              />
            )}
          </div>
        </div>
      </Section>

      <Section title={`רכיבים (${ingredientTotal}/${LIMITS.ingredients})`}>
        {/* UX C1: always in the page, so a screen reader announces the text when it appears. The undo is offered only while
            the form is exactly as the paste left it: after any other edit it would throw that edit away. */}
        <div role="status" className="min-w-0 empty:hidden">
          {pasteUndo && pasteUndo.after === form && (
            <div className="flex min-w-0 flex-wrap items-center gap-3 rounded-xl border border-line bg-sunken px-4 py-3" data-testid="paste-result">
              <span className="min-w-0">
                {pasteUndo.added === 1 ? 'נוסף רכיב אחד' : `נוספו ${pasteUndo.added} רכיבים`}
                {pasteUndo.dropped > 0 && `. ${pasteUndo.dropped === 1 ? 'שורה אחת לא נכנסה' : `${pasteUndo.dropped} שורות לא נכנסו`} (עד ${LIMITS.ingredients} רכיבים במתכון)`}
              </span>
              <Button onClick={undoPaste}>ביטול הפעולה</Button>
            </div>
          )}
        </div>
        {form.groups.map((g, gi) => (
          <fieldset
            key={g.id}
            onDragOver={(e) => {
              if (dragItemRef.current && dragItemRef.current.groupIdx !== gi) {
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dragOverGroupIdx !== gi) setDragOverGroupIdx(gi);
              }
            }}
            onDragLeave={() => {
              if (dragOverGroupIdx === gi) setDragOverGroupIdx(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              setDragOverGroupIdx(null);
              const src = dragItemRef.current;
              dragItemRef.current = null;
              if (src && src.groupIdx !== gi) {
                set('groups', moveItemToGroup(form.groups, src.groupIdx, src.itemIdx, gi));
              }
            }}
            className={`flex min-w-0 flex-col gap-3 rounded-xl border p-3 transition-colors ${dragOverGroupIdx === gi ? 'border-accent bg-sunken' : 'border-line'}`}
            data-testid="ingredient-group"
          >
            <legend className="px-1 text-lg font-bold">
              <bdi>{g.title.trim() || (form.groups.length > 1 ? `קבוצה ${gi + 1}` : 'רכיבים')}</bdi>
            </legend>
            <div className="flex min-w-0 flex-wrap items-end gap-2">
              <div className="min-w-0 flex-1">
                <TextField
                  id={`group-${g.id}`}
                  label="שם הקבוצה (לא חובה)"
                  placeholder="למשל: לבצק, למילוי"
                  maxLength={LIMITS.groupTitle}
                  value={g.title}
                  onChange={(e) => setGroup(g.id, (x) => ({ ...x, title: e.target.value }))}
                />
              </div>
              {form.groups.length > 1 && (
                <div className="flex gap-1">
                  <IconButton label={`הזזת הקבוצה למעלה: ${g.title || gi + 1}`} disabled={gi === 0} onClick={() => set('groups', move(form.groups, gi, -1))}>
                    <ArrowUp aria-hidden="true" className="size-5" />
                  </IconButton>
                  <IconButton label={`הזזת הקבוצה למטה: ${g.title || gi + 1}`} disabled={gi === form.groups.length - 1} onClick={() => set('groups', move(form.groups, gi, 1))}>
                    <ArrowDown aria-hidden="true" className="size-5" />
                  </IconButton>
                  <IconButton label={`הסרת הקבוצה: ${g.title || gi + 1}`} onClick={() => set('groups', form.groups.filter((x) => x.id !== g.id))}>
                    <Trash2 aria-hidden="true" className="size-5" />
                  </IconButton>
                </div>
              )}
            </div>
            <ul className="flex min-w-0 flex-col gap-3">
              {g.items.map((item, ii) => (
                <IngredientRow
                  key={item.id}
                  item={item}
                  index={ii}
                  count={g.items.length}
                  groupIdx={gi}
                  groups={form.groups}
                  units={units}
                  onChange={(next) => setGroup(g.id, (x) => ({ ...x, items: x.items.map((i) => (i.id === item.id ? next : i)) }))}
                  onMove={(d) => setGroup(g.id, (x) => ({ ...x, items: move(x.items, ii, d) }))}
                  onMoveToGroup={(targetGroupIdx) => set('groups', moveItemToGroup(form.groups, gi, ii, targetGroupIdx))}
                  onDragStartItem={() => {
                    dragItemRef.current = { groupIdx: gi, itemIdx: ii };
                  }}
                  onRemove={() => setGroup(g.id, (x) => ({ ...x, items: x.items.filter((i) => i.id !== item.id) }))}
                  onEnter={(field) => {
                    if (field === 'qty') return document.getElementById(`name-${item.id}`)?.focus();
                    // Name and note: on to the next row's quantity, or a new row after the last one.
                    const next = g.items[ii + 1];
                    if (next) document.getElementById(`qty-${next.id}`)?.focus();
                    else if (ingredientTotal < LIMITS.ingredients) addItem(g.id, 'qty');
                  }}
                  onPasteLines={(text) => addParsedLines(g.id, text, item.id)}
                  uncertain={draft?.uncertain.has(`item:${item.id}`)}
                  original={draft?.originals[item.id]}
                />
              ))}
            </ul>
            <div className="flex min-w-0 flex-wrap gap-2">
              <Button onClick={() => addItem(g.id)} disabled={ingredientTotal >= LIMITS.ingredients}>
                <Plus aria-hidden="true" className="size-5" />
                הוספת רכיב{form.groups.length > 1 ? ` ל${g.title.trim() || `קבוצה ${gi + 1}`}` : ''}
              </Button>
              <Button
                id={`paste-btn-${g.id}`}
                aria-expanded={pasteGroupId === g.id}
                aria-controls={`paste-box-${g.id}`}
                disabled={ingredientTotal >= LIMITS.ingredients}
                onClick={() => {
                  setPasteMsg(null);
                  setPasteText('');
                  setPasteGroupId(pasteGroupId === g.id ? null : g.id);
                }}
              >
                <ClipboardPaste aria-hidden="true" className="size-5" />
                הדבקת רשימה{form.groups.length > 1 ? ` ל${g.title.trim() || `קבוצה ${gi + 1}`}` : ''}
              </Button>
            </div>
            {pasteGroupId === g.id && (
              <div id={`paste-box-${g.id}`} className="flex min-w-0 flex-col gap-2 rounded-xl border border-line bg-sunken p-3" data-testid="paste-box">
                <TextArea
                  id={`paste-${g.id}`}
                  label="רשימת רכיבים"
                  hint="שורה לכל רכיב, למשל: 2 כוסות קמח"
                  rows={8}
                  dir="auto"
                  autoFocus
                  maxLength={20000}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                />
                {pasteMsg && <Notice tone="error">{pasteMsg}</Notice>}
                <div className="flex min-w-0 flex-wrap gap-2">
                  <Button variant="primary" onClick={() => addParsedLines(g.id, pasteText)}>
                    הוספה
                  </Button>
                  <Button
                    onClick={() => {
                      setPasteGroupId(null);
                      requestAnimationFrame(() => document.getElementById(`paste-btn-${g.id}`)?.focus());
                    }}
                  >
                    ביטול
                  </Button>
                </div>
              </div>
            )}
          </fieldset>
        ))}
        <Button id="add-group" onClick={addGroup} disabled={form.groups.length >= LIMITS.groups} className="self-start">
          <Plus aria-hidden="true" className="size-5" />
          קבוצת רכיבים חדשה
        </Button>
      </Section>

      <Section title={`אופן ההכנה (${form.steps.filter((s) => s.text.trim()).length}/${LIMITS.steps})`}>
        <ol className="flex min-w-0 flex-col gap-4">
          {form.steps.map((s, si) => (
            <li
              key={s.id}
              className={`flex min-w-0 flex-col gap-2 border-b border-line pb-4 last:border-b-0 ${draft?.uncertain.has(`step:${s.id}`) ? 'rounded-xl border-s-4 border-s-accent ps-2' : ''}`}
              data-testid="step-row"
              data-uncertain={draft?.uncertain.has(`step:${s.id}`) ? 'true' : undefined}
            >
              <Unsure show={draft?.uncertain.has(`step:${s.id}`)} />
              <TextArea
                id={`step-${s.id}`}
                label={`שלב ${si + 1}`}
                rows={3}
                maxLength={LIMITS.stepText}
                value={s.text}
                onChange={(e) => set('steps', form.steps.map((x) => (x.id === s.id ? { ...x, text: e.target.value } : x)))}
              />
              <Original text={draft?.originals[s.id]} />
              <div className="flex min-w-0 flex-wrap items-end justify-between gap-2">
                <div className="w-40 max-w-full min-w-0">
                  <TextField
                    id={`timer-${s.id}`}
                    label="טיימר (דקות, לא חובה)"
                    inputMode="numeric"
                    dir="ltr"
                    maxLength={4}
                    enterKeyHint="next"
                    onKeyDown={(e) => {
                      // Not a save: on to the next step, or to "הוספת שלב".
                      if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                      e.preventDefault();
                      const next = form.steps[si + 1];
                      document.getElementById(next ? `step-${next.id}` : 'add-step')?.focus();
                    }}
                    value={s.timerMin}
                    onChange={(e) => set('steps', form.steps.map((x) => (x.id === s.id ? { ...x, timerMin: e.target.value } : x)))}
                  />
                </div>
                <div className="w-full min-w-0 sm:w-72">
                  <PhotoField
                    familyId={familyId}
                    kind="step"
                    value={s.imageId}
                    onChange={(imageId) => setForm((f) => ({ ...f, steps: f.steps.map((x) => (x.id === s.id ? { ...x, imageId } : x)) }))}
                    onUploaded={addUploaded}
                    label={`תמונה לשלב ${si + 1}`}
                    testId={`step-photo-${si + 1}`}
                  />
                </div>
                <div className="flex gap-1">
                  <IconButton label={`הזזה למעלה: שלב ${si + 1}`} disabled={si === 0} onClick={() => set('steps', move(form.steps, si, -1))}>
                    <ArrowUp aria-hidden="true" className="size-5" />
                  </IconButton>
                  <IconButton label={`הזזה למטה: שלב ${si + 1}`} disabled={si === form.steps.length - 1} onClick={() => set('steps', move(form.steps, si, 1))}>
                    <ArrowDown aria-hidden="true" className="size-5" />
                  </IconButton>
                  <IconButton label={`הסרת שלב ${si + 1}`} onClick={() => set('steps', form.steps.filter((x) => x.id !== s.id))}>
                    <Trash2 aria-hidden="true" className="size-5" />
                  </IconButton>
                </div>
              </div>
            </li>
          ))}
        </ol>
        <Button id="add-step" onClick={addStep} disabled={form.steps.length >= LIMITS.steps} className="self-start">
          <Plus aria-hidden="true" className="size-5" />
          הוספת שלב
        </Button>
      </Section>

      <Section title="תזונה">
        <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label="תזונה">
          {dietItems.map((d) => {
            const plant = d.systemKey === 'vegan' || d.systemKey === 'vegetarian';
            return (
              <ToggleChip
                key={d.id}
                pressed={form.dietIds.includes(d.id)}
                onClick={() => set('dietIds', toggleDiet(form.dietIds, d.id, { vegan: veganId, vegetarian: vegetarianId }))}
                icon={plant ? <Leaf aria-hidden="true" className="size-4 shrink-0" /> : undefined}
              >
                {d.label}
              </ToggleChip>
            );
          })}
        </div>
        <DietHint
          suggestion={suggestion}
          hasIngredients={names.length > 0}
          veganChosen={veganChosen}
          vegetarianChosen={vegetarianChosen}
          canApply={(suggestion.vegan === true && !veganChosen && !!veganId) || (suggestion.vegetarian === true && !vegetarianChosen && !!vegetarianId)}
          onApply={applySuggestion}
        />
        {warnings.map((w) => (
          <Notice key={w} tone="error">
            {KASHRUT_WARNING_TEXT[w]}
          </Notice>
        ))}
      </Section>

      {draft && draft.suggestions.length > 0 && (
        <Section title="הצעות מהתגיות">
          <p className="text-ink-muted">התגיות במקור מתאימות לערכים האלה בספר. לחיצה מסמנת אותם.</p>
          <div className="flex min-w-0 flex-wrap gap-2" role="group" aria-label="הצעות מהתגיות">
            {draft.suggestions.map((sg) => {
              const field = SUGGESTION_FIELD[sg.list];
              return (
                <ToggleChip
                  key={sg.id}
                  pressed={form[field].includes(sg.id)}
                  onClick={() => setForm((f) => ({ ...f, [field]: f[field].includes(sg.id) ? f[field].filter((x) => x !== sg.id) : [...f[field], sg.id] }))}
                >
                  {`${sg.label} (#${sg.tag})`}
                </ToggleChip>
              );
            })}
          </div>
        </Section>
      )}

      <Section title="קטגוריות, שבת וחג">
        {TAG_FIELDS.map(({ list, field }) => {
          const items = choices(options[list], form[field]);
          return (
            <fieldset key={field} className="min-w-0">
              <legend className="mb-2 text-base font-semibold">{LIST_LABELS[list]}</legend>
              {items.length === 0 ? (
                <p className="text-ink-muted">אין ערכים ברשימה. אפשר להוסיף ב"ניהול קטגוריות".</p>
              ) : (
                <div className="flex min-w-0 flex-wrap gap-2">
                  {items.map((i) => (
                    <ToggleChip
                      key={i.id}
                      pressed={form[field].includes(i.id)}
                      onClick={() => toggleTag(field, i.id)}
                      icon={i.systemKey?.startsWith('shabbat') ? <Flame aria-hidden="true" className="size-4 shrink-0" /> : undefined}
                    >
                      {i.label}
                    </ToggleChip>
                  ))}
                </div>
              )}
            </fieldset>
          );
        })}
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-2 text-base font-semibold">הגשה</legend>
          {(
            [
              ['shabbatKeepWarm', 'מתאים לפלטה או לבלך (נשאר חם בשבת)'],
              ['makeAhead', 'אפשר להכין מראש'],
              ['servedCold', 'מוגש קר'],
            ] as const
          ).map(([k, text]) => (
            <label key={k} className="flex min-h-11 min-w-0 items-center gap-3">
              <input type="checkbox" checked={form[k]} onChange={(e) => set(k, e.target.checked)} className="size-5 shrink-0 accent-accent" />
              <span className="min-w-0">{text}</span>
            </label>
          ))}
        </fieldset>
        <SelectField label="פסח" value={form.passover ?? ''} onChange={(e) => set('passover', (e.target.value || null) as RecipeForm['passover'])}>
          <option value="">לא צוין</option>
          {PASSOVER.map((p) => (
            <option key={p} value={p}>
              {PASSOVER_LABELS[p]}
            </option>
          ))}
        </SelectField>
      </Section>

      <ProfileEditorSection profile={form.profile} onChange={(next) => set('profile', next)} online={online} {...(estimateProfile ? { estimate: estimateProfile } : {})} />
      </fieldset>

      {saveError && <Notice tone="error">{saveError}</Notice>}
      <div data-overlay data-save-bar className="sticky bottom-0 z-10 -mx-4 flex min-w-0 flex-wrap items-center gap-3 border-t border-line bg-paper px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Button
          type="submit"
          variant="primary"
          disabled={busy || scansUploading > 0 || coverWaiting || coverFailed}
          aria-describedby={[scanSlots.length > 0 ? 'scan-upload-status' : '', draft?.cover ? 'cover-upload-status' : ''].filter(Boolean).join(' ') || undefined}
        >
          {busy ? 'שומרים…' : draft ? 'אישור ושמירה בספר' : live ? 'שמירת השינויים' : 'שמירת המתכון'}
        </Button>
        {/* UX D1: why "save" waits, and what a failed photo means. Only in an import review that has scans. */}
        {scanSlots.length > 0 && (
          <span id="scan-upload-status" role="status" data-testid="scan-upload-status" className="min-w-0 text-sm text-ink-muted">
            {/* No running count here: this is a live region and would announce every finished page (the rows above show progress). */}
            {scansUploading > 0
              ? 'ממתינים להעלאת צילומי המקור…'
              : scansFailed.length > 0
                ? scansFailed.length === 1
                  ? `צילום מקור ${(scansFailed[0]?.index ?? 0) + 1} לא הועלה ולא יישמר, אלא אם תנסו שוב.`
                  : `${scansFailed.length} צילומי מקור לא הועלו ולא יישמרו, אלא אם תנסו שוב.`
                : ''}
          </span>
        )}
        {/* G4/G5: why "save" waits for the main photo, and what a failed upload means. Always in the page, so a change is announced. */}
        {draft?.cover && (
          <span id="cover-upload-status" role="status" data-testid="cover-upload-status" className="min-w-0 text-sm text-ink-muted empty:hidden">
            {coverWaiting ? 'ממתינים להעלאת התמונה הראשית…' : coverFailed ? 'התמונה הראשית לא הועלתה. בכרטיס "תמונה ראשית" אפשר לנסות שוב או לשמור בלי תמונה.' : ''}
          </span>
        )}
        {draft ? (
          <Button onClick={draft.onDiscard}>{draft.discardLabel}</Button>
        ) : (
          <a href={backHash} className="inline-flex min-h-11 items-center px-3 font-semibold text-ink">
            ביטול
          </a>
        )}
        {dirty && <span className="text-sm text-ink-muted">יש שינויים שלא נשמרו</span>}
      </div>
    </form>
  );
}

function DietHint({
  suggestion,
  hasIngredients,
  veganChosen,
  vegetarianChosen,
  canApply,
  onApply,
}: {
  suggestion: ReturnType<typeof suggestDiet>;
  hasIngredients: boolean;
  veganChosen: boolean;
  vegetarianChosen: boolean;
  canApply: boolean;
  onApply: () => void;
}) {
  if (!hasIngredients) return <p className="text-ink-muted">כשתוסיפו רכיבים, נציע כאן אם המתכון טבעוני או צמחוני.</p>;
  const verdict =
    suggestion.vegan === true
      ? 'לפי הרכיבים, המתכון טבעוני (ולכן גם צמחוני).'
      : suggestion.vegetarian === true
        ? 'לפי הרכיבים, המתכון צמחוני אבל לא טבעוני.'
        : suggestion.vegetarian === false
          ? 'לפי הרכיבים, המתכון לא צמחוני.'
          : suggestion.vegan === false
            ? 'לפי הרכיבים, המתכון לא טבעוני. אם הוא צמחוני, אי אפשר לדעת בוודאות.'
            : 'אי אפשר לדעת בוודאות אם המתכון טבעוני או צמחוני.';
  const contradicts = (veganChosen && suggestion.vegan === false) || (vegetarianChosen && suggestion.vegetarian === false);
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl bg-sunken px-4 py-3" data-testid="diet-suggestion" aria-live="polite">
      <p className="flex min-w-0 items-start gap-2">
        <Sparkles aria-hidden="true" className="mt-1 size-5 shrink-0 text-olive" />
        <span className="min-w-0">{verdict}</span>
      </p>
      {suggestion.unknown.length > 0 && (
        <p className="min-w-0 text-sm break-words text-ink-muted">
          רכיבים שלא זיהינו: <bdi>{suggestion.unknown.slice(0, 8).join('، ').replaceAll('،', ',')}</bdi>
          {suggestion.unknown.length > 8 && ` ועוד ${suggestion.unknown.length - 8}`}
        </p>
      )}
      {contradicts && <p className="font-semibold">שימו לב: הסימון שבחרתם לא מתאים לרכיבים. הבחירה שלכם נשמרת כמו שהיא.</p>}
      {canApply && (
        <Button onClick={onApply} className="self-start">
          סימון לפי ההצעה
        </Button>
      )}
    </div>
  );
}
