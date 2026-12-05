import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type KeyboardCoordinateGetter,
  type Modifier,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react';
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { dataErrorMessage } from '../auth/errors';
import { Button, Notice, Panel, SelectField, TextField } from '../components/ui';
import { LABEL_MAX, LIST_IDS, LIST_LABELS, checkLabel, type ListId, type OptionItem } from '../model/options';
import type { Recipe } from '../model/recipe';
import { addOption, deleteOption, renameOption, renumber, setOptionArchived, setOptionHidden, setOptionOrder } from '../options/api';
import type { OptionLists } from '../options/hooks';
import {
  applyOrder,
  describeProblem,
  dragAnnouncements,
  nextOrder,
  planMove,
  removalAction,
  usageCounts,
  usageText,
  type FormProblem,
  type RemovalAction,
} from './categoriesLogic';

// Lists are vertical, so only up/down move an item. Left/right would look for a neighbouring column
// (and in RTL they feel reversed), so they do nothing during a keyboard drag.
const coordinateGetter: KeyboardCoordinateGetter = (event, args) => {
  if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') return undefined;
  return sortableKeyboardCoordinates(event, args);
};

const lockHorizontal: Modifier = ({ transform }) => ({ ...transform, x: 0 });

const SCREEN_READER_INSTRUCTIONS = {
  draggable:
    'כדי להזיז ערך: לחצו על רווח או על Enter כדי להרים אותו, השתמשו בחצים למעלה ולמטה כדי להזיז, ברווח כדי להניח וב-Escape כדי לבטל.',
};

function ProblemText({ problem, onRestore }: { problem: FormProblem; onRestore?: (id: string) => void }) {
  return (
    <div role="alert" className="flex min-w-0 flex-wrap items-center gap-2 text-base text-danger">
      <span className="min-w-0 break-words">{problem.text}</span>
      {problem.archivedClashId && onRestore && (
        <Button className="px-4" onClick={() => onRestore(problem.archivedClashId as string)}>
          החזרה מהארכיון
        </Button>
      )}
    </div>
  );
}

interface RowCallbacks {
  onRename: (item: OptionItem, value: string) => FormProblem | null;
  onArchive: (item: OptionItem, why: Exclude<RemovalAction, 'delete'>) => void;
  onDelete: (item: OptionItem) => void;
  onMove: (item: OptionItem, newIndex: number, focus: 'up' | 'down') => void;
  /** 1113b: only the "meal" list: hide a meal from the weekly planner, or show it again. */
  onToggleHidden?: (item: OptionItem) => void;
}

/** Everything inside one row: label, usage, and (for editors) rename / move / remove. */
function RowBody({
  item,
  usedIn,
  index,
  total,
  handle,
  callbacks,
}: {
  item: OptionItem;
  usedIn: number;
  index: number;
  total: number;
  /** The drag handle, or null for viewers. */
  handle: ReactNode;
  callbacks: RowCallbacks | null;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(item.label);
  const [problem, setProblem] = useState<FormProblem | null>(null);
  const [confirming, setConfirming] = useState(false);

  function submitRename(ev: FormEvent) {
    ev.preventDefault();
    if (!callbacks) return;
    const p = callbacks.onRename(item, value);
    setProblem(p);
    if (!p) setEditing(false);
  }

  function cancelRename() {
    setEditing(false);
    setProblem(null);
  }

  if (editing && callbacks) {
    return (
      <form
        onSubmit={submitRename}
        onKeyDown={(ev) => {
          if (ev.key === 'Escape') cancelRename();
        }}
        className="flex min-w-0 flex-1 basis-full flex-col gap-2"
      >
        <TextField
          label="שם חדש"
          name="optionLabel"
          autoFocus
          maxLength={LABEL_MAX}
          value={value}
          aria-invalid={problem ? true : undefined}
          onChange={(e) => {
            setValue(e.target.value);
            setProblem(null);
          }}
        />
        {problem && <ProblemText problem={problem} />}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" variant="primary" disabled={!value.trim()}>
            שמירה
          </Button>
          <Button onClick={cancelRename}>ביטול</Button>
        </div>
      </form>
    );
  }

  return (
    <>
      {handle}
      <div className="min-w-0 flex-1 basis-48">
        <p className="font-semibold break-words" data-testid="option-label">
          <bdi>{item.label}</bdi>
        </p>
        <p className="text-sm text-ink-muted" data-testid="option-usage">
          {item.hidden ? 'מוסתרת מהתכנון השבועי' : usageText(usedIn)}
        </p>
      </div>
      {callbacks && !confirming && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {callbacks.onToggleHidden && (
            <Button aria-pressed={item.hidden === true} aria-label={`הסתרה מהתכנון: ${item.label}`} onClick={() => callbacks.onToggleHidden?.(item)}>
              הסתרה מהתכנון
            </Button>
          )}
          <Button
            id={`move-up-${item.id}`}
            className="px-3"
            aria-label={`הזזה למעלה: ${item.label}`}
            disabled={index === 0}
            onClick={() => callbacks.onMove(item, index - 1, 'up')}
          >
            <ArrowUp aria-hidden="true" className="size-5" />
          </Button>
          <Button
            id={`move-down-${item.id}`}
            className="px-3"
            aria-label={`הזזה למטה: ${item.label}`}
            disabled={index === total - 1}
            onClick={() => callbacks.onMove(item, index + 1, 'down')}
          >
            <ArrowDown aria-hidden="true" className="size-5" />
          </Button>
          <Button
            aria-label={`שינוי שם: ${item.label}`}
            onClick={() => {
              setValue(item.label);
              setProblem(null);
              setEditing(true);
            }}
          >
            שינוי שם
          </Button>
          <Button
            variant="danger"
            aria-label={`הסרה: ${item.label}`}
            onClick={() => {
              const action = removalAction(item, usedIn);
              if (action === 'delete') setConfirming(true);
              else callbacks.onArchive(item, action);
            }}
          >
            הסרה
          </Button>
        </div>
      )}
      {callbacks && confirming && (
        <div role="group" aria-label={`אישור מחיקה: ${item.label}`} className="flex min-w-0 basis-full flex-col gap-2 rounded-xl bg-danger-soft p-3">
          <p className="break-words">
            למחוק את <bdi>{item.label}</bdi> לצמיתות? אי אפשר לבטל את זה.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="danger" aria-label={`מחיקה לצמיתות: ${item.label}`} onClick={() => callbacks.onDelete(item)}>
              מחיקה
            </Button>
            <Button onClick={() => setConfirming(false)}>ביטול</Button>
          </div>
        </div>
      )}
    </>
  );
}

