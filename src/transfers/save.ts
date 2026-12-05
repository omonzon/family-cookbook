import { labelKey } from '../model/normalize';
import { ORDER_STEP, type OptionItem } from '../model/options';
import { LIMITS, inFamilyFolder, type RecipeContent } from '../model/recipe';
import { prepareContent } from '../model/recipeSchema';
import { TRANSFER_LISTS, isTransferImage, type TransferListId, type TransferOptionItem, type TransferRecipe, type TransferSource } from '../model/transferSchema';
import type { ImportedSource } from '../recipes/api';
import { senderLine, type Transfer } from './model';

// Item 6: saving an approved transfer into the receiving book. Each chosen recipe becomes a NEW
// recipe with a deterministic id (x<transferId><index>), so a retry after a partial failure skips the
// ones the server already has. Options are mapped onto the receiving book by systemKey, then by the
// normalised label (labelKey, the option lists' own rule): never by comparing a literal label.
// Units that have no match are created through the option create path; tags that have no match are
// dropped and listed. Photos are copied by the Worker (≤10 per call); a photo that cannot be copied
// is left out. Only when every chosen recipe is saved is the transfer marked accepted.

export type TargetLists = Partial<Record<TransferListId, readonly OptionItem[]>>;

const TAG_FIELD = {
  course: 'courseIds',
  mainIngredient: 'mainIngredientIds',
  cuisine: 'cuisineIds',
  diet: 'dietIds',
  occasion: 'occasionIds',
} as const;
type TagList = keyof typeof TAG_FIELD;
const TAG_LISTS = TRANSFER_LISTS.filter((l): l is TagList => l !== 'unit');

export const recipeIdFor = (transferId: string, index: number): string => `x${transferId}${index}`;

/** The receiving book's item for a sent one: same systemKey first, then the same normalised label. */
export function matchOption(items: readonly OptionItem[], sent: TransferOptionItem): OptionItem | undefined {
  if (sent.systemKey) {
    const bySystem = items.find((i) => i.systemKey === sent.systemKey);
    if (bySystem) return bySystem;
  }
  const key = labelKey(sent.label);
  if (!key) return undefined;
  const same = items.filter((i) => i.normLabel === key || labelKey(i.label) === key);
  return same.find((i) => !i.archived) ?? same[0];
}

export interface Remapped {
  content: RecipeContent;
  /** Labels of the sent tags the receiving book has no match for (shown as text). */
  droppedTags: string[];
  /** Sent units with no match (to be created, then mapped again). */
  missingUnits: TransferOptionItem[];
}

/** The recipe's option ids rewritten for the receiving book (images untouched). */
export function remapContent(t: TransferRecipe, lists: TargetLists): Remapped {
  const droppedTags: string[] = [];
  const missingUnits: TransferOptionItem[] = [];
  const content: RecipeContent = { ...t.content };
  for (const list of TAG_LISTS) {
    const field = TAG_FIELD[list];
    const sentItems = t.options[list] ?? [];
    const out: string[] = [];
    for (const id of t.content[field]) {
      const s = sentItems.find((i) => i.id === id);
      const hit = s ? matchOption(lists[list] ?? [], s) : undefined;
      if (hit) {
        if (!out.includes(hit.id)) out.push(hit.id);
      } else if (s) droppedTags.push(s.label);
    }
    content[field] = out.slice(0, LIMITS.tagIds);
  }
  const sentUnits = t.options.unit ?? [];
  content.ingredientGroups = t.content.ingredientGroups.map((g) => ({
    ...g,
    items: g.items.map((i) => {
      if (!i.unitId) return i;
      const s = sentUnits.find((u) => u.id === i.unitId);
      const hit = s ? matchOption(lists.unit ?? [], s) : undefined;
      if (!hit && s && !missingUnits.some((m) => labelKey(m.label) === labelKey(s.label))) missingUnits.push(s);
      return { ...i, unitId: hit?.id ?? null };
    }),
  }));
  return { content, droppedTags, missingUnits };
}

