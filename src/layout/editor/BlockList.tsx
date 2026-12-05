import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type KeyboardCoordinateGetter,
} from '@dnd-kit/core';
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowDown, ArrowLeftRight, ArrowUp, Eye, EyeOff, GripVertical, Settings2 } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { BLOCK_LABELS, TEMPLATES, columnBlocks, moveInReadingOrder, moveToColumn, readingOrder, type Column, type LayoutBlock, type RecipeLayout } from '../../model/layout';

// Blocks move between slots (column + position), never to free positions (PLAN.md §13א).
// Phone preview: one list in reading order. Desktop / A4 preview: the two columns, as the page
// shows them. Pointer, touch and keyboard (dnd-kit), plus buttons for every move.

const COLUMN_LABELS: Record<Column, string> = { main: 'עמודה ראשית', side: 'עמודה צדדית' };
const blockName = (b: LayoutBlock) => b.title?.trim() || BLOCK_LABELS[b.type];

// One list (phone): only up/down move. Two columns: left/right go to the column visually on that
// side (dnd-kit measures the screen, so this is right for RTL: → goes to the right-hand column).
const oneListKeys: KeyboardCoordinateGetter = (event, args) => {
  if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') return undefined;
  return sortableKeyboardCoordinates(event, args);
};

export const DRAG_INSTRUCTIONS =
  'כדי להזיז בלוק: לחצו על רווח או על Enter כדי להרים אותו, השתמשו בחצים כדי להזיז (ימינה ושמאלה עוברים לעמודה שבאותו צד), ברווח כדי להניח וב-Escape כדי לבטל.';

interface RowProps {
  block: LayoutBlock;
  index: number;
  total: number;
  twoColumns: boolean;
  pinned: string | null;
  selected: boolean;
  onMove: (delta: -1 | 1) => void;
  onOtherColumn: () => void;
  onToggleHidden: () => void;
  onSelect: () => void;
}

function Row({ block, index, total, twoColumns, pinned, selected, onMove, onOtherColumn, onToggleHidden, onSelect }: RowProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({ id: block.id });
  const name = blockName(block);
  const btn = 'inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink hover:border-accent disabled:opacity-40';
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      data-testid="block-row"
      data-block-id={block.id}
      className={`flex min-w-0 flex-wrap items-center gap-2 rounded-xl border bg-surface p-2 ${selected ? 'border-accent' : 'border-line'} ${isDragging ? 'relative z-10 shadow-card' : ''}`}
    >
      <button ref={setActivatorNodeRef} type="button" className={`${btn} cursor-grab touch-none`} aria-label={`גרירה: ${name}`} {...attributes} {...listeners}>
        <GripVertical aria-hidden="true" className="size-5" />
      </button>
      <span className={`min-w-0 flex-1 font-semibold break-words ${block.hidden ? 'text-ink-muted line-through' : ''}`}>
        <bdi>{name}</bdi>
        {pinned && <span className="block text-sm font-normal text-ink-muted no-underline">{pinned}</span>}
      </span>
      <span className="flex shrink-0 flex-wrap gap-1">
        <button type="button" className={btn} aria-label={`הזזה למעלה: ${name}`} disabled={index === 0} onClick={() => onMove(-1)}>
          <ArrowUp aria-hidden="true" className="size-5" />
        </button>
        <button type="button" className={btn} aria-label={`הזזה למטה: ${name}`} disabled={index === total - 1} onClick={() => onMove(1)}>
          <ArrowDown aria-hidden="true" className="size-5" />
        </button>
        {twoColumns && (
          <button type="button" className={btn} aria-label={`לעמודה השנייה: ${name}`} onClick={onOtherColumn}>
            <ArrowLeftRight aria-hidden="true" className="size-5" />
          </button>
        )}
        <button type="button" className={btn} aria-label={block.hidden ? `הצגה: ${name}` : `הסתרה: ${name}`} aria-pressed={block.hidden} onClick={onToggleHidden}>
          {block.hidden ? <EyeOff aria-hidden="true" className="size-5" /> : <Eye aria-hidden="true" className="size-5" />}
        </button>
        <button type="button" className={btn} aria-label={`הגדרות: ${name}`} aria-pressed={selected} onClick={onSelect}>
          <Settings2 aria-hidden="true" className="size-5" />
        </button>
      </span>
    </li>
  );
}

function ColumnList({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  const { setNodeRef } = useDroppable({ id });
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <h3 className="text-lg font-bold">{label}</h3>
      <ul ref={setNodeRef} aria-label={label} data-column={id} className="flex min-h-16 min-w-0 flex-col gap-2 rounded-xl border-2 border-dashed border-line p-2">
        {children}
      </ul>
    </div>
  );
}