const ROW_CLASS = 'flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-surface py-3 last:border-b-0';

function SortableRow(props: { item: OptionItem; usedIn: number; index: number; total: number; callbacks: RowCallbacks }) {
  const { item } = props;
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: item.id });
  const handle = (
    <button
      type="button"
      ref={setActivatorNodeRef}
      {...attributes}
      {...listeners}
      aria-roledescription="פריט שניתן לסידור"
      aria-label={`גרירה: ${item.label}`}
      className="inline-flex min-h-11 min-w-11 shrink-0 cursor-grab touch-none items-center justify-center rounded-full border border-line bg-surface text-ink-muted hover:border-accent"
    >
      <GripVertical aria-hidden="true" className="size-5" />
    </button>
  );
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      data-testid="option-row"
      className={`${ROW_CLASS} ${isDragging ? 'relative z-10 rounded-xl shadow-card' : ''}`}
    >
      <RowBody {...props} handle={handle} />
    </li>
  );
}

/** After a button move, keep keyboard focus on the same item's move button (or its twin at the list edge). */
function keepFocus(id: string, dir: 'up' | 'down') {
  requestAnimationFrame(() => {
    const first = document.getElementById(`move-${dir}-${id}`);
    const other = document.getElementById(`move-${dir === 'up' ? 'down' : 'up'}-${id}`);
    const el = first instanceof HTMLButtonElement && !first.disabled ? first : other;
    if (el instanceof HTMLButtonElement) el.focus();
  });
}