/** The credit the saved copy carries (the create adds importedBy = the approver, and the time). */
export function attributedSource(src: TransferSource | undefined, t: Pick<Transfer, 'fromName' | 'fromEmail' | 'fromFamilyName'>): ImportedSource {
  const author = src?.author?.trim() ? src.author.trim().slice(0, 100) : senderLine(t, 100);
  // An AI recipe credited to a person is no longer "written by the advisor here" (the rules keep those uncredited).
  const kind = !src || src.kind === 'ai-generated' ? 'manual' : src.kind;
  const keepLinks = src && src.kind !== 'ai-generated';
  return {
    kind,
    platform: keepLinks ? src.platform : null,
    url: keepLinks ? src.url : null,
    urlHash: keepLinks ? src.urlHash : null,
    author,
    authorUrl: keepLinks ? src.authorUrl : null,
    extractedFrom: [...(src?.extractedFrom ?? []).filter((x) => x !== 'family-transfer').slice(0, 5), 'family-transfer'],
  };
}

export interface TransferSaveDeps {
  /** Does the server hold a recipe with this id? Rejects when it cannot be asked. */
  exists(id: string): Promise<boolean>;
  /** Writes the new recipe (the existing create path) and settles when the server answered. */
  create(id: string, content: RecipeContent, source: ImportedSource): Promise<void>;
  /** Creates a unit in the receiving book's list (the option create path); returns its id. */
  addUnit(label: string, order: number): Promise<string>;
  /** The Worker's copy: source id → new id, or null for one that could not be copied. ≤10 ids. */
  copyImages(publicIds: string[]): Promise<Record<string, string | null>>;
  /** Marks the transfer accepted with this many saved recipes. */
  accept(count: number): Promise<void>;
}

export interface TransferSaveItem {
  /** The recipe's position in the transfer document (0..9). */
  index: number;
  title: string;
  recipe: TransferRecipe;
}

export type RecipeSaveStatus = 'saved' | 'already' | 'failed' | 'invalid';

export interface RecipeSaveResult {
  index: number;
  title: string;
  status: RecipeSaveStatus;
  droppedTags: string[];
  /** Photos that were in the recipe but could not be copied (left out). */
  lostImages: number;
}

export interface TransferSaveOutcome {
  results: RecipeSaveResult[];
  accepted: boolean;
  /** Every recipe is saved but marking the transfer accepted failed (a retry only accepts). */
  acceptFailed: boolean;
  /** Units created on the way: the caller adds them to its lists, so a retry does not create them again. */
  createdUnits: OptionItem[];
}

const IMAGES_PER_CALL = 10;