export function BlockList({
  layout,
  twoColumns,
  selectedId,
  onChange,
  onSelect,
}: {
  layout: RecipeLayout;
  twoColumns: boolean;
  selectedId: string | null;
  onChange: (blocks: LayoutBlock[]) => void;
  onSelect: (id: string | null) => void;
}) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 120, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: twoColumns ? sortableKeyboardCoordinates : oneListKeys }),
  );
  const blocks = layout.blocks;
  const byId = useMemo(() => new Map(blocks.map((b) => [b.id, b])), [blocks]);
  const pinnedHero = TEMPLATES[layout.templateId].heroOverlay ? 'בתבנית הזאת התמונה הראשית תמיד למעלה, עם הכותרת עליה' : null;

  const name = (id: string | number) => {
    const b = byId.get(String(id));
    return b ? blockName(b) : '';
  };
  const where = (id: string | number) => {
    const b = byId.get(String(id));
    if (!b) return '';
    const list = twoColumns ? columnBlocks(blocks, b.column) : readingOrder(blocks);
    return `${twoColumns ? `${COLUMN_LABELS[b.column]}, ` : ''}מקום ${list.findIndex((x) => x.id === b.id) + 1} מתוך ${list.length}`;
  };
  const announcements: Announcements = {
    onDragStart: ({ active }) => `הרמת את ${name(active.id)}. ${where(active.id)}.`,
    onDragOver: ({ active, over }) => (over ? `${name(active.id)} מעל ${name(over.id) || COLUMN_LABELS[over.id === 'col-side' ? 'side' : 'main']}.` : `${name(active.id)} מחוץ לרשימה.`),
    // Announced before the move is applied, so say where it lands rather than where it was.
    onDragEnd: ({ active, over }) =>
      over && over.id !== active.id ? `${name(active.id)} הונח במקום של ${name(over.id) || COLUMN_LABELS[over.id === 'col-side' ? 'side' : 'main']}.` : `${name(active.id)} חזר למקומו.`,
    onDragCancel: ({ active }) => `ההזזה בוטלה. ${name(active.id)} חזר למקומו.`,
  };

  function moveTo(id: string, column: Column | null, index: number) {
    onChange(column ? moveToColumn(blocks, id, column, index) : moveInReadingOrder(blocks, id, index));
  }

  function onDragEnd({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return;
    const id = String(active.id);
    if (!twoColumns) {
      moveTo(id, null, readingOrder(blocks).findIndex((b) => b.id === over.id));
      return;
    }
    if (over.id === 'col-main' || over.id === 'col-side') {
      const col: Column = over.id === 'col-side' ? 'side' : 'main';
      moveTo(id, col, columnBlocks(blocks, col).filter((b) => b.id !== id).length);
      return;
    }
    const target = byId.get(String(over.id));
    if (!target) return;
    const list = columnBlocks(blocks, target.column);
    moveTo(id, target.column, list.findIndex((b) => b.id === target.id));
  }

  const row = (b: LayoutBlock, list: LayoutBlock[], index: number) => (
    <Row
      key={b.id}
      block={b}
      index={index}
      total={list.length}
      twoColumns={twoColumns}
      pinned={b.type === 'hero' ? pinnedHero : null}
      selected={selectedId === b.id}
      onMove={(d) => moveTo(b.id, twoColumns ? b.column : null, index + d)}
      onOtherColumn={() => moveTo(b.id, b.column === 'main' ? 'side' : 'main', columnBlocks(blocks, b.column === 'main' ? 'side' : 'main').length)}
      onToggleHidden={() => onChange(blocks.map((x) => (x.id === b.id ? { ...x, hidden: !x.hidden } : x)))}
      onSelect={() => onSelect(selectedId === b.id ? null : b.id)}
    />
  );

  const ordered = readingOrder(blocks);
  const side = columnBlocks(blocks, 'side');
  const main = columnBlocks(blocks, 'main');
  const sideFirst = TEMPLATES[layout.templateId].sideAt === 'start';
  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd} accessibility={{ announcements, screenReaderInstructions: { draggable: DRAG_INSTRUCTIONS } }}>
      {twoColumns ? (
        <div className="grid min-w-0 gap-4 @xl:grid-cols-2" data-testid="block-columns">
          {(sideFirst ? (['side', 'main'] as const) : (['main', 'side'] as const)).map((col) => {
            const list = col === 'side' ? side : main;
            return (
              <SortableContext key={col} id={`col-${col}`} items={list.map((b) => b.id)} strategy={verticalListSortingStrategy}>
                <ColumnList id={`col-${col}`} label={COLUMN_LABELS[col]}>
                  {list.map((b, i) => row(b, list, i))}
                </ColumnList>
              </SortableContext>
            );
          })}
        </div>
      ) : (
        <SortableContext items={ordered.map((b) => b.id)} strategy={verticalListSortingStrategy}>
          <ul aria-label="סדר הבלוקים בטלפון" className="flex min-w-0 flex-col gap-2" data-testid="block-order">
            {ordered.map((b, i) => row(b, ordered, i))}
          </ul>
        </SortableContext>
      )}
    </DndContext>
  );
}