function ListEditor({
  familyId,
  canEdit,
  list,
  items,
  recipes,
}: {
  familyId: string;
  canEdit: boolean;
  list: ListId;
  items: OptionItem[];
  recipes: Recipe[];
}) {
  const counts = useMemo(() => usageCounts(recipes, list), [recipes, list]);
  const active = useMemo(() => items.filter((i) => !i.archived), [items]);
  const archived = useMemo(() => items.filter((i) => i.archived), [items]);

  // Order applied locally right after a move, until the live list (a new array) replaces it.
  const [optimistic, setOptimistic] = useState<{ source: OptionItem[]; ids: string[] } | null>(null);
  const shown = useMemo(
    () => (optimistic && optimistic.source === items ? applyOrder(active, optimistic.ids) : active),
    [optimistic, items, active],
  );

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [addValue, setAddValue] = useState('');
  const [addProblem, setAddProblem] = useState<FormProblem | null>(null);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter }),
  );

  const announcements = useMemo(() => {
    const a = dragAnnouncements(shown);
    return {
      onDragStart: ({ active: act }: { active: { id: string | number } }) => a.start(String(act.id)),
      onDragOver: ({ active: act, over }: { active: { id: string | number }; over: { id: string | number } | null }) =>
        a.over(String(act.id), over ? String(over.id) : null),
      onDragEnd: ({ active: act, over }: { active: { id: string | number }; over: { id: string | number } | null }) =>
        a.end(String(act.id), over ? String(over.id) : null),
      onDragCancel: ({ active: act }: { active: { id: string | number } }) => a.cancel(String(act.id)),
    };
  }, [shown]);

  const fail = (e: unknown) => setError(dataErrorMessage(e));

  function move(id: string, newIndex: number, focus: 'up' | 'down' | null) {
    const plan = planMove(
      items,
      shown.map((i) => i.id),
      id,
      newIndex,
    );
    if (plan.kind === 'none') return;
    setError(null);
    setNotice(null);
    setOptimistic({ source: items, ids: plan.ids });
    if (focus) keepFocus(id, focus);
    const write = plan.kind === 'set' ? setOptionOrder(familyId, list, id, plan.order) : renumber(familyId, list, plan.sorted);
    write.catch((e: unknown) => {
      setOptimistic(null);
      fail(e);
    });
  }

  function onDragEnd({ active: act, over }: DragEndEvent) {
    if (!over) return;
    move(
      String(act.id),
      shown.findIndex((i) => i.id === over.id),
      null,
    );
  }

  function archive(item: OptionItem, why: Exclude<RemovalAction, 'delete'>) {
    setError(null);
    setNotice(
      why === 'archive-in-use'
        ? `"${item.label}" הועבר לארכיון ולא נמחק, כי יש מתכונים שמשתמשים בו. הוא ימשיך להופיע במתכונים הקיימים, ולא יוצע במתכונים חדשים. אפשר להחזיר אותו מהארכיון.`
        : `"${item.label}" הוא ערך מובנה, ולכן הועבר לארכיון ולא נמחק. אפשר להחזיר אותו מהארכיון.`,
    );
    setOptionArchived(familyId, list, item.id, true).catch((e: unknown) => {
      setNotice(null);
      fail(e);
    });
  }

  function remove(item: OptionItem) {
    // Re-check at confirmation time: a recipe may have started using it meanwhile.
    const action = removalAction(item, counts.get(item.id) ?? 0);
    if (action !== 'delete') {
      archive(item, action);
      return;
    }
    setError(null);
    setNotice(null);
    deleteOption(familyId, list, item.id).catch(fail);
  }

  function rename(item: OptionItem, value: string): FormProblem | null {
    const problem = describeProblem(checkLabel(items, value, item.id));
    if (problem) return problem;
    if (value.trim() !== item.label) {
      setError(null);
      setNotice(null);
      renameOption(familyId, list, item.id, value).catch(fail);
    }
    return null;
  }

  function restore(id: string) {
    setError(null);
    setNotice(null);
    setOptionArchived(familyId, list, id, false).catch(fail);
  }

  function submitAdd(ev: FormEvent) {
    ev.preventDefault();
    const problem = describeProblem(checkLabel(items, addValue));
    setAddProblem(problem);
    if (problem) return;
    const label = addValue;
    setAddValue('');
    setError(null);
    setNotice(null);
    addOption(familyId, list, label, nextOrder(items)).catch((e: unknown) => {
      setAddValue((v) => v || label);
      fail(e);
    });
  }

  const callbacks: RowCallbacks | null = canEdit
    ? {
        onRename: rename,
        onArchive: archive,
        onDelete: remove,
        onMove: (item, newIndex, dir) => move(item.id, newIndex, dir),
        ...(list === 'meal' ? { onToggleHidden: (item: OptionItem) => void setOptionHidden(familyId, list, item.id, item.hidden !== true).catch(fail) } : {}),
      }
    : null;

  return (
    <Panel title={LIST_LABELS[list]}>
      {notice && <Notice>{notice}</Notice>}
      {error && <Notice tone="error">{error}</Notice>}

      {shown.length === 0 ? (
        <div data-testid="empty-list" className="flex min-w-0 flex-col gap-1 rounded-xl border border-dashed border-line bg-sunken p-4">
          <p className="font-semibold">אין עדיין ערכים ברשימה הזאת.</p>
          <p className="text-ink-muted">
            {canEdit
              ? 'ערכים ברשימה מופיעים בבחירה בטופס המתכון ובסינון הספר. אפשר להוסיף את הראשון בטופס שמתחת.'
              : 'ערכים יופיעו כאן כשבעלים או עורכים יוסיפו אותם.'}
          </p>
        </div>
      ) : canEdit ? (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[lockHorizontal]}
          onDragEnd={onDragEnd}
          accessibility={{ announcements, screenReaderInstructions: SCREEN_READER_INSTRUCTIONS }}
        >
          <SortableContext items={shown.map((i) => i.id)} strategy={verticalListSortingStrategy}>
            <ul aria-label={`ערכים ב${LIST_LABELS[list]}`} className="flex min-w-0 flex-col">
              {shown.map((item, index) =>
                callbacks ? (
                  <SortableRow key={item.id} item={item} usedIn={counts.get(item.id) ?? 0} index={index} total={shown.length} callbacks={callbacks} />
                ) : null,
              )}
            </ul>
          </SortableContext>
        </DndContext>
      ) : (
        <ul aria-label={`ערכים ב${LIST_LABELS[list]}`} className="flex min-w-0 flex-col">
          {shown.map((item, index) => (
            <li key={item.id} data-testid="option-row" className={ROW_CLASS}>
              <RowBody item={item} usedIn={counts.get(item.id) ?? 0} index={index} total={shown.length} handle={null} callbacks={null} />
            </li>
          ))}
        </ul>
      )}

      {canEdit && (
        <form onSubmit={submitAdd} className="flex min-w-0 flex-col gap-2" aria-label="הוספת ערך">
          <div className="flex min-w-0 flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1 basis-56">
              <TextField
                label="ערך חדש"
                name="newOption"
                maxLength={LABEL_MAX}
                value={addValue}
                aria-invalid={addProblem ? true : undefined}
                onChange={(e) => {
                  setAddValue(e.target.value);
                  setAddProblem(null);
                }}
              />
            </div>
            <Button type="submit" variant="primary" disabled={!addValue.trim()}>
              הוספה
            </Button>
          </div>
          {addProblem && (
            <ProblemText
              problem={addProblem}
              onRestore={(id) => {
                restore(id);
                setAddValue('');
                setAddProblem(null);
              }}
            />
          )}
        </form>
      )}

      {archived.length > 0 && (
        <details data-testid="archive" className="min-w-0 rounded-xl border border-line px-4">
          <summary className="min-h-11 cursor-pointer py-3 font-semibold">ארכיון ({archived.length})</summary>
          <p className="pb-2 text-sm text-ink-muted">
            ערכים בארכיון לא מוצעים במתכונים חדשים, אבל נשארים על מתכונים שכבר משתמשים בהם.
          </p>
          <ul aria-label="ערכים בארכיון" className="flex min-w-0 flex-col">
            {archived.map((item) => (
              <li key={item.id} data-testid="archived-row" className={ROW_CLASS}>
                <div className="min-w-0 flex-1 basis-48">
                  <p className="font-semibold break-words">
                    <bdi>{item.label}</bdi>
                  </p>
                  <p className="text-sm text-ink-muted">{usageText(counts.get(item.id) ?? 0)}</p>
                </div>
                {canEdit && (
                  <Button aria-label={`החזרה: ${item.label}`} onClick={() => restore(item.id)}>
                    החזרה
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Panel>
  );
}

export function CategoriesPage({
  familyId,
  canEdit,
  options,
  recipes,
}: {
  familyId: string;
  canEdit: boolean;
  options: OptionLists;
  recipes: Recipe[];
}) {
  const [list, setList] = useState<ListId>('course');
  return (
    <div className="flex min-w-0 flex-col gap-6">
      <a href="#/" className="inline-flex min-h-11 w-fit items-center font-semibold text-accent-strong">
        חזרה לספר
      </a>
      <h1 className="font-display text-4xl font-black">ניהול קטגוריות</h1>
      <p className="text-ink-muted">
        כאן מנהלים את הרשימות שמופיעות בטופס המתכון ובסינון הספר. אפשר להוסיף ערכים, לשנות שם, לסדר מחדש ולהסיר. ערך שמשתמשים בו
        במתכונים עובר לארכיון ונשאר על המתכונים הקיימים.
      </p>
      {!canEdit && <Notice>רק בעלים ועורכים יכולים לערוך את הרשימות. אפשר לעיין בהן כאן.</Notice>}
      <div className="max-w-sm">
        <SelectField label="רשימה" name="list" value={list} onChange={(e) => setList(e.target.value as ListId)}>
          {LIST_IDS.map((id) => (
            <option key={id} value={id}>
              {LIST_LABELS[id]}
            </option>
          ))}
        </SelectField>
      </div>
      <ListEditor key={list} familyId={familyId} canEdit={canEdit} list={list} items={options[list]} recipes={recipes} />
    </div>
  );
}