export async function saveTransfer(
  args: { transfer: Transfer; familyId: string; selected: readonly TransferSaveItem[]; lists: TargetLists },
  deps: TransferSaveDeps,
): Promise<TransferSaveOutcome> {
  const { transfer, familyId } = args;
  const results: RecipeSaveResult[] = args.selected.map((s) => ({ index: s.index, title: s.title, status: 'failed', droppedTags: [], lostImages: 0 }));
  const createdUnits: OptionItem[] = [];
  if (args.selected.length === 0) return { results, accepted: false, acceptFailed: false, createdUnits };
  // Only into the book the transfer was claimed into (a stale screen after switching books must not save elsewhere).
  if (transfer.toFamilyId !== familyId) return { results, accepted: false, acceptFailed: false, createdUnits };

  // 1. What the server already has (a retry): skipped, and counted as saved.
  const todo: number[] = [];
  await Promise.all(
    args.selected.map(async (s, k) => {
      const r = results[k];
      if (!r) return;
      try {
        if (await deps.exists(recipeIdFor(transfer.id, s.index))) r.status = 'already';
        else todo.push(k);
      } catch {
        r.status = 'failed';
      }
    }),
  );
  todo.sort((a, b) => a - b);

  // 2. Validate first (with the photos left out), so nothing is copied for a recipe that cannot be saved.
  const ready: number[] = [];
  for (const k of todo) {
    const s = args.selected[k];
    const r = results[k];
    if (!s || !r) continue;
    try {
      prepareContent({ ...s.recipe.content, coverImageId: null, steps: s.recipe.content.steps.map((st) => ({ ...st, imageId: null })) }, familyId);
      ready.push(k);
    } catch {
      r.status = 'invalid';
    }
  }

  // 3. Units the receiving book lacks: created once each, through the option create path.
  const units: OptionItem[] = [...(args.lists.unit ?? [])];
  let maxOrder = units.reduce((m, u) => Math.max(m, u.order), 0);
  const missing: TransferOptionItem[] = [];
  for (const k of ready) {
    const s = args.selected[k];
    if (!s) continue;
    for (const u of remapContent(s.recipe, { ...args.lists, unit: units }).missingUnits) {
      if (!missing.some((m) => labelKey(m.label) === labelKey(u.label))) missing.push(u);
    }
  }
  for (const u of missing) {
    try {
      maxOrder += ORDER_STEP;
      const id = await deps.addUnit(u.label.trim(), maxOrder);
      const made: OptionItem = { id, label: u.label.trim(), normLabel: labelKey(u.label), order: maxOrder, systemKey: null, archived: false };
      units.push(made);
      createdUnits.push(made);
    } catch {
      // Left without a unit: the row keeps its quantity and name.
    }
  }
  const lists: TargetLists = { ...args.lists, unit: units };

  // 4. Photos, in calls of at most 10. A failed call or a strange answer leaves those photos out.
  const wanted: string[] = [];
  for (const k of ready) {
    const s = args.selected[k];
    if (!s) continue;
    for (const id of [s.recipe.content.coverImageId, ...s.recipe.content.steps.map((st) => st.imageId)]) {
      if (id && isTransferImage(id, transfer.fromFamilyId) && !wanted.includes(id)) wanted.push(id);
    }
  }
  const copied = new Map<string, string | null>();
  for (let i = 0; i < wanted.length; i += IMAGES_PER_CALL) {
    const chunk = wanted.slice(i, i + IMAGES_PER_CALL);
    let answer: Record<string, string | null>;
    try {
      answer = await deps.copyImages(chunk);
    } catch {
      answer = {};
    }
    for (const id of chunk) {
      const v = Object.prototype.hasOwnProperty.call(answer, id) ? answer[id] : null;
      copied.set(id, typeof v === 'string' && inFamilyFolder(v, familyId) ? v : null);
    }
  }
  const image = (id: string | null): string | null => (id ? (copied.get(id) ?? null) : null);

  // 5. The writes, one after the other (the receiving book's own create path and rules).
  for (const k of ready) {
    const s = args.selected[k];
    const r = results[k];
    if (!s || !r) continue;
    const mapped = remapContent(s.recipe, lists);
    r.droppedTags = mapped.droppedTags;
    const before = [s.recipe.content.coverImageId, ...s.recipe.content.steps.map((st) => st.imageId)].filter(Boolean).length;
    const content: RecipeContent = {
      ...mapped.content,
      coverImageId: image(s.recipe.content.coverImageId),
      steps: mapped.content.steps.map((st) => ({ ...st, imageId: image(st.imageId) })),
      originalScanIds: [],
    };
    r.lostImages = before - [content.coverImageId, ...content.steps.map((st) => st.imageId)].filter(Boolean).length;
    let valid: RecipeContent;
    try {
      valid = prepareContent(content, familyId);
    } catch {
      r.status = 'invalid';
      continue;
    }
    try {
      await deps.create(recipeIdFor(transfer.id, s.index), valid, attributedSource(s.recipe.source, transfer));
      r.status = 'saved';
    } catch {
      r.status = 'failed';
    }
  }

  const done = results.filter((r) => r.status === 'saved' || r.status === 'already').length;
  if (done !== results.length) return { results, accepted: false, acceptFailed: false, createdUnits };
  try {
    await deps.accept(done);
    return { results, accepted: true, acceptFailed: false, createdUnits };
  } catch {
    return { results, accepted: false, acceptFailed: true, createdUnits };
  }
}
